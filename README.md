# subdomain-nic — Cloudflare Workers + D1 二级域名分发平台

一套跑在 **Cloudflare Workers + D1** 上的子域名分发系统：前台用户走自建 OIDC（`https://auth.9vg.net`）登录，后台管理员用环境变量密码登录；包含积分、邀请码、签到、普通 DNS 记录管理、NS 委派、续费、到期宽限期自动回收（Cron）。

> 当前代码在云电脑（Linux vm）本地生成并通过类型检查、本地 D1 迁移与本地启动冒烟测试；**尚未部署到任何 Cloudflare 账号**。部署需要你本人登录 CF 账号执行（见下文）。

---

## 1. 架构与选型

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 运行时 | Cloudflare Workers（TypeScript + Hono） | 无服务器，全球边缘节点 |
| 数据库 | Cloudflare D1（SQLite） | 用户档案、积分流水、域名、记录、邀请、签到等 |
| 前台身份 | OIDC Authorization Code + PKCE | 只接 `auth.9vg.net`；access_token 为不透明令牌，无 id_token、无 JWKS，不做本地 JWT 验签；身份以 `/userinfo` 的 `sub` 为准 |
| 本站会话 | 不透明 session token，D1 仅存 SHA-256 哈希 | Cookie + HttpOnly + SameSite=Lax |
| 后台身份 | 单管理员，密码存 Secret（`ADMIN_PASSWORD`），签名 Cookie，12 小时有效 | 不建管理员账号表 |
| 定时任务 | Cron Trigger `0 2 * * *` | 扫描到期域名：active → grace → released，清理过期会话 |
| 运行时 DNS | Cloudflare DNS REST API | 用限定 `Zone: DNS: Edit` 的 API Token，仅操作主域 |

### 关于 OIDC 的既定结论（已按此实现）

- Discovery：issuer `https://auth.9vg.net`，authorize `/authorize`，token `/token`，userinfo `/userinfo`。
- 仅 `authorization_code` grant；响应**不带 id_token**；access_token **不透明、非 JWT**；**无 JWKS**，因此跳过签名校验。
- 流程：`/auth/login`（生成 PKCE S256 + state Cookie）→ 跳转授权端点 → `/auth/callback` 用 code 换 token → Bearer 调 `/userinfo` → 按 `provider='oidc-9vg'` + `sub` 查/建档 → 签发本站 session。
- `email` 可空，**不作为唯一键**；唯一键是 `sub`。

### 关于 PSL（Public Suffix List）

- **DNS 解析**与 PSL 无关：只要主域已接入 Cloudflare、平台通过 DNS API 写入了对应记录（A/AAAA/CNAME/TXT/…）或 NS 委派记录，子域名即可解析。
- **PSL 收录**是另一回事：它决定浏览器把 `xxx.aaa.com` 当作“公共后缀”后 Cookie/证书等行为。若希望用户在 `bbb.aaa.com` 下再开站点时浏览器正确隔离 Cookie，需要向 publicsuffix.org 提交主域（或相关层级）；本仓库不自动完成 PSL 提交。

---

## 2. 功能清单

前台（登录用户）

- OIDC 登录 / 登出，首次登录自动建档，绑定邀请码并发放新用户奖励。
- 积分余额查询、积分流水、每日签到（连续 streak）、我的邀请码、绑定他人邀请码。
- 申请子域名，两种模式：
  - `record`：在本平台管理 A / AAAA / CNAME / TXT / MX / SRV / CAA 记录（A/AAAA/CNAME 可开启代理）。
  - `delegated`：NS 委派，填写 1–7 个 nameserver，平台在主域写入对应 NS 记录。
- 域名续费（按天扣积分）、删除/释放域名、查看到期时间与宽限期。

后台（管理员密码登录）

- 用户列表（积分、域名数、状态）、手动调整积分、封禁/解封用户。
- 全部域名列表、强制释放域名。
- 系统设置/公告读写、操作审计日志。

系统

- 积分条件扣减（防负余额），所有余额变动写流水。
- Cron 每日扫描：到期进入宽限期（`GRACE_DAYS`），宽限期结束释放域名并清理 CF 上的记录/NS。
- 保留前缀黑名单（www、mail、ns、api、admin、auth 等，见 `src/lib/validators.ts`）。

---

## 3. 目录结构

