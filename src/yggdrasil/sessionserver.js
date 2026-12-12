// Yggdrasil SessionServer: join / hasJoined —— 进服验证的核心闭环
import { json, yerr, noContent, readJson, lookupToken, UUID_RE, SESSION_TTL_MS } from "../lib/helpers.js";
import { profilePayload } from "../lib/textures.js";
import { audit } from "../lib/audit.js";

/** POST /sessionserver/session/minecraft/join */
export async function join(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.accessToken !== "string") return yerr(400, "Invalid token.");

  const serverId = typeof body.serverId === "string" ? body.serverId : "";
  const profileId = body.selectedProfile && typeof body.selectedProfile.id === "string" ? body.selectedProfile.id : "";
  if (!serverId || !UUID_RE.test(profileId)) return yerr(400, "IllegalArgumentException: malformed request.");

  const found = await lookupToken(env, body.accessToken);
  if (!found) return yerr(403, "Invalid token.");
  if (!found.row.profile_id || found.row.profile_id !== profileId) {
    return yerr(403, "Invalid token: accessToken does not match selectedProfile.");
  }

  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO sessions (server_id, profile_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT(server_id) DO UPDATE SET profile_id = excluded.profile_id, created_at = excluded.created_at`
    )
    .bind(serverId, profileId, now)
    .run();
  await audit(env, "join_ok", { request, actor: profileId, detail: { serverId } });
  return noContent();
}

/** GET /sessionserver/session/minecraft/hasJoined?username=&serverId= —— 成功 200，失败 204 */
export async function hasJoined(request, env) {
  const url = new URL(request.url);
  const username = url.searchParams.get("username") ?? "";
  const serverId = url.searchParams.get("serverId") ?? "";
  if (!username || !serverId) return noContent();

  const session = await env.DB.prepare(`SELECT * FROM sessions WHERE server_id = ?`).bind(serverId).first();
  if (!session || session.created_at < Date.now() - SESSION_TTL_MS) {
    if (session) await env.DB.prepare(`DELETE FROM sessions WHERE server_id = ?`).bind(serverId).run();
    return noContent();
  }

  const profile = await env.DB
    .prepare(`SELECT * FROM profiles WHERE id = ? AND name = ? COLLATE NOCASE`)
    .bind(session.profile_id, username)
    .first();
  if (!profile) return noContent();

  // 一次性：验证成功即销毁会话
  await env.DB.prepare(`DELETE FROM sessions WHERE server_id = ?`).bind(serverId).run();
  return json(await profilePayload(env, profile));
}
