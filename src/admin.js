// 管理端点：建用户 / 建角色 / 设材质（第一版独立账号体系；正式接入通行证主库后逐步替换）
import { json, yerr, readJson, requireAdmin, NAME_RE } from "./lib/helpers.js";
import { createUser } from "./yggdrasil/authserver.js";
import { uuidNoHyphen, hashPassword } from "./lib/crypto.js";
import { audit } from "./lib/audit.js";

/** POST /admin/users {email, password} */
export async function adminCreateUser(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  if (!body || typeof body.email !== "string" || typeof body.password !== "string" || body.password.length < 8) {
    return yerr(400, "IllegalArgumentException: 需要 email 与 8 位以上 password");
  }
  try {
    const id = await createUser(env, body.email, body.password);
    await audit(env, "admin_user_create", { request, actor: "admin", detail: { email: body.email, userId: id } });
    return json({ id });
  } catch (e) {
    return yerr(409, String(e.message ?? e));
  }
}

/** POST /admin/profiles {email, name, model} */
export async function adminCreateProfile(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  if (!body || typeof body.email !== "string" || !NAME_RE.test(body.name ?? "")) {
    return yerr(400, "IllegalArgumentException: 需要 email 与合法 name（MC 规则 ^[A-Za-z0-9_]{1,16}$）");
  }
  const user = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(body.email).first();
  if (!user) return yerr(404, "用户不存在");
  const id = uuidNoHyphen();
  const model = body.model === "slim" ? "slim" : "default";
  try {
    await env.DB
      .prepare(`INSERT INTO profiles (id, user_id, name, model, created_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(id, user.id, body.name, model, Date.now())
      .run();
    await audit(env, "admin_profile_create", { request, actor: "admin", detail: { email: body.email, profileId: id, name: body.name } });
    return json({ id, name: body.name });
  } catch (e) {
    const msg = String(e.message ?? e);
    if (/UNIQUE constraint failed: profiles\.name/i.test(msg)) return yerr(409, `此名字已被占用：${body.name}`);
    return yerr(409, msg);
  }
}

/** POST /admin/textures {name, skinUrl, capeUrl, model} —— 全部可选，留空字段不改 */
export async function adminSetTextures(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  if (!body || typeof body.name !== "string") return yerr(400, "IllegalArgumentException: 需要 name");
  const row = await env.DB.prepare(`SELECT * FROM profiles WHERE name = ? COLLATE NOCASE`).bind(body.name).first();
  if (!row) return yerr(404, "角色不存在");
  const skin = typeof body.skinUrl === "string" ? body.skinUrl : row.skin_url;
  const cape = typeof body.capeUrl === "string" ? body.capeUrl : row.cape_url;
  const model = body.model === "slim" || body.model === "default" ? body.model : row.model;
  await env.DB
    .prepare(`UPDATE profiles SET skin_url = ?, cape_url = ?, model = ? WHERE id = ?`)
    .bind(skin, cape, model, row.id)
    .run();
  await audit(env, "admin_textures", { request, actor: "admin", detail: { profile: row.name, skinUrl: skin, capeUrl: cape, model } });
  return json({ id: row.id, name: row.name, skin_url: skin, cape_url: cape, model });
}

/** GET /admin/stats —— 面板总览（一次 batch 查完，避免多趟往返） */
export async function adminStats(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const now = Date.now();
  const dayAgo = now - 24 * 3600_000;
  // 今日注册 = Asia/Shanghai 当天零点起（面板受众固定 UTC+8）
  const TZ_OFF = 8 * 3600_000;
  const dayStart = Math.floor((now - TZ_OFF) / 86400_000) * 86400_000 + TZ_OFF;
  const out = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM users`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE status = 'active'`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE status = 'banned'`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE created_at >= ?`).bind(dayStart),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM profiles`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM tokens WHERE revoked = 0 AND expires_at > ?`).bind(now),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM sessions`), // 在窗口内等待 hasJoined 的会话（正常应≈0）
    env.DB.prepare(`SELECT event, COUNT(*) AS n FROM audit_log WHERE ts > ? GROUP BY event`).bind(dayAgo),
  ]);
  const n = (i) => out[i].results[0].n;
  const audit24h = {};
  for (const r of out[7].results ?? []) audit24h[r.event] = r.n;
  return json({
    users: n(0),
    usersActive: n(1),
    usersBanned: n(2),
    todayRegistered: n(3),
    profiles: n(4),
    tokensActive: n(5),
    sessionsLive: n(6),
    audit24h,
    generatedAt: now,
  });
}

function placeholders(arr) {
  return arr.map(() => "?").join(", ");
}

