// Qxwk Passport 管理面板
// 总览页：总账号 / 正常 / 封禁 / 今日注册 四卡 + 近 24h 审计摘要
// 用户管理页：搜索（邮箱/角色名，服务端 LIKE）+ 多选 + 批量封禁/解封/删除
// 鉴权：X-Admin-Token（localStorage 记忆，仅本机）
import { useCallback, useEffect, useRef, useState } from "react";

import { GlassButton, GlassCard, GlassCounter } from "@/components/liquid-glass";
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from "@/components/liquid-glass/glass-dialog";

const TOKEN_KEY = "qxwk-panel-admin-token";

type Stats = {
  users: number;
  usersActive: number;
  usersBanned: number;
  todayRegistered: number;
  profiles: number;
  tokensActive: number;
  sessionsLive: number;
  audit24h: Record<string, number>;
  generatedAt: number;
};

type UserRow = {
  id: string;
  email: string;
  status: "active" | "banned";
  created_at: number;
  profile_names: string | null;
};

type UsersPage = { total: number; users: UserRow[] };

type ProfileRow = { id: string; name: string; model: string; skin_url: string | null; cape_url: string | null };

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Admin-Token": token, ...(init?.headers ?? {}) },
  });
  if (res.status === 403) throw new Error("令牌无效（403）");
  if (res.status === 429) throw new Error("请求过快，稍后再试（429）");
  if (!res.ok) throw new Error(`请求失败（HTTP ${res.status}）`);
  return (await res.json()) as T;
}

function StatCard({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: string }) {
  return (
    <GlassCard className="flex min-w-[10rem] flex-1 flex-col gap-1 rounded-2xl p-5">
      <div className="text-sm font-medium text-neutral-600">{label}</div>
      <div className={`text-3xl font-semibold tracking-tight ${tone ?? "text-neutral-900"}`}>
        <GlassCounter value={value} />
      </div>
      {hint && <div className="text-xs text-neutral-500">{hint}</div>}
    </GlassCard>
  );
}

/* ---------------- 编辑账号弹窗 ---------------- */

function EditDialog({
  token,
  user,
  onClose,
  onSaved,
}: {
  token: string;
  user: UserRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rows = await api<ProfileRow[]>(token, `/admin/profiles?email=${encodeURIComponent(user.email)}`);
        if (!alive) return;
        setProfiles(rows);
        setNames(Object.fromEntries(rows.map((r) => [r.id, r.name])));
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [token, user.email]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const body: Record<string, string> = { id: user.id };
      if (email.trim() && email.trim() !== user.email) body.email = email.trim();
      if (password) body.password = password;
      if (body.email || body.password) {
        await api(token, "/admin/users/update", { method: "POST", body: JSON.stringify(body) });
      }
      for (const p of profiles) {
        const next = (names[p.id] ?? p.name).trim();
        if (next && next !== p.name) {
          await api(token, "/admin/profiles/update", { method: "POST", body: JSON.stringify({ id: p.id, name: next }) });
        }
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <GlassDialogContent>
        <GlassDialogTitle>编辑账号</GlassDialogTitle>
        <GlassDialogDescription>
          {user.email}
          {password ? " · 保存后将吊销该账号全部令牌，需重新登录" : ""}
        </GlassDialogDescription>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          <label className="flex flex-col gap-1 text-sm text-neutral-700">
            邮箱
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-neutral-700">
            新密码（留空则不改）
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位"
              className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
            />
          </label>
          {profiles.map((p) => (
            <label key={p.id} className="flex flex-col gap-1 text-sm text-neutral-700">
              角色名（{p.model}）
              <input
                value={names[p.id] ?? p.name}
                onChange={(e) => setNames({ ...names, [p.id]: e.target.value })}
                className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
              />
            </label>
          ))}
          {error && <div className="text-sm text-red-600">{error}</div>}
        </div>
        <GlassDialogFooter>
          <GlassDialogClose>取消</GlassDialogClose>
          <GlassButton size="sm" onClick={() => void save()} className="rounded-xl">
            {busy ? "保存中…" : "保存"}
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* ---------------- 用户管理页 ---------------- */

const PAGE_SIZE = 50;

function UsersView({ token }: { token: string }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState<UsersPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);

  const fetchData = useCallback(
    async (query: string, off: number) => {
      setBusy(true);
      setError("");
      try {
        setPage(await api<UsersPage>(token, `/admin/users?q=${encodeURIComponent(query)}&limit=${PAGE_SIZE}&offset=${off}`));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [token],
  );

  // 搜索防抖 300ms；翻页/刷新立即查
  useEffect(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void fetchData(q, offset), 300);
    return () => clearTimeout(debounce.current);
  }, [q, offset, fetchData]);

  const rows = page?.users ?? [];
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allChecked) rows.forEach((r) => next.delete(r.id));
    else rows.forEach((r) => next.add(r.id));
    setSelected(next);
  };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const bulk = async (action: "banned" | "active" | "delete") => {
    const ids = [...selected];
    if (ids.length === 0) return;
    const verb = action === "delete" ? "永久删除" : action === "banned" ? "封禁" : "解封";
    if (!window.confirm(`确定${verb}选中的 ${ids.length} 个账号？${action === "delete" ? "该操作不可恢复（连带角色与令牌）。" : ""}`)) return;
    setBusy(true);
    setError("");
    try {
      await api(token, action === "delete" ? "/admin/users/delete" : "/admin/users/status", {
        method: "POST",
        body: JSON.stringify(action === "delete" ? { ids } : { ids, status: action }),
      });
      setSelected(new Set());
      await fetchData(q, offset);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <GlassCard className="rounded-2xl p-4">
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
          placeholder="搜索邮箱或角色名…"
          className="w-full rounded-xl border border-black/10 bg-white/60 px-4 py-2.5 text-sm outline-none backdrop-blur-md placeholder:text-neutral-400 focus:border-black/20"
        />
      </GlassCard>

      {error && <GlassCard className="rounded-2xl border border-red-200/60 p-4 text-sm text-red-700">{error}</GlassCard>}

      <GlassCard className="rounded-2xl p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-black/10 text-left text-xs text-neutral-500">
              <th className="p-3 w-10">
                <input type="checkbox" checked={allChecked} onChange={toggleAll} className="size-4 accent-blue-600" />
              </th>
              <th className="p-3">邮箱</th>
              <th className="p-3">角色</th>
              <th className="p-3">状态</th>
              <th className="p-3">注册时间</th>
              <th className="p-3 w-20">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className="border-b border-black/5 last:border-0 hover:bg-white/40">
                <td className="p-3">
                  <input
                    type="checkbox"
                    checked={selected.has(u.id)}
                    onChange={() => toggle(u.id)}
                    className="size-4 accent-blue-600"
                  />
                </td>
                <td className="p-3 font-medium text-neutral-800">{u.email}</td>
                <td className="p-3 text-neutral-600">{u.profile_names || "—"}</td>
                <td className="p-3">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      u.status === "banned" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {u.status === "banned" ? "封禁" : "正常"}
                  </span>
                </td>
                <td className="p-3 text-neutral-500 text-xs">{new Date(u.created_at).toLocaleString("zh-CN")}</td>
                <td className="p-3">
                  <GlassButton size="sm" onClick={() => setEditing(u)} className="rounded-lg">
                    编辑
                  </GlassButton>
                </td>
              </tr>
            ))}
            {rows.length === 0 && !busy && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-sm text-neutral-400">
                  没有匹配的账号
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </GlassCard>

      <div className="flex flex-wrap items-center gap-3">
        <GlassButton size="sm" onClick={() => void bulk("banned")} className="rounded-xl">
          封禁{selected.size > 0 ? `（${selected.size}）` : ""}
        </GlassButton>
        <GlassButton size="sm" onClick={() => void bulk("active")} className="rounded-xl">
          解封{selected.size > 0 ? `（${selected.size}）` : ""}
        </GlassButton>
        <GlassButton size="sm" onClick={() => void bulk("delete")} className="rounded-xl !bg-red-500/80">
          删除{selected.size > 0 ? `（${selected.size}）` : ""}
        </GlassButton>
        <div className="ml-auto flex items-center gap-2 text-sm text-neutral-600">
          <span>
            共 {page?.total ?? 0} 条 · 第 {Math.floor(offset / PAGE_SIZE) + 1} 页
          </span>
          <GlassButton size="sm" onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="rounded-xl">
            上一页
          </GlassButton>
          <GlassButton
            size="sm"
            onClick={() => offset + PAGE_SIZE < (page?.total ?? 0) && setOffset(offset + PAGE_SIZE)}
            className="rounded-xl"
          >
            下一页
          </GlassButton>
        </div>
      </div>

      {editing && (
        <EditDialog
          token={token}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void fetchData(q, offset);
          }}
        />
      )}
    </section>
  );
}

