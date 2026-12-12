// 公开自助注册（POST /authserver/register）
// 前置：TURNSTILE_SECRET_KEY 已配置（否则端点 fail-closed 返回 503）
// 请求体: { email, password, name, turnstileToken } —— name 为首个角色名（MC 规则）
// 返回: 201 { id, profileId, name }
import { json, yerr, readJson, NAME_RE } from "../lib/helpers.js";
import { verifyTurnstile } from "../lib/turnstile.js";
import { createUser } from "../yggdrasil/authserver.js";
import { uuidNoHyphen } from "../lib/crypto.js";
import { audit } from "../lib/audit.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function register(request, env) {
  const secret = env.TURNSTILE_SECRET_KEY;
  // 临时开关：secret === "DISABLED" 时完全关闭人机验证（朋友测试期用；正式开放前必须换真密钥）
  const turnstileOff = secret === "DISABLED";
  if (!secret) {
    return yerr(503, "ResourceUnavailableException: 公开注册未启用（未配置 TURNSTILE_SECRET_KEY）");
  }

  const body = await readJson(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const turnstileToken = typeof body?.turnstileToken === "string" ? body.turnstileToken : "";

  if (!EMAIL_RE.test(email) || password.length < 8) {
    return yerr(400, "IllegalArgumentException: 需要合法 email 与 8 位以上 password");
  }
  if (!NAME_RE.test(name)) {
    return yerr(400, "IllegalArgumentException: 角色名需符合 MC 规则 ^[A-Za-z0-9_]{1,16}$");
  }
  if (!turnstileOff && !turnstileToken) {
    return yerr(403, "ForbiddenOperationException: 缺少人机验证凭据（Turnstile）");
  }

  const ip = request.headers.get("cf-connecting-ip");
  const v = turnstileOff ? { ok: true, disabled: true } : await verifyTurnstile(secret, turnstileToken, ip);
  if (!v.ok) {
    await audit(env, "register_fail", { request, actor: email, result: "deny", detail: { reason: "turnstile", errorCodes: v.errorCodes } });
    return yerr(403, "ForbiddenOperationException: 人机验证失败");
  }

  let userId;
  try {
    userId = await createUser(env, email, password);
  } catch (e) {
    await audit(env, "register_fail", { request, actor: email, result: "deny", detail: { reason: String(e.message ?? e) } });
    return yerr(409, String(e.message ?? e));
  }

  const profileId = uuidNoHyphen();
  try {
    await env.DB
      .prepare(`INSERT INTO profiles (id, user_id, name, model, created_at) VALUES (?, ?, ?, 'default', ?)`)
      .bind(profileId, userId, name, Date.now())
      .run();
  } catch (e) {
    // 角色名被占用：用户已建，提示改用管理端补建或换名
    await audit(env, "register_fail", { request, actor: email, result: "error", detail: { reason: "profile conflict", profile: name } });
    return yerr(409, "IllegalArgumentException: 角色名已被占用，账号已创建但需补建角色");
  }

  await audit(env, "register_ok", { request, actor: email, detail: { profileId, name } });
  return json({ id: userId, profileId, name }, 201);
}
