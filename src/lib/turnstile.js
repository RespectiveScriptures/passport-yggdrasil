// Cloudflare Turnstile 人机验证（公开注册防机器人）
// 文档: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
// 启用方式：wrangler secret put TURNSTILE_SECRET_KEY（未配置时公开注册端点 fail-closed 返回 503）

// Cloudflare 官方测试密钥：永远通过（https://developers.cloudflare.com/turnstile/troubleshooting/testing-page-preview-keys/）
// 仅在本地开发/冒烟时把 TURNSTILE_SECRET_KEY 配成它使用；生产环境严禁使用测试密钥。
const CF_TEST_SECRET = "1x0000000000000000000000000000000-AA";
const CF_DUMMY_TOKEN_PREFIX = "XXXX.DUMMY";
// 临时开关：secret 配成 "DISABLED" 时完全跳过人机验证（朋友测试期用；正式开放前必须换真密钥）
const DISABLED = "DISABLED";

/**
 * @param {string} secret TURNSTILE_SECRET_KEY
 * @param {string} token 前端 widget 返回的 cf-turnstile-response
 * @param {string|null} remoteip 用户 IP（可选）
 * @returns {Promise<{ok: boolean, errorCodes?: string[]}>}
 */
export async function verifyTurnstile(secret, token, remoteip = null) {
  // 临时关闭：完全跳过人机验证
  if (secret === DISABLED) {
    return { ok: true, disabled: true };
  }
  // 测试密钥 + 官方假令牌：跳过网络校验（本地无外网/无代理时 siteverify 不可达）
  if (secret === CF_TEST_SECRET && token.startsWith(CF_DUMMY_TOKEN_PREFIX)) {
    return { ok: true };
  }
  const body = new URLSearchParams({ secret, response: token });
  if (remoteip) body.set("remoteip", remoteip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = await res.json();
    return { ok: Boolean(data?.success), errorCodes: data?.["error-codes"] };
  } catch {
    // 验证服务不可达：fail-closed（宁可拒绝注册）
    return { ok: false, errorCodes: ["internal-error"] };
  }
}
