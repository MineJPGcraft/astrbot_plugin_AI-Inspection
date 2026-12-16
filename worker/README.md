# AI-Inspection Standalone（Cloudflare Workers + D1 独立版）

脱离 AstrBot 独立运行的 **QQ 官方机器人群消息 AI 智能审核全栈应用**。  
基于 **Cloudflare Workers + Cloudflare D1 + Workers Static Assets + Hono + React** 构建，无需自备服务器或公网 IP，一条命令即可部署后端审核引擎与现代化 Web 管理控制台。

> 根目录下的原版 AstrBot Python 插件保持独立，可按需分别部署；本目录（`worker/`）为完全解耦的 Cloudflare Workers 全栈版本。

---

## 核心特性

- **公网双向 QQ Webhook**
  - 原生实现 QQ 开放平台 `op=13` Ed25519 回调地址验证与入站请求验签（`@noble/ed25519`）。
  - 严格满足 QQ 开放平台 3 秒内回包要求：收到事件后立即返回 HTTP 200 ACK，通过 `ctx.waitUntil()` 异步执行审核与处置。
  - 自动处理 `GROUP_MESSAGE_CREATE`、`GROUP_AT_MESSAGE_CREATE`、`C2C_MESSAGE_CREATE`、`GROUP_ADD_ROBOT`、`FRIEND_ADD` 事件。
- **全量 D1 持久化（无本地状态依赖）**
  - 审核配置、QQ `access_token` 缓存、Webhook 事件幂等去重、群聊上下文、原子限流桶、累犯统计、违规审计日志、延时撤回队列、以及历史 QQ 群/成员/私聊通讯录全部存储于 Cloudflare D1。
  - 首次访问自动建表（幂等 `CREATE TABLE IF NOT EXISTS`），开箱即用。
- **多层精准审核引擎**
  - **本地极速敏感词层（零 LLM 成本）**：支持普通词与 `re:正则`，独立配置分类名、处置动作与禁言时长；支持纯文本安全词直放（带图片消息不会误放行）。
  - **OpenAI 兼容多模态 LLM 审核层**：使用 Function Calling（`submit_moderation_decision`）结构化判定，支持**失败自动指数退避重试**（默认最多重试 2 次，智能识别超时/网络抖动/429/5xx 与 `Retry-After`，401/403/404 快速失败）、主/备模型自动降级、图片由 Worker 拉取转 Base64 送审（防海外模型直连腾讯图床超时）、纯文本与 JSON 多层容错兜底。
  - **6 类预设违规分类 + 无限自定义分类**：每类独立控制开关、动作（撤回并禁言 / 仅撤回 / 仅禁言 / 仅提醒）、禁言时长（1~43200 分钟）与判定描述。
  - **分时段控制与黑白名单**：支持多时段、跨午夜时段（次日凌晨按起始日星期校验）、时区偏移；黑名单成员穿透时段、白名单与最小长度限制。
  - **QQ 群主/群管理员保护**：关闭群管豁免后仍会检测其消息，但命中后仅记录审计日志并推送告警，绝不对其调用撤回/禁言接口或发送群内公开警告。
  - **累犯升级处罚**：按 D1 违规记录统计时间窗口内累计次数，达到阈值自动升级为更长时间禁言。
- **QQ 历史通讯录 & 按群身份下拉选择器**
  - 自动收录所有发过消息的 QQ 群、群成员和私聊用户，并通过 QQ 官方 `GET /v2/groups/{group_openid}/info` 自动或一键同步真实群名称，同时支持自定义备注名（`alias`）。
  - 按 `(group_openid, member_openid)` 独立记录每个人在不同群的角色（避免 A 群管理员与 B 群普通成员身份混淆）。
  - 控制台所有需要填写 OpenID 的输入框均支持**可搜索下拉选择 + 按群筛选 + 手动输入/批量文本粘贴**。
- **固定 QQ 会话管理员审计通知**
  - 支持配置多个固定 QQ 群（`group_openid`）或 QQ 私聊（`user_openid`）接收违规报告。
  - 通知内容包含**来源群名称与 ID**、发送者、违规分类、置信度、判定原因、执行/撤回/禁言状态及消息摘要。
- **原生 + 外部双模式 Cron 延时撤回**
  - 群内违规提醒发送后写入 D1 `pending_recalls`。
  - 默认已内置 Cloudflare 原生 Cron Trigger（`[triggers] crons = ["* * * * *"]`，每分钟自动执行 `scheduled` 处理器），零外部依赖开箱即用；同时保留外部 HTTP 触发端点 `/api/cron/tick` 以便需要更高触发精度（如 15~30 秒）时使用。