```
subdomain-nic/
├── wrangler.toml              # Worker 配置、D1 绑定、Cron、非敏感 vars
├── package.json / tsconfig.json
├── .dev.vars.example          # 本地 Secret 样例（复制为 .dev.vars）
├── migrations/
│   └── 0001_init.sql          # D1 初始表结构
├── public/index.html          # 前端占位页参考
└── src/
    ├── index.ts               # Hono 入口、路由挂载、Cron scheduled、后台壳页面
    ├── lib/
    │   ├── env.ts            # Env 类型与数值工具
    │   ├── types.ts          # LocalUser（避免循环导入）
    │   ├── crypto.ts         # 随机数、SHA-256、HMAC 签名/校验、常量时间比较
    │   ├── session.ts        # 前台 session 读写、Cookie
    │   ├── admin-session.ts   # 后台密码校验、管理员 Cookie
    │   ├── identity.ts       # 按 sub 查/建档用户、邀请绑定、新用户积分
    │   ├── points.ts          # 余额、加分、条件扣分
    │   ├── invite.ts          # 邀请码生成、绑定、奖励发放
    │   ├── middleware.ts      # requireUser / requireAdmin / currentUser
    │   ├── cf-api.ts         # Cloudflare DNS API 增改删封装
    │   ├── validators.ts      # 前缀、记录类型、IP/主机名校验、保留前缀
    │   ├── domains.ts         # 域名建档、记录/NS 同步、释放、续费延期
    │   ├── scheduler.ts       # Cron 扫描回收逻辑
    │   └── oidc/             # PKCE、state Cookie、token 交换、UserInfo 映射
    └── routes/
        ├── auth.ts            # /auth/login /callback /logout
        ├── admin-auth.ts     # /admin/login、/api/admin/login、logout
        ├── points.ts         # 积分、签到、邀请
        ├── domains.ts        # 域名与 DNS 记录 CRUD、续费
        └── admin.ts          # 后台管理 API
```

---

## 4. 前置条件（部署前确认）

1. **Cloudflare 账号**，且主域（占位 `aaa.com`，替换为你的真实主域）已以 **Full Setup** 接入该账号，能在 CF 控制台看到该 Zone。
2. **OIDC Client**：在 `auth.9vg.net` 后台已注册 OAuth Client，拿到 Client ID / Secret，并把回调地址登记为 `https://<你的Worker域名或自定义域名>/auth/callback`。
3. **Cloudflare DNS API Token**：限定到主域 Zone，权限 `Zone → DNS → Edit`；同时准备该 Zone 的 Zone ID。**不要使用 Global API Key，也不要把账号密码交给任何人。**
4. Node.js 18+（开发机本地已用 Node 22、npm 10、wrangler 4.171）。

### 仍需你拍板/提供的配置项

- 真实主域（`wrangler.toml` 的 `BASE_DOMAIN`，当前占位 `aaa.com`）。
- OIDC Client ID / Secret、线上回调 URI。
- `/userinfo` 实际返回 JSON 样例（字段名、`sub` 形态）；当前映射兼容 `sub/user_id/id`、`name/nickname/preferred_username/username`、`picture/avatar/avatar_url`、`email`。

---

## 5. 本地开发

```bash
npm install

# 复制 Secret 样例并填写本地值
cp .dev.vars.example .dev.vars

# 初始化本地 D1 并跑迁移
npm run db:migrate:local

# 启动本地 Worker（默认 http://localhost:8787）
npm run dev
```

冒烟检查：

- `GET http://localhost:8787/api/health` 返回 `{ "ok": true, ... }`。
- `GET /admin` 未登录会 302 到 `/admin/login`。
- 本地不会自动触发 Cron；可访问 `http://localhost:8787/cdn-cgi/local/scheduled` 手动触发一次回收扫描。

类型检查：

```bash
npx tsc --noEmit
```

---

## 6. 线上部署（GitHub Actions 一键部署，推荐）

工作流文件：`.github/workflows/deploy.yml`。推送到 `main` 后自动部署；也可在仓库 **Actions** 页面手动 `Run workflow`。

### 6.1 前置准备（两步无法用 Token 自动化）

1. **主域接入 Cloudflare**：在 CF 控制台添加主域 Zone，并把注册商 NS 改成 CF 提供的 NS；拿到 **Zone ID**。
2. **注册 OIDC Client**：在 `auth.9vg.net` 创建应用，拿到 Client ID / Secret，回调地址填 `https://<worker域名或自定义域名>/auth/callback`（Worker 首次部署后才有域名，可先填占位再回去补）。

### 6.2 创建 D1（一次性）

在本机或 CF 控制台创建数据库：

