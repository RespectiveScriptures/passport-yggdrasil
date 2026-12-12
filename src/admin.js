// 管理端点：建用户 / 建角色 / 设材质（第一版独立账号体系；正式接入通行证主库后逐步替换）
import { json, yerr, readJson, requireAdmin, NAME_RE } from "./lib/helpers.js";
import { createUser } from "./yggdrasil/authserver.js";
import { uuidNoHyphen } from "./lib/crypto.js";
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
    return yerr(409, String(e.message ?? e));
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
  const out = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM users`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM profiles`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM tokens WHERE revoked = 0 AND expires_at > ?`).bind(now),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM sessions`), // 在窗口内等待 hasJoined 的会话（正常应≈0）
    env.DB.prepare(`SELECT event, COUNT(*) AS n FROM audit_log WHERE ts > ? GROUP BY event`).bind(dayAgo),
  ]);
  const [users, profiles, tokensActive, sessionsLive, auditRows] = out;
  const audit24h = {};
  for (const r of auditRows.results ?? []) audit24h[r.event] = r.n;
  return json({
    users: users.results[0].n,
    profiles: profiles.results[0].n,
    tokensActive: tokensActive.results[0].n,
    sessionsLive: sessionsLive.results[0].n,
    audit24h,
    generatedAt: now,
  });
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
