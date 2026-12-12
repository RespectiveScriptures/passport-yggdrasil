// Qxwk Passport 管理面板
// 总览页：总账号 / 正常 / 封禁 / 今日注册 四卡 + 近 24h 审计摘要
// 用户管理页：搜索（邮箱/角色名，服务端 LIKE）+ 多选 + 批量封禁/解封/删除
// 鉴权：X-Admin-Token（localStorage 记忆，仅本机）
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";

import { HugeiconsIcon } from "@hugeicons/react";
import { PlusSignIcon, Settings01Icon } from "@hugeicons/core-free-icons";

import { GlassCard, GlassCounter, GlassSlideToConfirm } from "@/components/liquid-glass";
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
  if (res.status === 403) throw new Error("密码错误，请重新输入");
  if (res.status === 429) throw new Error("请求过快，稍后再试（429）");
  if (!res.ok) throw new Error(`请求失败（HTTP ${res.status}）`);
  return (await res.json()) as T;
}

function StatCard({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: string }) {
  return (
    <GlassCard className="flex min-w-0 flex-col gap-1 rounded-2xl p-4 @md:p-5">
      <div className="text-xs font-medium text-neutral-600 @md:text-sm">{label}</div>
      <div className={`text-2xl font-semibold tracking-tight @md:text-3xl ${tone ?? "text-neutral-900"}`}>
        <GlassCounter value={value} />
      </div>
      {hint && <div className="text-[11px] text-neutral-500 @md:text-xs">{hint}</div>}
    </GlassCard>
  );
}

/* 统一按钮样式：按弹窗「取消」键的安静胶囊风格（软底、全圆角、按压微缩） */
const BTN =
  "inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap text-neutral-700 select-none outline-none transition-[background-color,scale] duration-150 bg-black/[0.06] hover:bg-black/10 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40";

/* 邮箱格式：本地部分@域名，域名需带点且顶级域至少 2 位 */
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

function Btn({ className = "", ...rest }: ComponentProps<"button">) {
  return <button type="button" className={`${BTN} ${className}`} {...rest} />;
}

