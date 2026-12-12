// Qxwk Passport 管理面板 —— 第一版：总览（/admin/stats）+ 审计摘要
// 鉴权：X-Admin-Token（localStorage 记忆，仅本机）。所有请求走同源 /admin/*（vite dev 代理到 wrangler :8787）。
import { useCallback, useEffect, useState } from "react";

import { GlassBadge, GlassButton, GlassCard, GlassCounter } from "@/components/liquid-glass";

const TOKEN_KEY = "qxwk-panel-admin-token";

type Stats = {
  users: number;
  profiles: number;
  tokensActive: number;
  sessionsLive: number;
  audit24h: Record<string, number>;
  generatedAt: number;
};

async function fetchStats(token: string): Promise<Stats> {
  const res = await fetch("/admin/stats", { headers: { "X-Admin-Token": token } });
  if (res.status === 403) throw new Error("令牌无效（403）");
  if (res.status === 429) throw new Error("请求过快，稍后再试（429）");
  if (!res.ok) throw new Error(`加载失败（HTTP ${res.status}）`);
  return (await res.json()) as Stats;
}

function StatCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <GlassCard className="flex min-w-[10rem] flex-1 flex-col gap-1 rounded-2xl p-5">
      <div className="text-sm font-medium text-neutral-600">{label}</div>
      <div className="text-3xl font-semibold tracking-tight text-neutral-900">
        <GlassCounter value={value} />
      </div>
      {hint && <div className="text-xs text-neutral-500">{hint}</div>}
    </GlassCard>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) ?? "");
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // 登录输入与已验证令牌分开：敲键不触发请求，点「进入」才验证
  const [draft, setDraft] = useState("");

  const load = useCallback(async (t: string) => {
    if (!t) return;
    setLoading(true);
    setError("");
    try {
      setStats(await fetchStats(t));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // 仅在带着已保存令牌进入面板时自动加载一次（登录页不受影响）
    if (token) void load(token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unlock = () => {
    const t = draft.trim();
    if (!t) return;
    setToken(t);
    localStorage.setItem(TOKEN_KEY, t);
    void load(t);
  };

  if (!token) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <GlassCard className="w-full max-w-md rounded-3xl p-8">
          <h1 className="mb-1 text-xl font-semibold text-neutral-900">Qxwk Passport 管理面板</h1>
          <p className="mb-6 text-sm text-neutral-600">输入管理令牌（wrangler secret 的 ADMIN_TOKEN）</p>
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && unlock()}
            placeholder="ADMIN_TOKEN"
            className="mb-4 w-full rounded-xl border border-black/10 bg-white/50 px-4 py-2.5 text-sm outline-none backdrop-blur-md placeholder:text-neutral-400 focus:border-black/20"
          />
          <GlassButton onClick={unlock} className="w-full rounded-xl">
            进入
          </GlassButton>
        </GlassCard>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Qxwk Passport</h1>
          <p className="text-sm text-neutral-600">Yggdrasil 服务总览</p>
        </div>
        <div className="flex items-center gap-3">
          <GlassBadge>{loading ? "加载中" : error ? "异常" : "在线"}</GlassBadge>
          <GlassButton size="sm" onClick={() => void load(token)}>
            刷新
          </GlassButton>
          <GlassButton
            size="sm"
            onClick={() => {
              localStorage.removeItem(TOKEN_KEY);
              setStats(null);
              setToken("");
              setDraft("");
            }}
          >
            退出
          </GlassButton>
        </div>
      </header>

      {error && (
        <GlassCard className="rounded-2xl border border-red-200/60 p-4 text-sm text-red-700">{error}</GlassCard>
      )}

      {stats && (
        <>
          <section className="flex flex-wrap gap-4">
            <StatCard label="用户" value={stats.users} hint="registered accounts" />
            <StatCard label="角色" value={stats.profiles} hint="profiles" />
            <StatCard label="有效令牌" value={stats.tokensActive} hint="未撤销且未过期" />
            <StatCard label="待验证会话" value={stats.sessionsLive} hint="join 窗口内（正常≈0）" />
          </section>

          <GlassCard className="rounded-2xl p-5">
            <div className="mb-3 text-sm font-medium text-neutral-600">近 24h 审计事件</div>
            <div className="flex flex-wrap gap-2">
              {Object.keys(stats.audit24h).length === 0 && (
                <span className="text-sm text-neutral-500">暂无事件</span>
              )}
              {Object.entries(stats.audit24h)
                .sort((a, b) => b[1] - a[1])
                .map(([event, n]) => (
                  <span
                    key={event}
                    className="rounded-full border border-black/10 bg-white/50 px-3 py-1 text-xs font-medium text-neutral-700 backdrop-blur-sm"
                  >
                    {event} <span className="ml-1 font-semibold text-neutral-900">{n}</span>
                  </span>
                ))}
            </div>
            <div className="mt-3 text-xs text-neutral-400">
              生成于 {new Date(stats.generatedAt).toLocaleString("zh-CN")}
            </div>
          </GlassCard>
        </>
      )}
    </main>
  );
}
