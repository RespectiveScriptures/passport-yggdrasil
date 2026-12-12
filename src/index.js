// Passport Yggdrasil — 路由入口（Cloudflare Worker，零依赖）
// 规范: https://github.com/yushijinhun/authlib-injector/wiki/Yggdrasil-服务端技术规范
import { yerr } from "./lib/helpers.js";
import { normalizePem } from "./lib/sign.js";
import { authenticate, refresh, validate, invalidate } from "./yggdrasil/authserver.js";
import { join, hasJoined } from "./yggdrasil/sessionserver.js";
import { queryProfiles, profileByUuid } from "./yggdrasil/profile.js";
import { adminCreateUser, adminCreateProfile, adminSetTextures, adminListProfiles } from "./admin.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Admin-Token",
  "Access-Control-Max-Age": "86400",
};

function withCors(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/** GET / —— 根元数据（authlib-injector 启动时读取） */
function metadata(env) {
  return {
    signaturePublickey: normalizePem(env.PUBLIC_KEY_PEM ?? "", "PUBLIC KEY"),
    skinDomains: String(env.SKIN_DOMAINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    meta: {
      serverName: env.SERVER_NAME ?? "Passport Yggdrasil",
      implementationOf: { authlib: 1 },
      "feature.unicode_plus": true,
    },
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
    try {
      return withCors(await route(request, env));
    } catch (e) {
      console.error("unhandled", e);
      return withCors(yerr(500, "Internal server error: " + String(e.message ?? e), "IllegalStateException"));
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  // 根元数据（仅 GET）
  if (method === "GET" && (path === "/" || path === "/yggdrasil" || path === "/yggdrasil/")) {
    return Response.json(metadata(env));
  }

  // AuthServer
  if (method === "POST" && path === "/authserver/authenticate") return authenticate(request, env);
  if (method === "POST" && path === "/authserver/refresh") return refresh(request, env);
  if (method === "POST" && path === "/authserver/validate") return validate(request, env);
  if (method === "POST" && path === "/authserver/invalidate") return invalidate(request, env);

  // SessionServer
  if (method === "POST" && path === "/sessionserver/session/minecraft/join") return join(request, env);
  if (method === "GET" && path === "/sessionserver/session/minecraft/hasJoined") return hasJoined(request, env);

  // Profile API
  if (method === "POST" && path === "/api/profiles/minecraft") return queryProfiles(request, env);
  const m = path.match(/^\/sessionserver\/session\/minecraft\/profile\/([0-9a-fA-F-]{32,36})$/);
  if (method === "GET" && m) return profileByUuid(request, env, m[1]);

  // Admin（第一版账号管理）
  if (path.startsWith("/admin/")) {
    if (method === "POST" && path === "/admin/users") return adminCreateUser(request, env);
    if (method === "POST" && path === "/admin/profiles") return adminCreateProfile(request, env);
    if (method === "POST" && path === "/admin/textures") return adminSetTextures(request, env);
    if (method === "GET" && path === "/admin/profiles") return adminListProfiles(request, env);
    return yerr(404, "Not found");
  }

  return yerr(404, "Not found", "ResourceNotFoundException");
}