```bash
npm run db:create        # wrangler d1 create subdomain-nic-db
```

记下输出的 `database_id`。它不需要写进 `wrangler.toml`——工作流会从仓库 Secret `CF_D1_DATABASE_ID` 读取并在部署时回填。

### 6.3 在 GitHub 仓库配置 Secrets

仓库 **Settings → Secrets and variables → Actions → New repository secret**：

| Secret 名称 | 说明 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | CF **Account** 级 Token：`Workers Scripts: Edit` + `D1: Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | CF 账号 ID（控制台右侧或 Workers 概览页可见） |
| `CF_D1_DATABASE_ID` | 6.2 创建得到的 D1 `database_id` |
| `OIDC_CLIENT_ID` | OIDC 客户端 ID |
| `OIDC_CLIENT_SECRET` | OIDC 客户端密钥 |
| `OIDC_REDIRECT_URI` | 线上回调，如 `https://subdomain-nic.<your-subdomain>.workers.dev/auth/callback` |
| `ADMIN_PASSWORD` | 后台管理员密码（长随机串） |
| `COOKIE_SECRET` | Cookie HMAC 密钥，≥32 位随机串 |
| `CF_API_TOKEN` | 限定主域的 **Zone → DNS → Edit** Token（运行时写 DNS 记录用） |
| `CF_ZONE_ID` | 主域 Zone ID |

> 两套 CF Token 建议分开：账号级那套只给 Workers/D1 发布权限；DNS 那套限定单 Zone、只给 DNS Edit。不要使用 Global API Key。

### 6.4 修改非敏感 vars（提交进仓库前改 `wrangler.toml` 的 `[vars]`）

- `BASE_DOMAIN`：真实主域，如 `example.com`（当前占位 `aaa.com`）。
- `SITE_NAME`：站点名称。
- `GRACE_DAYS`、`NEW_USER_POINTS`、`INVITE_REWARD_POINTS`、`CHECKIN_BASE_POINTS`、`REGISTER_COST_POINTS`、`RENEW_COST_PER_DAY`：积分与续费规则。
- OIDC 端点已在 `[vars]` 中默认指向 `auth.9vg.net`；仅当 Provider 地址变更时才需要覆盖。

### 6.5 触发部署

推送 `main` 或在 Actions 页面手动运行 **Deploy to Cloudflare Workers**。工作流依次执行：装依赖 → 回填 D1 ID → 跑线上迁移 → 推送 Secret → `wrangler deploy`。

部署完成后访问：

- 前台首页 `/`
- 登录 `/auth/login`
- 后台 `/admin`（登录页 `/admin/login`）

### 6.6 本地脚本方式（备选，不走 Actions）

```bash
bash scripts/deploy-local.sh
```

脚本引导你 `wrangler login`、创建/迁移 D1、逐个 `wrangler secret put`，最后部署。

### 6.7 Cron

`wrangler.toml` 已配置 `[triggers] crons = [ "0 2 * * *" ]`，部署后每日 02:00（UTC）自动执行域名回收扫描。

---

## 7. 环境变量 / Secret 一览

| 名称 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `DB` | 绑定 | 是 | D1 数据库绑定，名称固定 `DB` |
| `CLOUDFLARE_API_TOKEN` | Actions Secret | 是 | 账号级发布 Token：Workers Scripts Edit + D1 Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Actions Secret | 是 | Cloudflare 账号 ID |
| `CF_D1_DATABASE_ID` | Actions Secret | 是 | D1 数据库 ID（创建 D1 后填入） |
| `OIDC_CLIENT_ID` | Secret | 是 | OIDC 客户端 ID |
| `OIDC_CLIENT_SECRET` | Secret | 是 | OIDC 客户端密钥 |
| `OIDC_REDIRECT_URI` | Secret | 是 | 回调地址，`/auth/callback` |
| `ADMIN_PASSWORD` | Secret | 是 | 后台管理员密码 |
| `COOKIE_SECRET` | Secret | 是 | 会话/管理员 Cookie HMAC 签名密钥 |
| `CF_API_TOKEN` | Secret | 是 | 限定主域的 DNS Edit Token（运行时写解析） |
| `CF_ZONE_ID` | Secret | 是 | 主域 Zone ID |
| `OIDC_ISSUER` | var | 否 | 默认 `https://auth.9vg.net` |
| `OIDC_AUTHORIZE_ENDPOINT` | var | 否 | 默认 `/authorize` |
| `OIDC_TOKEN_ENDPOINT` | var | 否 | 默认 `/token` |
| `OIDC_USERINFO_ENDPOINT` | var | 否 | 默认 `/userinfo` |
| `BASE_DOMAIN` | var | 是 | 平台主域，如 `example.com` |
| `PROVIDER_NAME` | var | 否 | 身份提供方标识，默认 `oidc-9vg` |
| `SITE_NAME` | var | 否 | 站点显示名 |
| `GRACE_DAYS` | var | 否 | 到期宽限天数，默认 `7` |
| `NEW_USER_POINTS` | var | 否 | 新用户注册奖励积分 |
| `INVITE_REWARD_POINTS` | var | 否 | 邀请成功奖励积分 |
| `CHECKIN_BASE_POINTS` | var | 否 | 每日签到基础积分 |
| `REGISTER_COST_POINTS` | var | 否 | 注册子域名扣除积分 |
| `RENEW_COST_PER_DAY` | var | 否 | 续费每天扣除积分 |

