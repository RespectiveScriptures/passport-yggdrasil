// Cloudflare Turnstile 人机验证（公开注册防机器人）
// 文档: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
// 启用方式：wrangler secret put TURNSTILE_SECRET_KEY（未配置时公开注册端点 fail-closed 返回 503）

/**
 * @param {string} secret TURNSTILE_SECRET_KEY
 * @param {string} token 前端 widget 返回的 cf-turnstile-response
 * @param {string|null} remoteip 用户 IP（可选）
 * @returns {Promise<{ok: boolean, errorCodes?: string[]}>}
 */
export async function verifyTurnstile(secret, token, remoteip = null) {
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
