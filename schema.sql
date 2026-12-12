-- Passport Yggdrasil — D1 schema
-- 部署: wrangler d1 execute passport-yggdrasil --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,              -- uuid, no hyphens
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,                 -- pbkdf2$iter$salt_hex$hash_hex
  status        TEXT NOT NULL DEFAULT 'active', -- active | banned（封禁：authenticate 拒绝 + 令牌吊销）
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id         TEXT PRIMARY KEY,                 -- uuid, no hyphens
  user_id    TEXT NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- Minecraft 规则: ^[A-Za-z0-9_]{1,16}$
  model      TEXT NOT NULL DEFAULT 'default',  -- default | slim
  skin_url   TEXT,
  cape_url   TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  access_token TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  profile_id   TEXT REFERENCES profiles(id),   -- 当前选中角色
  client_token TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,               -- 默认 30 天
  revoked      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  server_id  TEXT PRIMARY KEY,                 -- join 时客户端与服务端约定的 32 hex
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  created_at INTEGER NOT NULL                  -- hasJoined 成功后删除该行（一次性）
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,               -- 如 "auth:1.2.3.4"
  count        INTEGER NOT NULL,
  window_start INTEGER NOT NULL                -- epoch ms，窗口起点
);

CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     INTEGER NOT NULL,                     -- epoch ms
  event  TEXT NOT NULL,                        -- auth_ok/auth_fail/join_ok/register_ok/admin_*/rate_limited...
  ip     TEXT,                                 -- cf-connecting-ip
  actor  TEXT,                                 -- email / profile uuid / "admin"
  result TEXT NOT NULL DEFAULT 'ok',           -- ok | deny | error
  detail TEXT                                  -- JSON（脱敏：绝不含密码/token 原文）
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);
CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event);