---

## 8. HTTP API 摘要

前台（需前台 session Cookie）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/auth/login` | 发起 OIDC 登录（PKCE + state） |
| GET | `/auth/callback` | OIDC 回调 |
| POST | `/auth/logout` | 登出并清除会话 |
| GET | `/api/points/me` | 余额、邀请码、流水概要 |
| POST | `/api/points/checkin` | 每日签到 |
| GET | `/api/points/checkins` | 签到记录 |
| GET | `/api/points/invites` | 我的邀请与邀请记录 |
| POST | `/api/points/invites/bind` | 绑定邀请码 |
| GET | `/api/domains` | 我的域名（含记录、NS） |
| POST | `/api/domains` | 申请域名（`record` / `delegated`） |
| GET | `/api/domains/:id` | 单个域名详情 |
| DELETE | `/api/domains/:id` | 释放域名 |
| POST | `/api/domains/:id/renew` | 续费 |
| POST | `/api/domains/:id/records` | 新增 DNS 记录 |
| PUT | `/api/domains/:id/records/:recordId` | 修改记录 |
| DELETE | `/api/domains/:id/records/:recordId` | 删除记录 |

后台（需管理员 Cookie）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/login`（页面） / POST `/api/admin/login` | 后台登录 |
| POST | `/api/admin/logout` | 后台登出 |
| GET | `/api/admin/users` | 用户列表 |
| GET | `/api/admin/domains` | 域名列表 |
| POST | `/api/admin/users/:id/points` | 调整积分 |
| POST | `/api/admin/users/:id/status` | 封禁/解封 |
| DELETE | `/api/admin/domains/:id` | 强制释放域名 |
| GET / PUT | `/api/admin/settings` | 系统设置 |
| GET | `/api/admin/audit` | 审计日志 |

---

## 9. 安全与部署注意事项

- 只使用最小权限的 **DNS Edit** API Token；不要在代码、日志或前端暴露 `CF_API_TOKEN`、`OIDC_CLIENT_SECRET`、`ADMIN_PASSWORD`、`COOKIE_SECRET`。
- 前台不存密码，不做本站注册；身份唯一依赖 OIDC `sub`。
- Session 与管理员 Cookie 均为 HttpOnly；线上 Worker 启用 HTTPS（CF 默认提供）。
- D1 外键约束在迁移中声明；删除域名会级联清理其本地记录与 NS 行，并同步删除 CF 侧 DNS 记录。
- 若后续要接入第二个身份提供方，`identities` 表已按 `(provider, subject)` 设计，可直接扩展。

---

## 10. 开发状态与未完成项

- [x] TypeScript + Hono + D1 工程骨架，`tsc --noEmit` 零错误。
- [x] OIDC Authorization Code + PKCE 登录、UserInfo 建档、本站 session。
- [x] 积分、邀请、签到、域名申请、记录管理、NS 委派、续费、宽限期回收（Cron）。
- [x] 后台密码登录与管理 API；本地 D1 迁移与本地启动冒烟通过。
- [x] GitHub Actions 一键部署工作流 + 本地部署脚本（D1 迁移、Secret 推送、deploy 自动化）。
- [ ] 真实前台 UI（当前为占位页/接口层）。
- [ ] 线上 D1 创建、仓库 Secrets 填写、Actions 跑通首次部署（需你的 CF Token 与账号信息）。
- [ ] 对接真实 `/userinfo` 返回字段做最终映射核对。
- [ ] 主域 PSL 提交（如需浏览器层公共后缀隔离）。
