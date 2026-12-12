// Passport Yggdrasil — 路由入口（Cloudflare Worker，零依赖）
// 规范: https://github.com/yushijinhun/authlib-injector/wiki/Yggdrasil-服务端技术规范
import { yerr, requireAdmin } from "./lib/helpers.js";
import { rateLimit } from "./lib/ratelimit.js";
import { normalizePem } from "./lib/sign.js";
import { authenticate, refresh, validate, invalidate } from "./yggdrasil/authserver.js";
import { join, hasJoined } from "./yggdrasil/sessionserver.js";
import { queryProfiles, profileByUuid } from "./yggdrasil/profile.js";
import { adminCreateUser, adminCreateProfile, adminSetTextures, adminListProfiles, adminStats, adminListUsers, adminSetUserStatus, adminDeleteUsers, adminUpdateUser, adminUpdateProfile } from "./admin.js";
import { register } from "./yggdrasil/register.js";
import { audit, listAudit, cleanupAudit } from "./lib/audit.js";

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
  async scheduled(event, env, ctx) {
    // 每日 UTC 00:00 清理 30 天前的审计日志
    ctx.waitUntil(cleanupAudit(env, 30 * 86400_000).catch(() => {}));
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

  // 应用层限流（D1 确定性计数，CF 免费版 Rate Limit binding 实测 burst 不生效）：
  //   auth 组（authenticate/refresh/invalidate）15 次/60s —— 防撞库
  //   admin 组 30 次/60s —— 防暴力猜管理令牌
  //   join/hasJoined/profiles 为 MC 服务端高频正常流量，不限，靠 CF 平台层 DDoS 防护兜底
  // D1 检查失败时 fail-open（放行）：限流不可用不能拖垮主服务
  const isAuth = path.startsWith("/authserver/");
  const isAdmin = path.startsWith("/admin/");
  if (isAuth || isAdmin) {
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const scope = isAuth ? "auth" : "admin";
    const limit = isAuth ? 15 : 30;
    try {
      const ok = await rateLimit(env, scope, ip, limit);
      if (!ok) {
        // 攻击/异常流量留痕（fail-open 之外的确定性 429 才到这）
        await audit(env, "rate_limited", { request, ip, actor: isAuth ? "authserver" : "admin", result: "deny", detail: { path, limit } });
        return yerr(429, "Too many requests. Please slow down.", "RateLimitException");
      }
    } catch {
      // fail-open：限流存储异常时放行
    }
  }

  // AuthServer（register 为公开自助注册，Turnstile 保护；未配密钥时 503 fail-closed）
  if (method === "POST" && path === "/authserver/authenticate") return authenticate(request, env);
  if (method === "POST" && path === "/authserver/refresh") return refresh(request, env);
  if (method === "POST" && path === "/authserver/validate") return validate(request, env);
  if (method === "POST" && path === "/authserver/invalidate") return invalidate(request, env);
  if (method === "POST" && path === "/authserver/register") return register(request, env);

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
    if (method === "GET" && path === "/admin/stats") return adminStats(request, env);
    if (method === "GET" && path === "/admin/users") return adminListUsers(request, env);
    if (method === "POST" && path === "/admin/users/status") return adminSetUserStatus(request, env);
    if (method === "POST" && path === "/admin/users/delete") return adminDeleteUsers(request, env);
    if (method === "POST" && path === "/admin/users/update") return adminUpdateUser(request, env);
    if (method === "POST" && path === "/admin/profiles/update") return adminUpdateProfile(request, env);
    if (method === "GET" && path === "/admin/profiles") return adminListProfiles(request, env);
    if (method === "GET" && path === "/admin/audit") {
      if (!requireAdmin(request, env)) return yerr(403, "需要 X-Admin-Token");
      const u = new URL(request.url);
      const rows = await listAudit(env, { limit: u.searchParams.get("limit"), event: u.searchParams.get("event") });
      return Response.json(rows);
    }
    return yerr(404, "Not found");
  }

  return yerr(404, "Not found", "ResourceNotFoundException");
}