/* ---------------- 主应用 ---------------- */

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) ?? "");
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<"overview" | "users">("overview");
  // 登录输入与已验证令牌分开：敲键不触发请求，点「进入」才验证
  const [draft, setDraft] = useState("");

  const load = useCallback(
    async (t: string) => {
      if (!t) return;
      setLoading(true);
      setError("");
      try {
        setStats(await api<Stats>(t, "/admin/stats"));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    // 仅在带着已保存令牌进入面板时自动加载一次（登录页不受影响）
    if (token) void load(token);
  }, [token, load]);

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
          <p className="text-sm text-neutral-600">{loading ? "加载中…" : "Yggdrasil 管理面板"}</p>
        </div>
        <div className="flex items-center gap-3">
          <nav className="flex gap-1 rounded-full border border-black/10 bg-white/40 p-1 backdrop-blur-md">
            {(
              [
                ["overview", "总览"],
                ["users", "用户管理"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setView(key)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                  view === key ? "bg-neutral-900 text-white" : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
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

      {error && <GlassCard className="rounded-2xl border border-red-200/60 p-4 text-sm text-red-700">{error}</GlassCard>}

      {view === "overview" && (
        <>
          <section className="flex flex-wrap gap-4">
            <StatCard label="总账号数" value={stats?.users ?? 0} />
            <StatCard label="正常账户" value={stats?.usersActive ?? 0} tone="text-emerald-700" />
            <StatCard label="封禁数" value={stats?.usersBanned ?? 0} tone="text-red-600" />
            <StatCard label="今日注册" value={stats?.todayRegistered ?? 0} hint="Asia/Shanghai 当天" />
          </section>

          {stats && (
            <GlassCard className="rounded-2xl p-5">
              <div className="mb-3 text-sm font-medium text-neutral-600">服务状态</div>
              <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-neutral-700">
                <span>角色 <b className="text-neutral-900">{stats.profiles}</b></span>
                <span>有效令牌 <b className="text-neutral-900">{stats.tokensActive}</b></span>
                <span>待验证会话 <b className="text-neutral-900">{stats.sessionsLive}</b></span>
              </div>
              <div className="mt-4 mb-3 text-sm font-medium text-neutral-600">近 24h 审计事件</div>
              <div className="flex flex-wrap gap-2">
                {Object.keys(stats.audit24h).length === 0 && <span className="text-sm text-neutral-500">暂无事件</span>}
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
          )}
        </>
      )}

      {view === "users" && <UsersView token={token} />}
    </main>
  );
}