- **一体化 Web 管理后台**
  - 浅色 / 深色 / 跟随系统三态主题切换 + 桌面侧边栏 / 移动端顶部栏与底部 5 Tab 响应式适配。
  - 概览看板、8 大分组可视化配置、审计日志筛选、延时撤回队列手动触发、在线试运行与快捷解禁。
  - 通讯录、审计日志、延时撤回队列均支持**按时间范围（1 小时前 / 24 小时前 / 7 天前 / 30 天前 / 自定义时间点 / 全部清空）手动批量清理**，方便运维和私有测试。

---

## 系统架构一览

```text
QQ 开放平台 ──(Ed25519 Webhook POST /webhook/qq)──▶ Cloudflare Worker (Hono)
                                                       ├── 立即 200 ACK (< 3s)
                                                       ├── ctx.waitUntil() 异步审核与处置
                                                       │     ├── 通讯录记录 & 自动拉取群名
                                                       │     ├── 本地敏感词 / OpenAI 兼容多模态 LLM
                                                       │     ├── QQ OpenAPI (撤回/禁言/群提醒/固定会话告警)
                                                       │     └── 写入 Cloudflare D1 (配置/日志/上下文/撤回队列)
Cloudflare 原生 Cron (* * * * *) ───┐
外部 Cron 服务 (/api/cron/tick) ────┴──▶ 消费 pending_recalls + 定期清理过期数据
管理员浏览器 ──(HTTPS + HMAC HttpOnly Cookie)────────▶ Workers Static Assets (React SPA) + /api/*
```

---

## 快速部署指南

### 1. 环境要求
- Node.js `>= 20`（推荐 22+）与 npm
- Cloudflare 账号（已开通 Workers 与 D1；Paid 套餐可获得更高 CPU 时长与无限制 D1 读写配额）
- QQ 开放平台已创建的 QQ 机器人（获取 `AppID` 与 `AppSecret`）

### 2. 安装依赖

```bash
cd worker
npm install
```

### 3. 创建并绑定 D1 数据库

```bash
npx wrangler d1 create ai-inspection-db
```

将命令输出的 `database_id` 填入 `worker/wrangler.toml` 的 `[[d1_databases]]` 中：

```toml
[[d1_databases]]
binding = "DB"
database_name = "ai-inspection-db"
database_id = "<你的 database_id>"
migrations_dir = "migrations"
```

（可选）执行远程迁移（代码内置首次访问自动建表，但仍建议显式执行迁移以保持版本记录一致）：

```bash
npm run db:migrate:remote
```

### 4. 配置环境变量与 Secrets

本项目的 `wrangler.toml` 已开启 **`keep_vars = true`**，以确保通过 Cloudflare Dashboard 配置的云端变量与 Secrets 在每次 `wrangler deploy` 时**不会被覆盖或清空**。

推荐通过 CLI 设置敏感 Secrets（或在 Cloudflare Dashboard → Worker → Settings → Variables and Secrets 中配置）：

```bash
npx wrangler secret put QQ_APP_ID        # 必填：QQ 官方机器人 AppID
npx wrangler secret put QQ_APP_SECRET    # 必填：QQ 官方机器人 AppSecret
npx wrangler secret put ADMIN_PASSWORD   # 必填：Web 管理后台登录密码
npx wrangler secret put CRON_SECRET      # 必填：外部 Cron Trigger 鉴权令牌
npx wrangler secret put SESSION_SECRET   # 可选：自定义 Cookie 签名密钥（留空则基于 ADMIN_PASSWORD 派生）
npx wrangler secret put ADMIN_OPENIDS    # 可选：初始机器人管理员 OpenID（逗号分隔，也可后续在 Web 后台配置）
```

环境变量一览：

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `QQ_APP_ID` | 推荐必填 | QQ 官方机器人 AppID（留空时回退读取 Web 后台 D1 高级配置） |
| `QQ_APP_SECRET` | 推荐必填 | QQ 官方机器人 AppSecret（用于 Webhook Ed25519 验签与换取 `access_token`） |
| `ADMIN_PASSWORD` | 必填 | Web 管理后台登录密码（也支持以 `Authorization: Bearer <ADMIN_PASSWORD>` 调管理 API） |
| `CRON_SECRET` | 可选 | 仅在使用外部 HTTP Cron 调用 `/api/cron/tick` 时需要；若仅使用 Cloudflare 原生 Cron 可不配置 |
| `SESSION_SECRET` | 可选 | 签发后台登录 Cookie 的 HMAC 密钥 |
| `ADMIN_OPENIDS` | 可选 | 逗号分隔的机器人管理员 OpenID，与后台「机器人管理员」列表取并集 |
| `VERIFY_QQ_SIGNATURE` | 可选 | 是否强制校验 QQ Webhook Ed25519 签名，默认 `"true"`（仅调试可设为 `"false"`） |