/* 刷新图标按钮（45×45 玻璃方块，line-md 动效图标） */
function RefreshIconButton({ onClick, title }: { onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex size-[45px] cursor-pointer items-center justify-center rounded-full border border-black/10 bg-white/50 text-neutral-700 shadow-sm backdrop-blur-md transition hover:bg-white/75 hover:shadow-md active:scale-[0.95] active:shadow-sm select-none outline-none"
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
          <path strokeDasharray="34" d="M12 6c3.31 0 6 2.69 6 6c0 3.31 -2.69 6 -6 6c-3.31 0 -6 -2.69 -6 -6v-2.5">
            <animate fill="freeze" attributeName="stroke-dashoffset" dur="0.4s" values="34;0" />
          </path>
          <path strokeDasharray="8" strokeDashoffset="8" d="M6 9l-3 3M6 9l3 3">
            <animate fill="freeze" attributeName="stroke-dashoffset" begin="0.4s" dur="0.2s" to="0" />
          </path>
        </g>
      </svg>
    </button>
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
  const [newName, setNewName] = useState("");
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
      if (!EMAIL_RE.test(email.trim())) throw new Error("邮箱格式不正确");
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
      // 账号还没有角色：可顺手建一个
      const finalEmail = (body.email as string) || user.email;
      if (!profiles.length && newName.trim()) {
        await api(token, "/admin/profiles", { method: "POST", body: JSON.stringify({ email: finalEmail, name: newName.trim() }) });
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
          {!profiles.length && (
            <label className="flex flex-col gap-1 text-sm text-neutral-700">
              角色名（该账号还没有角色，填写即新建；可留空）
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="MC 规则：字母/数字/下划线，≤16 字"
                className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
              />
            </label>
          )}
          {email.trim() !== "" && !EMAIL_RE.test(email.trim()) && (
            <div className="text-xs text-red-600">邮箱格式不正确（示例：name@example.com）</div>
          )}
          {error && <div className="text-sm text-red-600">{error}</div>}
        </div>
        <GlassDialogFooter>
          <GlassDialogClose>取消</GlassDialogClose>
          <Btn
            onClick={() => void save()}
            disabled={busy || !EMAIL_RE.test(email.trim())}
            className="grow !h-12 !px-5 text-[15px]"
          >
            {busy ? "保存中…" : "保存"}
          </Btn>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* ---------------- 用户管理页 ---------------- */

const PAGE_SIZE = 10;

type BulkAction = "banned" | "active" | "delete";

const ACTION_TEXT: Record<BulkAction, { verb: string; title: (n: number) => string; desc: string; danger: boolean }> = {
  banned: {
    verb: "封禁",
    title: (n) => `确认封禁 ${n} 个账号？`,
    desc: "封禁后账号无法登录，现有令牌立即失效。",
    danger: false,
  },
  active: {
    verb: "解封",
    title: (n) => `确认解封 ${n} 个账号？`,
    desc: "解封后账号可正常登录，需重新登录获取令牌。",
    danger: false,
  },
  delete: {
    verb: "删除",
    title: (n) => `确认永久删除 ${n} 个账号？`,
    desc: "将连带删除角色与令牌，此操作不可恢复。",
    danger: true,
  },
};

/* 二次确认弹窗（滑动确认） */
function ConfirmDialog({
  pending,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  pending: { action: BulkAction; users: UserRow[] };
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const meta = ACTION_TEXT[pending.action];
  const n = pending.users.length;
  return (
    <GlassDialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <GlassDialogContent>
        <GlassDialogTitle>{meta.title(n)}</GlassDialogTitle>
        <GlassDialogDescription>{meta.desc}</GlassDialogDescription>
        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto text-sm text-neutral-700">
          {pending.users.slice(0, 6).map((u) => (
            <div key={u.id} className="truncate">
              {u.email}
            </div>
          ))}
          {n > 6 && <div className="text-neutral-500">… 还有 {n - 6} 个</div>}
        </div>
        {error && <div className="text-sm text-red-600">{error}</div>}
        <div className="-mx-2 mt-1 flex flex-col gap-2">
          <GlassSlideToConfirm
            pendingLabel="处理中"
            successLabel={`已${meta.verb}`}
            onConfirm={() => onConfirm()}
            onConfirmError={() => undefined}
            fillClassName={meta.danger ? "bg-red-500/85 text-white" : "bg-neutral-900/85 text-white"}
            className="w-full"
          >
            滑动确认{meta.verb}
          </GlassSlideToConfirm>
          <GlassDialogClose className="h-10!">取消</GlassDialogClose>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* 创建账号弹窗：建用户 + 可选建一个初始角色 */
function CreateDialog({
  token,
  onClose,
  onSaved,
}: {
  token: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const emailOk = EMAIL_RE.test(email.trim());
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      if (!emailOk) throw new Error("邮箱格式不正确");
      const clean = email.trim();
      await api(token, "/admin/users", { method: "POST", body: JSON.stringify({ email: clean, password }) });
      if (name.trim()) {
        await api(token, "/admin/profiles", { method: "POST", body: JSON.stringify({ email: clean, name: name.trim() }) });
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
        <GlassDialogTitle>创建账号</GlassDialogTitle>
        <GlassDialogDescription>密码至少 8 位；角色名可留空，之后在列表里再建。</GlassDialogDescription>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          <label className="flex flex-col gap-1 text-sm text-neutral-700">
            邮箱
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className={`rounded-xl border bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20 ${
                email.trim() && !emailOk ? "border-red-400" : "border-black/10"
              }`}
            />
            {email.trim() !== "" && !emailOk && (
              <span className="text-xs text-red-600">邮箱格式不正确（示例：name@example.com）</span>
            )}
          </label>
          <label className="flex flex-col gap-1 text-sm text-neutral-700">
            初始密码
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位"
              className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-neutral-700">
            初始角色名（可选，MC 规则：字母/数字/下划线，≤16 字）
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border border-black/10 bg-white/60 px-3 py-2 text-sm outline-none focus:border-black/20"
            />
          </label>
          {error && <div className="text-sm text-red-600">{error}</div>}
        </div>
        <GlassDialogFooter>
          <GlassDialogClose>取消</GlassDialogClose>
          <Btn disabled={busy || !emailOk || password.length < 8} onClick={() => void save()} className="grow !h-12 !px-5 text-[15px]">
            {busy ? "创建中…" : "创建"}
          </Btn>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

/* 行右键菜单 */
function RowMenu({
  menu,
  onClose,
  onEdit,
  onAction,
}: {
  menu: { user: UserRow; x: number; y: number };
  onClose: () => void;
  onEdit: (user: UserRow) => void;
  onAction: (action: BulkAction, user: UserRow) => void;
}) {
  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const left = Math.min(menu.x, window.innerWidth - 200);
  const top = Math.min(menu.y, window.innerHeight - 210);
  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-700 hover:bg-black/5";
  return (
    <div
      className="fixed z-50"
      style={{ left, top }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <GlassCard className="flex w-44 flex-col gap-0.5 rounded-2xl p-1.5">
        <button className={item} onClick={() => onEdit(menu.user)}>
          编辑
        </button>
        <button className={item} onClick={() => onAction("active", menu.user)}>
          解封
        </button>
        <button className={item} onClick={() => onAction("banned", menu.user)}>
          封禁
        </button>
        <button className={`${item} text-red-600`} onClick={() => onAction("delete", menu.user)}>
          删除
        </button>
      </GlassCard>
    </div>
  );
}

function UsersView({ token }: { token: string }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState<UsersPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<{ action: BulkAction; users: UserRow[] } | null>(null);
  const [menu, setMenu] = useState<{ user: UserRow; x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  // 内联「添加账号」按钮是否在视口内：滚出后显示右下角纯加号替补
  const addBtnRef = useRef<HTMLSpanElement | null>(null);
  const [addVisible, setAddVisible] = useState(true);

  useEffect(() => {
    const el = addBtnRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setAddVisible(entry.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // 翻页或换关键词时清空勾选，避免对不可见行操作
  useEffect(() => {
    setSelected(new Set());
  }, [q, offset]);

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

  const requestBulk = (action: BulkAction) => {
    const users = rows.filter((r) => selected.has(r.id));
    if (users.length === 0) {
      setNotice("");
      setError("请先勾选账号，或右键单行操作");
      return;
    }
    setError("");
    setPending({ action, users });
  };

  const requestRow = (action: BulkAction, user: UserRow) => {
    setMenu(null);
    setError("");
    setPending({ action, users: [user] });
  };

  return (
    <section className="flex flex-col gap-4 pb-24">
      <GlassCard className="flex flex-wrap items-center gap-2 rounded-2xl p-3 @md:gap-3 @md:p-4">
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
          placeholder="搜索邮箱或角色名…"
          className="min-w-0 flex-1 basis-40 rounded-xl border border-black/10 bg-white/60 px-4 py-2.5 text-sm outline-none backdrop-blur-md placeholder:text-neutral-400 focus:border-black/20"
        />
        <span ref={addBtnRef} className="shrink-0">
          <Btn onClick={() => setCreating(true)}>+ 添加账号</Btn>
        </span>
      </GlassCard>

      {error && <GlassCard className="rounded-2xl border border-red-200/60 p-4 text-sm text-red-700">{error}</GlassCard>}
      {!error && notice && <GlassCard className="rounded-2xl border border-emerald-200/60 p-4 text-sm text-emerald-700">{notice}</GlassCard>}

      <GlassCard className="rounded-2xl p-0">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[24rem] text-sm @md:min-w-[34rem]">
          <thead>
            <tr className="border-b border-black/10 text-left text-xs text-neutral-500">
              <th className="p-3 w-10">
                <input type="checkbox" checked={allChecked} onChange={toggleAll} className="size-4 accent-blue-600" />
              </th>
              <th className="p-3">邮箱</th>
              <th className="p-3">角色</th>
              <th className="p-3">状态</th>
              <th className="hidden p-3 @md:table-cell">注册时间</th>
              <th className="p-3 w-16">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr
                key={u.id}
                className="border-b border-black/5 last:border-0 hover:bg-white/40"
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ user: u, x: e.clientX, y: e.clientY });
                }}
              >
                <td className="p-3">
                  <input
                    type="checkbox"
                    checked={selected.has(u.id)}
                    onChange={() => toggle(u.id)}
                    className="size-4 accent-blue-600"
                  />
                </td>
                <td className="max-w-[16rem] truncate p-3 font-medium text-neutral-800" title={u.email}>{u.email}</td>
                <td className="max-w-[10rem] truncate p-3 text-neutral-600" title={u.profile_names ?? ""}>{u.profile_names || "—"}</td>
                <td className="p-3">
                  <span
                    className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      u.status === "banned" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {u.status === "banned" ? "封禁" : "正常"}
                  </span>
                </td>
                <td className="hidden whitespace-nowrap p-3 text-xs text-neutral-500 @md:table-cell">
                  {new Date(u.created_at).toLocaleString("zh-CN")}
                </td>
                <td className="p-3">
                  <Btn
                    onClick={() => setEditing(u)}
                    title="编辑（或右键该行更多操作）"
                    aria-label="编辑"
                    className="!size-8 !px-0"
                  >
                    <HugeiconsIcon icon={Settings01Icon} size={16} strokeWidth={1.8} />
                  </Btn>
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
        </div>
      </GlassCard>

      <div className="flex w-full items-center gap-2 text-sm text-neutral-600">
        <span className="mr-auto whitespace-nowrap text-xs sm:text-sm">
          共 {page?.total ?? 0} 条 · 第 {Math.floor(offset / PAGE_SIZE) + 1} 页
        </span>
        <Btn onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} disabled={offset === 0}>
          上一页
        </Btn>
        <Btn
          onClick={() => offset + PAGE_SIZE < (page?.total ?? 0) && setOffset(offset + PAGE_SIZE)}
          disabled={offset + PAGE_SIZE >= (page?.total ?? 0)}
        >
          下一页
        </Btn>
      </div>

      {/* 常驻悬浮操作栏：右侧竖排（刷新 + 加号），管理按钮选中时横着从左侧延伸出现 */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-end px-3 pb-3 sm:px-6 sm:pb-6">
        <div className="pointer-events-auto flex max-w-[calc(100vw-1.5rem)] items-end gap-1.5">
          {selected.size > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto rounded-full border border-black/10 bg-white/55 p-1.5 shadow-[0_10px_36px_rgba(0,0,0,0.14)] backdrop-blur-xl">
              <span className="dock-enter shrink-0" style={{ animationDelay: "0ms" }}>
                <Btn
                  onClick={() => requestBulk("banned")}
                  title={`封禁选中的 ${selected.size} 个账号`}
                  className="!h-9 !px-3 text-xs sm:!px-4 sm:text-sm"
                >
                  封<span className="hidden sm:inline">禁</span>（{selected.size}）
                </Btn>
              </span>
              <span className="dock-enter shrink-0" style={{ animationDelay: "45ms" }}>
                <Btn
                  onClick={() => requestBulk("active")}
                  title={`解封选中的 ${selected.size} 个账号`}
                  className="!h-9 !px-3 text-xs sm:!px-4 sm:text-sm"
                >
                  解<span className="hidden sm:inline">封</span>（{selected.size}）
                </Btn>
              </span>
              <span className="dock-enter shrink-0" style={{ animationDelay: "90ms" }}>
                <Btn
                  onClick={() => requestBulk("delete")}
                  title={`删除选中的 ${selected.size} 个账号`}
                  className="!h-9 !px-3 text-xs !bg-red-500/85 !text-white hover:!bg-red-500 sm:!px-4 sm:text-sm"
                >
                  删<span className="hidden sm:inline">除</span>（{selected.size}）
                </Btn>
              </span>
            </div>
          )}
          <div className="flex flex-col gap-1.5 rounded-full border border-black/10 bg-white/55 p-1.5 shadow-[0_10px_36px_rgba(0,0,0,0.14)] backdrop-blur-xl">
            <span className="shrink-0">
              <RefreshIconButton onClick={() => void fetchData(q, offset)} title="刷新列表" />
            </span>
            {!addVisible && (
              <span className="dock-enter shrink-0" style={{ animationDelay: "0ms" }}>
                <Btn
                  onClick={() => setCreating(true)}
                  title="添加账号"
                  aria-label="添加账号"
                  className="!size-11 !rounded-full !px-0"
                >
                  <HugeiconsIcon icon={PlusSignIcon} size={20} strokeWidth={2} />
                </Btn>
              </span>
            )}
          </div>
        </div>
      </div>

      {editing && (
        <EditDialog
          token={token}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice("已保存修改");
            void fetchData(q, offset);
          }}
        />
      )}

      {creating && (
        <CreateDialog
          token={token}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            setNotice("账号已创建");
            void fetchData(q, offset);
          }}
        />
      )}

      {pending && (
        <ConfirmDialog
          pending={pending}
          busy={busy}
          error={error}
          onCancel={() => setPending(null)}
          onConfirm={async () => {
            if (!pending) return;
            const ids = pending.users.map((u) => u.id);
            setError("");
            try {
              await api(token, pending.action === "delete" ? "/admin/users/delete" : "/admin/users/status", {
                method: "POST",
                body: JSON.stringify(pending.action === "delete" ? { ids } : { ids, status: pending.action }),
              });
              setNotice(`已${ACTION_TEXT[pending.action].verb} ${ids.length} 个账号`);
              setPending(null);
              setSelected(new Set());
              await fetchData(q, offset);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
              throw e; // 让滑动条弹回
            }
          }}
        />
      )}

      {menu && (
        <RowMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onEdit={(user) => {
            setMenu(null);
            setEditing(user);
          }}
          onAction={requestRow}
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
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("密码错误")) {
          // 存下来的令牌失效了：退回登录页并提示，不进入异常界面
          localStorage.removeItem(TOKEN_KEY);
          setStats(null);
          setToken("");
          setDraft("");
          setLoginMsg(msg);
        } else {
          setError(msg);
        }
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

  const [loginMsg, setLoginMsg] = useState("");

  const unlock = () => {
    const t = draft.trim();
    if (!t) return;
    // 先验证再进入：错的令牌停在登录页显示「密码错误」
    setLoading(true);
    setLoginMsg("");
    void api<Stats>(t, "/admin/stats")
      .then(() => {
        setToken(t);
        localStorage.setItem(TOKEN_KEY, t);
      })
      .catch((e) => setLoginMsg(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  };

  if (!token) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4 sm:p-6">
        <GlassCard className="w-full max-w-md rounded-3xl p-6 sm:p-8">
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
          {loginMsg && <div className="mb-3 text-sm font-medium text-red-600">{loginMsg}</div>}
          <Btn onClick={unlock} disabled={loading} className="w-full">
            {loading ? "验证中…" : "进入"}
          </Btn>
        </GlassCard>
      </main>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 p-3 sm:p-5 lg:flex-row lg:gap-6 lg:p-6">
      {/* 左侧栏：窄屏变成顶部横向导航 */}
      <aside className="flex shrink-0 flex-col gap-3 lg:w-52 lg:gap-4">
        <GlassCard className="rounded-2xl p-3 lg:p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-neutral-900 lg:text-lg">Qxwk Passport</h1>
              <p className="truncate text-[11px] text-neutral-500 lg:text-xs">Yggdrasil 管理面板</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Btn
                onClick={() => {
                  localStorage.removeItem(TOKEN_KEY);
                  setStats(null);
                  setToken("");
                  setDraft("");
                }}
                className="lg:hidden"
              >
                退出
              </Btn>
            </div>
          </div>
        </GlassCard>

        <nav className="flex gap-1 overflow-x-auto rounded-2xl border border-black/10 bg-white/40 p-2 backdrop-blur-md lg:flex-col lg:overflow-visible">
          {(
            [
              ["overview", "总览"],
              ["users", "用户管理"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className={`flex-1 shrink-0 rounded-xl px-4 py-2.5 text-center text-sm font-medium whitespace-nowrap transition lg:text-left ${
                view === key ? "bg-neutral-900 text-white" : "text-neutral-600 hover:bg-black/5 hover:text-neutral-900"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <Btn
          onClick={() => {
            localStorage.removeItem(TOKEN_KEY);
            setStats(null);
            setToken("");
            setDraft("");
          }}
          className="hidden w-full lg:inline-flex"
        >
          退出
        </Btn>
      </aside>

      {/* 右侧内容：作为查询容器，宽度变化（缩放/分屏/窗口）都按自身实际宽度重排 */}
      <main className="@container flex min-w-0 flex-1 flex-col gap-4 md:gap-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold tracking-tight text-neutral-900 @md:text-xl">
            {view === "overview" ? "服务总览" : "用户管理"}
          </h2>
          {loading && <span className="text-xs text-neutral-500 @md:text-sm">加载中…</span>}
        </header>

        {error && <GlassCard className="rounded-2xl border border-red-200/60 p-4 text-sm text-red-700">{error}</GlassCard>}

      {view === "overview" && (
        <>
          <section className="grid grid-cols-2 gap-3 @md:grid-cols-4 @md:gap-4">
            <StatCard label="总账号数" value={stats?.users ?? 0} />
            <StatCard label="正常账户" value={stats?.usersActive ?? 0} tone="text-emerald-700" />
            <StatCard label="封禁数" value={stats?.usersBanned ?? 0} tone="text-red-600" />
            <StatCard label="今日注册" value={stats?.todayRegistered ?? 0} hint="Asia/Shanghai 当天" />
          </section>

          {stats && (
            <GlassCard className="rounded-2xl p-4 @md:p-5">
              <div className="mb-3 text-sm font-medium text-neutral-600">服务状态</div>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-neutral-700 @md:gap-x-8">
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
    </div>
  );
}
