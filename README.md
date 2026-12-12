# Passport Yggdrasil

**把 Qxwk 通行证变成 Minecraft 第三方登录服务**——实现 [authlib-injector Yggdrasil 服务端规范](https://github.com/yushijinhun/authlib-injector/wiki/Yggdrasil-%E6%9C%8D%E5%8A%A1%E7%AB%AF%E6%8A%80%E6%9C%AF%E8%A7%84%E8%8C%83)，
让 MC 启动器与服务端把身份验证指向通行证账号体系。

- 技术栈：Cloudflare Worker + D1，**零 npm 依赖**（与 [Qxwk-CityFootprint/backend](https://github.com/Qxwk-Studio/Qxwk-CityFootprint) 同栈）
- 许可：GPL-3.0-or-later

## 已实现端点

| 方法 | 路径 | 说明 | 调用方 |
| --- | --- | --- | --- |
| GET | `/` | 根元数据（`signaturePublickey`、`skinDomains`） | 启动器 / 两端 |
| POST | `/authserver/authenticate` | 登录换 accessToken | 启动器 |
| POST | `/authserver/refresh` | 续期 / 切换选中角色 | 启动器 |
| POST | `/authserver/validate` | 校验令牌（204/403） | 启动器 |
| POST | `/authserver/invalidate` | 吊销令牌（恒 204） | 启动器 |
| POST | `/sessionserver/session/minecraft/join` | 客户端进服登记 | MC 客户端 |
| GET | `/sessionserver/session/minecraft/hasJoined` | **服务端进服验证** | MC 服务端 |
| GET | `/sessionserver/session/minecraft/profile/:uuid` | 查角色（含签名材质） | 启动器 / 服务端 |
| POST | `/api/profiles/minecraft` | 按名字批量查 UUID（≤10） | 启动器 |
| POST | `/admin/users`、`/admin/profiles`、`/admin/textures` | 建用户 / 角色 / 设材质（`X-Admin-Token`） | 管理脚本 |
| GET | `/admin/stats` | 面板统计（账号/封禁/今日注册/令牌/24h 审计） | 管理面板 |
| GET | `/admin/users?q=&limit=&offset=` | 用户列表 + 搜索（邮箱/角色名） | 管理面板 |
| POST | `/admin/users/status` | 批量封禁/解封（封禁即吊销令牌） | 管理面板 |
| POST | `/admin/users/delete` | 批量删除用户（连带角色与令牌） | 管理面板 |
| POST | `/admin/users/update` | 改邮箱 / 重置密码（改密即吊销令牌） | 管理面板 |
| POST | `/admin/profiles/update` | 改角色名 / 模型（UUID 不变） | 管理面板 |

管理面板：部署后访问 `https://<域名>/panel/`，输入 `ADMIN_TOKEN` 进入（`X-Admin-Token` 走 header，令牌只存本机 localStorage）。

密码 PBKDF2-SHA256（10 万轮）；材质签名 RSASSA-PKCS1-v1_5 + SHA-1（Yggdrasil 标准）。
会话一次性：`join` 后 `hasJoined` 成功即销毁，60 秒窗口。

## 部署

```powershell
# 0. 登录 & 建 D1
npx wrangler login
npx wrangler d1 create passport-yggdrasil   # 把输出的 database_id 填进 wrangler.toml
npm run db:init                              # 建表（远程）

# 1. 生成材质签名密钥对
node scripts/gen-keys.mjs
npx wrangler secret put PRIVATE_KEY_PEM < keys/private.pem
npx wrangler secret put PUBLIC_KEY_PEM  < keys/public.pem
npx wrangler secret put ADMIN_TOKEN          # 换掉 wrangler.toml 里的占位值

# 2. 部署 + 冒烟测试
npx wrangler deploy
powershell -File ./test/smoke.ps1 -BaseUrl https://passport-yggdrasil.<你的子域>.workers.dev -AdminToken <你设置的值>
```

本地开发：`npm run db:init:local` → `npm run dev`（.dev.vars 放 ADMIN_TOKEN 与两个 KEY 的临时值）→ `npm run test:smoke`。

## 接入 MC

**服务端**（无需插件，Java Agent 即可；`online-mode=true` 必须开启）：

```
-javaagent:authlib-injector.jar=https://<部署域名>
```

**启动器**（HMCL / PCL2 / Fjord 等）：添加 authlib-injector 认证服务器，填部署域名即可。

⚠️ `online-mode` 控制的是"是否在线验证"而非"是否正版"；设 false 时任何名字都能进服，外置登录失效。
⚠️ 两端必须指向同一个认证服务；只用单一验证服务器（官方建议）。

## 与通行证（Qxwk-Account）的关系

当前为**独立账号体系**（`/admin` 手工建号），用于先跑通 Yggdrasil 闭环。
并入路线（协作者权限批准后执行）：

1. **并库**：迁入 `Qxwk-Account` 仓库 `yggdrasil/` 子目录，独立 Worker 部署，认证服务不随主站发版；
2. **复用用户表**：绑定通行证同一 D1，`users` 共用，`profiles` 增列（或独立表 + `user_id` 外键），`authenticate` 直接校验通行证主库口令；
3. **材质存储**：皮肤/披风 URL 接 R2（CityFootprint 已有照片上传能力可复用）；
4. **通行证 App 联动**：登录确认改走通行证 App 授权（对应 Yggdrasil Connect 草案的 OIDC 方向）。

## 目录

```
src/index.js        路由入口 + CORS + 根元数据
src/yggdrasil/      authserver / sessionserver / profile
src/lib/            crypto(PBKDF2) / sign(RSA-SHA1) / textures / helpers
src/admin.js        第一版账号管理 + 面板 API（统计/列表/封禁/删除/改资料）
dashboard/          管理面板（React 19 + liquid-glass；构建产物 dist/panel 由 Worker assets 托管）
schema.sql          D1 建表
scripts/gen-keys.mjs  签名密钥对生成
test/smoke.ps1      端到端冒烟测试
```

📧 联系：RespectiveScriptures · 关联申请：[Qxwk-CityFootprint#14](https://github.com/Qxwk-Studio/Qxwk-CityFootprint/issues/14)