### 5. 构建并部署

```bash
npm run deploy
```

部署完成后将获得以下入口（强烈建议在 Cloudflare Workers 中绑定自己的自定义域名，避免 `*.workers.dev` 在国内网络连通性问题）：

- **Web 管理控制台**：`https://<你的域名>/`
- **QQ Webhook 回调地址**：`https://<你的域名>/webhook/qq`
- **外部 Cron Trigger 地址**：`POST https://<你的域名>/api/cron/tick`
- **健康检查**：`GET https://<你的域名>/health`

---

## QQ 开放平台配置与初始化

1. 登录 [QQ 开放平台](https://q.qq.com/)，进入机器人管理后台 → **开发设置 → 事件配置（Webhook）**。
2. 将回调地址填写为 `https://<你的域名>/webhook/qq`，点击保存校验（Worker 会自动响应 `op=13` Ed25519 签名验证）。
3. 订阅以下事件：
   - 群聊事件：`GROUP_MESSAGE_CREATE`（群聊全部消息，需相应权限）和/或 `GROUP_AT_MESSAGE_CREATE`（群 `@机器人` 消息）、`GROUP_ADD_ROBOT`
   - 单聊事件：`C2C_MESSAGE_CREATE`、`FRIEND_ADD`
4. **首次配置机器人管理员与群监控**：
   - 在 QQ 私聊或群聊里向机器人发送 `/audit id`（在尚未配置任何管理员前，该指令可直接返回你的 `OpenID`；若误发其他 `/audit` 指令也会提示引导信息）。
   - 登录 Web 管理控制台 → **审核配置 → QQ 通讯录**：你会看到刚刚发过消息的群与个人已被自动收录，点击**「同步 QQ 群名」**即可拉取真实群名（也可以点行内「备注」手动命名）。
   - 前往 **审核配置 → LLM 与提示词** 配置 OpenAI 兼容 API（Base URL / API Key / 模型名）。
   - 前往 **审核配置 → 基础与群范围** 与 **黑白名单与敏感词**，直接通过下拉列表选择监控群与机器人管理员并点击保存即可生效。

---

## 延时自动撤回与 Cron 触发配置

### 方式一：Cloudflare 原生 Cron Trigger（默认已内置，推荐）

本项目已在 `worker/wrangler.toml` 中声明：

```toml
[triggers]
crons = ["* * * * *"]
```

执行 `npm run deploy` 后，Cloudflare 会每分钟自动调用 Worker 导出的 `scheduled` 处理器，无需任何外部定时服务或 `CRON_SECRET`。

> **延时建议**：原生 Cron 最小间隔为 60 秒，而 QQ 官方机器人撤回自身消息的平台时限为 2 分钟（120 秒）。因此使用原生 Cron 时，后台「提醒延时自动撤回（秒）」建议设置为 **15 ~ 55 秒**（例如 `30` 秒），即可确保在 120 秒窗口内稳定撤回。

### 方式二：外部 Cron Trigger（可选保留，适合更高精度）

如果你希望每 **15 ~ 30 秒** 触发一次更高精度的撤回，仍可使用任意外部定时服务（如 cron-job.org、Uptime Kuma、自建服务器 `crontab` 等）并配置 `CRON_SECRET`：

```bash
curl -X POST "https://<你的域名>/api/cron/tick" \
  -H "Authorization: Bearer <你的 CRON_SECRET>"
```

若外部服务仅支持 GET 请求，也可以使用：

```bash
curl "https://<你的域名>/api/cron/tick?token=<你的 CRON_SECRET>"
```

也支持通过自定义请求头 `X-Cron-Secret: <你的 CRON_SECRET>` 鉴权。

> **说明**：
> - 超出 130 秒仍未成功撤回的队列任务会自动标记为 `expired`。
> - 原生 `scheduled` 与外部 `/api/cron/tick` 共用同一套 `executeCronTick()` 逻辑，均内置每 10 分钟节流一次的自动清理（清理过期去重键、限流桶、24 小时前聊天上下文与 7 天前已结束的撤回队列记录）。

---

## Web 管理控制台功能导览

| 页面 | 主要能力 |
| --- | --- |
| **概览看板** | 实时展示总开关、时段状态、监控群范围、主 LLM 模型、环境变量状态、累计统计计数、违规分类分布与最近拦截记录（自动展示群备注名）。 |
| **审核配置** | 8 个分组 Tab：基础与群范围、分时段控制、LLM 与提示词、违规分类（6 预设 + 自定义）、处置与 QQ 通知（支持多固定 QQ 会话）、黑白名单与敏感词、累犯与 QQ 接口、**QQ 通讯录**（支持同步群名、编辑备注、按时间/类型批量清理）。 |
| **审计日志** | 按 QQ 群、群成员、判定来源筛选历史违规记录（支持下拉选择，选中群后优先展示该群成员）；支持按时间点或全量**清理日志**（可选同步清零概览统计）。 |
| **撤回队列** | 查看延时撤回任务状态、一键手动触发一次 Tick、支持按时间点或全量**清理队列**（可选仅清理已结束任务）。 |
| **在线测试** | 左侧输入文本/图片 URL 模拟试运行本地敏感词与 LLM 判定（不执行真实撤回/禁言）；右侧支持下拉选群与成员远程解除禁言（若该成员在当前群为群主/群管会自动预警）。 |

---

## 群聊与私聊 `/audit` 指令

| 指令 | 适用场景 | 说明 |
| --- | --- | --- |
| `/audit id` | 群聊 / 私聊 | 返回当前会话的 `group_openid`、`member_openid`、`member_role` 或私聊 `user_openid`（管理员、群主/群管可用；未配置任何管理员前开放用于初始化） |
| `/audit status` | 群聊 / 私聊 | 查看总开关、当前群监控状态、时段策略、待撤回队列数及累计统计 |
| `/audit enable` | 群聊 | 将当前群加入监控列表（若在忽略列表中则移除）并持久化到 D1 |
| `/audit disable` | 群聊 | 将当前群移出监控列表（全量监控模式下加入忽略列表）并持久化到 D1 |
| `/audit test <文本>` | 群聊 / 私聊 | 试运行本地敏感词层与 LLM 审核层，返回判定详情而不处罚 |
| `/audit unmute <member_openid>` | 群聊 | 立即解除当前群指定成员的禁言 |

---

## 本地开发与测试

```bash
cd worker
cp .dev.vars.example .dev.vars
# 按需修改 .dev.vars 中的测试凭证与密码

npm run db:migrate:local   # 初始化本地 SQLite D1
npm run typecheck          # 前后端 TypeScript 类型检查
npm test                   # 运行 Vitest 单元测试与全链路集成测试
npm run build              # 构建前端静态资源到 worker/public/
npm run dev                # 启动本地 Wrangler 开发服务器
```

> Windows PowerShell 如遇脚本执行策略拦截 `npm`/`npx`，可改用 `npm.cmd` / `npx.cmd`。

---

## 常见问题排查（FAQ）

1. **登录后台后接口全部返回 500？**
   - 检查 Cloudflare Dashboard → Worker → Settings → Bindings 是否绑定了变量名为 **`DB`** 的 D1 数据库。代码会在首次请求时自动建表，若缺少 `DB` 绑定会返回明确的中文 JSON 错误提示。
2. **在群里或私聊发 `/audit` 机器人没有回复？**
   - 检查 Cloudflare Workers Logs 中的 `[AI-Inspection]` 日志：
     - 确认已配置 `QQ_APP_ID` 与 `QQ_APP_SECRET`；
     - 确认发送者的 `user_openid`（私聊）或 `member_openid`（群聊）已添加到管理员列表（注意 QQ 官机同一账号在私聊和群聊的 OpenID 可能不同）；
     - 群内 `@机器人 /audit id` 时代码会自动剥离前导空白和 `<@!...>` 提及标签。
3. **通讯录里 QQ 群显示「未命名」？**
   - 进入「审核配置 → QQ 通讯录」点击**「同步 QQ 群名」**。若 QQ 开放平台返回错误码 `11253`（当前应用暂未开放群信息接口权限），可直接在行内点击「备注」手动设置群名，全局下拉框与审计通知都会优先使用备注名。
4. **重新部署后会覆盖我在 Cloudflare Dashboard 设置的变量吗？**
   - 不会。`worker/wrangler.toml` 已配置 `keep_vars = true` 且未硬编码 `[vars]`，部署只会更新代码与静态资源，保留云端全部变量与 Secrets。
