// 通用响应与校验工具
import { uuidNoHyphen, timingSafeEqual } from "./crypto.js";

export const NAME_RE = /^[A-Za-z0-9_]{1,16}$/;
export const UUID_RE = /^[0-9a-f]{32}$/;
export const SERVER_ID_RE = /^[0-9a-f]{32,}$/i; // 客户端与服务端约定串，Mojang 为 32 hex，authlib 放宽

export const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // accessToken 有效期 30 天
export const SESSION_TTL_MS = 60 * 1000;           // join 后 hasJoined 的窗口

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export function yerr(status, errorMessage, error = "ForbiddenOperationException") {
  return json({ error, errorMessage }, status);
}

export function noContent() {
  return new Response(null, { status: 204 });
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function requireAdmin(request, env) {
  const token = request.headers.get("X-Admin-Token") ?? "";
  return env.ADMIN_TOKEN && timingSafeEqual(token, env.ADMIN_TOKEN);
}

export function newUserId() {
  return uuidNoHyphen();
}

/**
 * 校验 accessToken（可选匹配 clientToken），返回 {token, user, profile} 或 null。
 * profile 可为 null（token 未绑定角色）。
 */
export async function lookupToken(env, accessToken, clientToken) {
  if (!accessToken) return null;
  const row = await env.DB
    .prepare(
      `SELECT t.access_token, t.client_token, t.expires_at, t.revoked, t.user_id, t.profile_id
       FROM tokens t WHERE t.access_token = ?`
    )
    .bind(accessToken)
    .first();
  if (!row || row.revoked || row.expires_at <= Date.now()) return null;
  if (clientToken !== undefined && clientToken !== null && row.client_token !== clientToken) return null;

  const user = await env.DB.prepare(`SELECT id, email FROM users WHERE id = ?`).bind(row.user_id).first();
  if (!user) return null;
  let profile = null;
  if (row.profile_id) {
    profile = await env.DB.prepare(`SELECT * FROM profiles WHERE id = ?`).bind(row.profile_id).first();
  }
  return { row, user, profile };
}
