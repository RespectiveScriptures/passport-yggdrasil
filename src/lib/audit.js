// 审计日志：登录/注册/进服/管理操作留痕（fail-open，审计失败不影响主流程）
// detail 中绝不含密码与 token 原文。

/**
 * @param {object} opts { request?, ip?, actor?, result?, detail? }
 *   request 存在时自动取 cf-connecting-ip
 */
export async function audit(env, event, opts = {}) {
  try {
    const ip = opts.ip ?? opts.request?.headers?.get("cf-connecting-ip") ?? null;
    await env.DB
      .prepare(`INSERT INTO audit_log (ts, event, ip, actor, result, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(Date.now(), event, ip, opts.actor ?? null, opts.result ?? "ok", opts.detail ? JSON.stringify(opts.detail) : null)
      .run();
  } catch {
    // fail-open：审计存储异常不拖垮主服务
  }
}

/** GET /admin/audit 查询（管理员） */
export async function listAudit(env, { limit = 50, event = null } = {}) {
  const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
  if (event) {
    const { results } = await env.DB
      .prepare(`SELECT id, ts, event, ip, actor, result, detail FROM audit_log WHERE event = ? ORDER BY ts DESC LIMIT ?`)
      .bind(event, lim)
      .all();
    return results ?? [];
  }
  const { results } = await env.DB
    .prepare(`SELECT id, ts, event, ip, actor, result, detail FROM audit_log ORDER BY ts DESC LIMIT ?`)
    .bind(lim)
    .all();
  return results ?? [];
}

/** 定期清理（cron 调用）：删除 olderThanMs 之前的记录 */
export async function cleanupAudit(env, olderThanMs = 30 * 86400_000) {
  const cutoff = Date.now() - olderThanMs;
  const res = await env.DB.prepare(`DELETE FROM audit_log WHERE ts < ?1`).bind(cutoff).run();
  return res?.meta?.changes ?? 0;
}