/** GET /admin/users?q=&limit=&offset= —— 用户列表（按邮箱/角色名搜索） */
export async function adminListUsers(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const base = `SELECT u.id, u.email, u.status, u.created_at,
      (SELECT GROUP_CONCAT(name, ', ') FROM profiles p WHERE p.user_id = u.id) AS profile_names
    FROM users u`;
  const like = `%${q}%`;
  const [rows, total] = await Promise.all([
    q
      ? env.DB.prepare(`${base} WHERE u.email LIKE ?1 OR u.id IN (SELECT user_id FROM profiles WHERE name LIKE ?1) ORDER BY u.created_at DESC LIMIT ?2 OFFSET ?3`).bind(like, limit, offset).all()
      : env.DB.prepare(`${base} ORDER BY u.created_at DESC LIMIT ?1 OFFSET ?2`).bind(limit, offset).all(),
    q
      ? env.DB.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.email LIKE ?1 OR u.id IN (SELECT user_id FROM profiles WHERE name LIKE ?1)`).bind(like).first()
      : env.DB.prepare(`SELECT COUNT(*) AS n FROM users`).first(),
  ]);
  return json({ total: total.n, users: rows.results });
}

/** POST /admin/users/status {ids: [], status: 'active'|'banned'} —— 批量封禁/解封（封禁同时吊销全部令牌） */
export async function adminSetUserStatus(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === "string") : [];
  const status = body?.status;
  if (ids.length === 0) return yerr(400, "IllegalArgumentException: 需要 ids 非空数组");
  if (status !== "active" && status !== "banned") return yerr(400, "IllegalArgumentException: status 必须是 active 或 banned");
  await env.DB.prepare(`UPDATE users SET status = ? WHERE id IN (${placeholders(ids)})`).bind(status, ...ids).run();
  if (status === "banned") {
    // 封禁即踢下线：吊销全部有效令牌（refresh/validate 会随之失败）
    await env.DB.prepare(`UPDATE tokens SET revoked = 1 WHERE user_id IN (${placeholders(ids)}) AND revoked = 0`).bind(...ids).run();
  }
  await audit(env, status === "banned" ? "admin_ban" : "admin_unban", {
    request, actor: "admin", result: "ok", detail: { ids, count: ids.length },
  });
  return json({ updated: ids.length, status });
}

/** POST /admin/users/delete {ids: []} —— 批量删除用户（连带角色与令牌） */
export async function adminDeleteUsers(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  const ids = Array.isArray(body?.ids) ? body.ids.filter((x) => typeof x === "string") : [];
  if (ids.length === 0) return yerr(400, "IllegalArgumentException: 需要 ids 非空数组");
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM tokens WHERE user_id IN (${placeholders(ids)})`).bind(...ids),
    env.DB.prepare(`DELETE FROM sessions WHERE profile_id IN (SELECT id FROM profiles WHERE user_id IN (${placeholders(ids)}))`).bind(...ids),
    env.DB.prepare(`DELETE FROM profiles WHERE user_id IN (${placeholders(ids)})`).bind(...ids),
    env.DB.prepare(`DELETE FROM users WHERE id IN (${placeholders(ids)})`).bind(...ids),
  ]);
  await audit(env, "admin_user_delete", { request, actor: "admin", result: "ok", detail: { ids, count: ids.length } });
  return json({ deleted: ids.length });
}

/** POST /admin/users/update {id, email?, password?} —— 改邮箱 / 重置密码；留空字段不改，改密后吊销全部令牌 */
export async function adminUpdateUser(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id) return yerr(400, "IllegalArgumentException: 需要 id");
  const user = await env.DB.prepare(`SELECT id FROM users WHERE id = ?`).bind(id).first();
  if (!user) return yerr(404, "用户不存在");

  const sets = [];
  const binds = [];
  if (typeof body.email === "string" && body.email.trim()) {
    const email = body.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return yerr(400, "IllegalArgumentException: 邮箱格式不正确");
    sets.push("email = ?");
    binds.push(email);
  }
  let passwordReset = false;
  if (typeof body.password === "string" && body.password.length > 0) {
    if (body.password.length < 8) return yerr(400, "IllegalArgumentException: 密码至少 8 位");
    sets.push("password_hash = ?");
    binds.push(await hashPassword(body.password));
    passwordReset = true;
  }
  if (sets.length === 0) return yerr(400, "IllegalArgumentException: 没有要修改的字段");
  try {
    await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();
    if (passwordReset) {
      // 改密即踢下线：吊销全部有效令牌，旧密码换来的会话随之失效
      await env.DB.prepare(`UPDATE tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0`).bind(id).run();
    }
    await audit(env, "admin_user_update", {
      request, actor: "admin", detail: { userId: id, email: body.email || undefined, passwordReset },
    });
    return json({ updated: 1, passwordReset });
  } catch (e) {
    return yerr(409, String(e.message ?? e));
  }
}

/** POST /admin/profiles/update {id, name?, model?} —— 改角色名/模型；profile id 不变，UUID 稳定 */
export async function adminUpdateProfile(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const body = await readJson(request);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return yerr(400, "IllegalArgumentException: 需要 id");
  const row = await env.DB.prepare(`SELECT * FROM profiles WHERE id = ?`).bind(id).first();
  if (!row) return yerr(404, "角色不存在");

  const sets = [];
  const binds = [];
  if (typeof body.name === "string" && body.name) {
    if (!NAME_RE.test(body.name)) return yerr(400, "IllegalArgumentException: 角色名需符合 ^[A-Za-z0-9_]{1,16}$");
    sets.push("name = ?");
    binds.push(body.name);
  }
  if (body.model === "slim" || body.model === "default") {
    sets.push("model = ?");
    binds.push(body.model);
  }
  if (sets.length === 0) return yerr(400, "IllegalArgumentException: 没有要修改的字段");
  try {
    await env.DB.prepare(`UPDATE profiles SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();
    await audit(env, "admin_profile_update", {
      request, actor: "admin", detail: { profileId: id, name: body.name ?? undefined, model: body.model ?? undefined },
    });
    return json({ id, updated: 1 });
  } catch (e) {
    const msg = String(e.message ?? e);
    if (/UNIQUE constraint failed: profiles\.name/i.test(msg)) return yerr(409, `此名字已被占用：${body.name}`);
    return yerr(409, msg);
  }
}

/** GET /admin/profiles?email= */
export async function adminListProfiles(request, env) {
  if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
  const email = new URL(request.url).searchParams.get("email");
  if (!email) return yerr(400, "IllegalArgumentException: 需要 email 参数");
  const user = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (!user) return yerr(404, "用户不存在");
  const { results } = await env.DB
    .prepare(`SELECT id, name, model, skin_url, cape_url FROM profiles WHERE user_id = ? ORDER BY created_at`)
    .bind(user.id)
    .all();
  return json(results);
}
