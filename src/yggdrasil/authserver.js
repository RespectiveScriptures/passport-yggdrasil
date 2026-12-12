// Yggdrasil AuthServer: authenticate / refresh / validate / invalidate
// 规范: https://github.com/yushijinhun/authlib-injector/wiki/Yggdrasil-%E6%9C%8D%E5%8A%A1%E7%AB%AF%E6%8A%80%E6%9C%AF%E8%A7%84%E8%8C%83
import { json, yerr, noContent, readJson, lookupToken, TOKEN_TTL_MS } from "../lib/helpers.js";
import { hashPassword, verifyPassword, randomToken } from "../lib/crypto.js";
import { audit } from "../lib/audit.js";

const INVALID_CREDENTIALS = "Invalid credentials. Invalid username or password.";
const BAD_TOKEN = "Invalid token.";
const BAD_CLIENT_TOKEN = "Invalid clientToken.";

/** 按邮箱或角色名找用户，并选一个默认角色 */
async function findUserWithDefaultProfile(env, username) {
  let user = await env.DB.prepare(`SELECT id, email, status FROM users WHERE email = ?`).bind(username).first();
  let profile = null;
  if (!user) {
    profile = await env.DB
      .prepare(`SELECT * FROM profiles WHERE name = ? COLLATE NOCASE LIMIT 1`)
      .bind(username)
      .first();
    if (profile) user = await env.DB.prepare(`SELECT id, email, status FROM users WHERE id = ?`).bind(profile.user_id).first();
  }
  if (!user) return null;
  if (!profile) {
    profile = await env.DB
      .prepare(`SELECT * FROM profiles WHERE user_id = ? ORDER BY created_at LIMIT 1`)
      .bind(user.id)
      .first();
  }
  return { user, profile };
}

function authResponse(tokenRow, clientToken, profile, user, requestUser) {
  const body = { accessToken: tokenRow, clientToken };
  if (profile) body.selectedProfile = { id: profile.id, name: profile.name };
  if (requestUser) body.user = { id: user.id };
  return json(body);
}

/** POST /authserver/authenticate */
export async function authenticate(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.username !== "string" || typeof body.password !== "string") {
    return yerr(400, INVALID_CREDENTIALS);
  }
  const { username, password, clientToken, requestUser } = body;
  const found = await findUserWithDefaultProfile(env, username);
  if (!found) {
    await audit(env, "auth_fail", { request, actor: username, result: "deny", detail: { reason: "no such user" } });
    return yerr(403, INVALID_CREDENTIALS);
  }
  if (found.user.status === "banned") {
    // 封禁账号：拒绝且不留模糊空间（密码是否正确不泄露）
    await audit(env, "auth_fail", { request, actor: username, result: "deny", detail: { reason: "banned" } });
    return yerr(403, "This account is banned.");
  }

  const userRow = await env.DB.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(found.user.id).first();
  if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
    await audit(env, "auth_fail", { request, actor: username, result: "deny", detail: { reason: "bad password" } });
    return yerr(403, INVALID_CREDENTIALS);
  }

  // clientToken 是客户端持有的会话标识：缺省则生成新的；带则原样绑定
  const ct = typeof clientToken === "string" && clientToken ? clientToken : randomToken();
  const accessToken = randomToken();
  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO tokens (access_token, user_id, profile_id, client_token, created_at, expires_at, revoked)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(accessToken, found.user.id, found.profile?.id ?? null, ct, now, now + TOKEN_TTL_MS)
    .run();
  await audit(env, "auth_ok", { request, actor: found.user.email, detail: { profile: found.profile?.name ?? null } });
  return authResponse(accessToken, ct, found.profile, found.user, Boolean(requestUser));
}

/** POST /authserver/refresh */
export async function refresh(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.accessToken !== "string") return yerr(400, BAD_TOKEN);
  const found = await lookupToken(env, body.accessToken);
  if (!found) {
    await audit(env, "refresh_fail", { request, result: "deny", detail: { reason: "invalid token" } });
    return yerr(403, BAD_TOKEN);
  }
  if (body.clientToken !== undefined && body.clientToken !== null && body.clientToken !== found.row.client_token) {
    return yerr(403, BAD_CLIENT_TOKEN);
  }

  // 可选：refresh 时切换选中角色（必须属于该用户）
  let profile = found.profile;
  const sel = body.selectedProfile;
  if (sel && typeof sel.id === "string") {
    const p = await env.DB
      .prepare(`SELECT * FROM profiles WHERE id = ? AND user_id = ?`)
      .bind(sel.id, found.user.id)
      .first();
    if (!p) return yerr(403, "IllegalArgumentException: selectedProfile is not owned by this account.");
    profile = p;
  }

  // 吊销旧 token，签发新 token（clientToken 保持不变）
  await env.DB.prepare(`UPDATE tokens SET revoked = 1 WHERE access_token = ?`).bind(body.accessToken).run();
  const accessToken = randomToken();
  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO tokens (access_token, user_id, profile_id, client_token, created_at, expires_at, revoked)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(accessToken, found.user.id, profile?.id ?? null, found.row.client_token, now, now + TOKEN_TTL_MS)
    .run();

  const res = authResponse(accessToken, found.row.client_token, profile, found.user, Boolean(body.requestUser));
  return res;
}

/** POST /authserver/validate */
export async function validate(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.accessToken !== "string") return yerr(400, BAD_TOKEN);
  const found = await lookupToken(env, body.accessToken, body.clientToken);
  return found ? noContent() : yerr(403, BAD_TOKEN);
}

/** POST /authserver/invalidate —— 按 Yggdrasil 规范，无论成败都返回 204 */
export async function invalidate(request, env) {
  const body = await readJson(request);
  if (body && typeof body.accessToken === "string") {
    const found = await lookupToken(env, body.accessToken, body.clientToken);
    if (found || !(body.clientToken !== undefined && body.clientToken !== null)) {
      await env.DB.prepare(`UPDATE tokens SET revoked = 1 WHERE access_token = ?`).bind(body.accessToken).run();
    }
  }
  return noContent();
}

/** 便捷函数：管理端建用户时复用 */
export async function createUser(env, email, password) {
  const id = crypto.randomUUID().replace(/-/g, "");
  const hash = await hashPassword(password);
  await env.DB
    .prepare(`INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`)
    .bind(id, email, hash, Date.now())
    .run();
  return id;
}
