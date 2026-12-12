// D1 确定性限流：单条原子 upsert，60s 固定窗口
// CF 免费版 Rate Limiting binding 为近似计数，burst 下实测放行，故用 D1 计数兜底。
// 注意：每请求一次写，免费版 D1 写额度 100k rows/day——只对低频安全敏感端点启用。

const WINDOW_MS = 60_000;

/**
 * @returns {Promise<boolean>} true=放行 false=超限
 */
export async function rateLimit(env, scope, ip, limit) {
  const now = Date.now();
  const key = `${scope}:${ip}`;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start <= ?2 - ${WINDOW_MS} THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start <= ?2 - ${WINDOW_MS} THEN ?2 ELSE window_start END
     RETURNING count`
  )
    .bind(key, now)
    .first();
  return (row?.count ?? 1) <= limit;
}
