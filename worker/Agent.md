# AI-Inspection Worker — Agent 工程参考文档

本文档面向参与本子项目开发、维护、排障和二次扩展的 AI Agent 与工程师，完整记录 `worker/` 目录下的架构设计、代码模块、D1 表结构、全部 HTTP API 规范、QQ 开放平台协议细节以及已踩过的生产坑与约束。

---

## 1. 项目定位与硬性约束

- **目录边界**：`worker/` 是脱离 AstrBot 的独立全栈 Cloudflare Workers 应用。**除非用户明确要求同步，否则不要改动仓库根目录下的原版 AstrBot Python 插件（`main.py`、`core/`、`_conf_schema.json` 等）。**
- **技术栈**：
  - 后端运行时：Cloudflare Workers (`workerd`) + `Hono ^4.7.10` + `@noble/ed25519 ^2.2.3`
  - 持久化存储：Cloudflare D1 (`env.DB`)
  - 前端 SPA：React 19 + TypeScript + Vite 6 + `lucide-react`，构建输出至 `worker/public/` 并由 Workers Static Assets (`env.ASSETS`) 托管
  - 测试框架：Vitest 3 + Node.js 内置 `node:sqlite` (`DatabaseSync`) 模拟 D1（`worker/test/helpers/mock-d1.ts`）
- **部署与配置硬性约定**：
  1. **保留 `keep_vars = true`**：`worker/wrangler.toml` 必须保持 `keep_vars = true` 且不要添加明文 `[vars]`，防止覆盖用户在 Cloudflare Dashboard 中维护的环境变量。
  2. **禁止裸方法调用 `fetch`**：在 `workerd` 中，把全局 `fetch` 存成类字段再以 `this.fetchImpl(...)` 调用会抛出 `Illegal invocation: function called with incorrect 'this' reference`。必须始终使用箭头函数包装：`(input, init) => globalThis.fetch(input, init)`（参见 `src/qq/client.ts` 及回归测试）。
  3. **修改前端后必须重建**：任何对 `worker/web/` 的修改都需要运行 `npm run build` 更新 `worker/public/`，因为 `wrangler deploy` 上传的是 `worker/public/` 静态资产。
  4. **D1 自动建表同步**：如果修改了数据库表结构，必须**同步更新** `src/db/schema.ts`（运行时懒初始化 SQL）和 `migrations/` 下的 SQL 文件，确保未手工执行迁移的线上 D1 也能平滑升级。
  5. **避免 0 参数 `.bind()`**：对无 `?` 占位符的 SQL 不要调用 `stmt.bind()`，直接 `stmt.first()` / `stmt.all()` / `stmt.run()`。

---

## 2. 目录结构与模块职责

```text
worker/
├── wrangler.toml                  # Cloudflare Workers / D1 / Static Assets / 原生 Cron 配置 (keep_vars = true)
├── package.json                   # 脚本与依赖
├── tsconfig.json                  # Worker 后端 TS 配置
├── tsconfig.web.json              # Web 前端 TS 配置
├── vite.config.ts                 # 前端构建配置 (root: web -> outDir: public)
├── vitest.config.ts               # Vitest 配置
├── .dev.vars.example              # 本地开发环境变量模板
├── migrations/
│   ├── 0001_init.sql              # 完整初始表结构（含全部 10 张表）
│   └── 0002_qq_entities.sql       # 增量迁移：qq_entities 与 qq_group_memberships
├── public/                        # Vite 构建产物（Workers Static Assets 目录）
├── src/
│   ├── index.ts                   # Hono 应用工厂 createApp()、createWorkerHandler()（导出 fetch + 原生 scheduled）与 ASSETS 兜底
│   ├── types.ts                   # Env、AppConfig、QQ 事件、D1 行类型等全部类型定义
│   ├── auth.ts                    # HMAC-SHA256 HttpOnly Cookie、ADMIN_PASSWORD 与 CRON_SECRET 常量时间鉴权
│   ├── config/
│   │   └── defaults.ts            # 默认配置、6 类预设规则、mergeWithDefaults、密钥脱敏/恢复 (MASKED_SECRET)
│   ├── db/
│   │   ├── schema.ts              # 嵌入式幂等建表 DDL (SCHEMA_STATEMENTS)
│   │   └── repo.ts                # D1Repository：全部数据读写、懒建表、原子限流、历史回填与手动清理
│   ├── qq/
│   │   ├── signature.ts           # QQ Webhook op=13 Ed25519 签名与入站请求验签
│   │   └── client.ts              # QQOfficialClient：D1 Token 缓存、撤回/禁言/解禁/发消息/查群信息/查成员信息
│   ├── moderation/
│   │   ├── schedule.ts            # 分时段控制（多时段、跨午夜按起始日星期校验、时区偏移）
│   │   ├── llm.ts                 # OpenAI 兼容 Function Calling 审核引擎、主备降级、图片转 Base64、关键词匹配
│   │   ├── pipeline.ts            # 群消息审核主管道、实体持久化、自动拉取群名、群管保护、累犯升级、通知推送
│   │   └── commands.ts            # /audit status|id|enable|disable|test|unmute 指令处理与引导逻辑
│   └── routes/
│       ├── webhook.ts             # POST /webhook/qq 路由（op=13 验签、op=0 异步分发）
│       ├── cron.ts                # POST/GET /api/cron/tick 延时撤回消费与节流例行清理
│       └── admin.ts               # /api/* 管理后台认证、看板、配置、日志、队列、测试、解禁、通讯录与清理接口
├── web/
│   ├── index.html                 # SPA 入口（含防主题闪烁内联脚本）
│   └── src/
│       ├── main.tsx               # React 挂载入口
│       ├── api.ts                 # 前端类型与 fetch API 封装
│       ├── styles.css             # 亮/暗 CSS 变量、桌面/移动端响应式布局、组件与弹窗样式
│       ├── App.tsx                # 登录态、三态主题切换、全局 entities 状态与 5 页面导航壳
│       └── components/
│           ├── DashboardView.tsx  # 概览看板
│           ├── ConfigView.tsx     # 8 Tab 配置中心 + LineListTextarea 草稿编辑器
│           ├── ContactsPanel.tsx  # QQ 通讯录（同步群名、编辑备注、按群身份展示、批量清理）
│           ├── OpenIdPicker.tsx   # OpenIdSingleSelect / OpenIdMultiSelect / MemberRoleBadges 通用组件
│           ├── PurgeModal.tsx     # 通用按时间/全量数据清理确认弹窗
│           ├── LogsView.tsx       # 审计日志筛选与清理
│           ├── RecallsView.tsx    # 延时撤回队列查看、手动 Tick 与清理
│           └── TesterView.tsx     # 在线试运行与快捷解禁（含当前群管理员角色预警）
└── test/
    ├── helpers/mock-d1.ts         # 基于 node:sqlite DatabaseSync 的 D1Database 完整模拟实现
    ├── signature.test.ts          # Ed25519 签名与验签测试
    ├── schedule.test.ts           # 分时段与跨午夜星期测试
    ├── llm.test.ts                # LLM Function Calling、主备降级、兜底解析与关键词测试
    └── pipeline-and-routes.test.ts# 端到端全链路集成测试（Webhook/Cron/Auth/Entities/Purge）
```

---

## 3. 核心事件流与审核管道

### 3.1 入站 Webhook 生命周期 (`POST /webhook/qq`)
1. 解析原始文本 `rawBody` 与 JSON `payload`。
2. **`op === 13`（或 `t === "URL_VERIFICATION"` / 含 `d.plain_token`）**：
   - 使用 `QQ_APP_SECRET`（或 D1 中 `qq_official_api.qq_official_secret`）扩展为 32 字节 Ed25519 种子；
   - 对 `UTF-8(event_ts + plain_token)` 签名并返回 `{ plain_token, signature }`。
3. **入站验签**（当 `VERIFY_QQ_SIGNATURE !== "false"`，默认开启）：
   - 读取 `X-Signature-Ed25519` 与 `X-Signature-Timestamp`，校验 `UTF-8(timestamp + rawBody)`；不通过返回 `401`。
4. **`op === 0` 事件分发**：
   - 通过 `c.executionCtx.waitUntil(runTask())` 投入后台异步执行，主请求**立即返回 `{ op: 12, d: 0 }` (HTTP 200)**（测试模式下可通过 `awaitWebhookBackground: true` 等待执行完成）。
   - 路由分发：
     - `GROUP_MESSAGE_CREATE` / `GROUP_AT_MESSAGE_CREATE` → `processGroupMessageEvent()`
     - `C2C_MESSAGE_CREATE` → 幂等去重 → 记录 `c2c_user` 实体 → 若为 `/audit` 则响应并调用 `sendC2CTextMessage()`
     - `GROUP_ADD_ROBOT` → 记录群与操作者实体 → 尝试拉取群名
     - `FRIEND_ADD` → 记录 `c2c_user` 实体

### 3.2 群消息处理管道 (`src/moderation/pipeline.ts`)
按严格顺序执行：
1. **幂等去重**：`repo.claimEvent(eventId || messageId)`（`INSERT OR IGNORE INTO processed_events`）。
2. **过滤机器人自身**：`author.bot === true` 直接返回。
3. **立即持久化 QQ 实体与按群角色**（不受 `enabled`/监控范围/指令影响）：
   - `repo.recordGroupInteraction(...)` 批量 Upsert `qq_entities`（`group`、`group_member`）与 `qq_group_memberships`（`(group_openid, member_openid)`，记录该群精确 `role`）。
   - `maybeFetchAndSaveGroupName(...)`：若事件未带 `group_name` 且 D1 中该群 `name` 为空且不在 10 分钟 isolate 冷却期内，调用 `GET /v2/groups/{group_openid}/info` 并持久化 `group_name`。
4. **`/audit` 管理指令短路**：`normalizeCommandText()` 剥离零宽字符、空白及前导 `<@!...>` 后若匹配 `/audit`，直接交由 `handleAuditCommand()` 回复。
5. **总开关与群范围检查**：`config.enabled` 与 `isGroupMonitored()`（优先级：`ignored_group_ids` > `monitored_group_ids` > `audit_all_groups`）。
6. **黑名单识别与跳过 `/` 指令**：命中 `blacklist_users` 时强制 `effectiveMode = MODE_FULL` 且跳过所有豁免与过滤。
7. **分时段评估**：`evaluateSchedule(config, nowMs)` 返回 `full` / `keyword_only` / `disabled`。
8. **上下文读写**：先读 `getRecentContext()`，再 `recordRecentMessage()`（即使豁免用户也入上下文以保持语义连贯）。
9. **非黑名单过滤**：机器人管理员豁免 → QQ 群主/群管豁免 → 用户白名单 → 纯表情忽略 → 最小文本长度（仅限无图消息）→ 安全词白名单（**仅限无图纯文本，防止 safe text + 违规图绕过**）。
10. **本地敏感词极速层**：`checkKeywordBlocklist()` 命中后使用独立 `keyword_*` 策略直接触发 `handleViolation()`，零 LLM 消耗。
11. **AI LLM 审核层**：仅在 `effectiveMode === "full"`、存在启用分类、且 `repo.allowAudit()` 未触发每分钟限流时执行；`auditMessageWithLlm()` 预解析一次图片 Base64，单提供商按 `max_retries`（默认 2，范围 0~5）与 `retry_delay_ms`（默认 1000ms，指数退避上限 8000ms，支持 `Retry-After`）自动重试可恢复错误（超时、网络抖动、408/429/5xx、无效 JSON），对 400/401/403/404 不可重试错误快速失败；主模型耗尽后按需降级备用模型；当 `decision.violated && decision.confidence >= threshold` 时触发 `handleViolation()`。

### 3.3 违规处置、群管保护与通知 (`handleViolation`)
- **QQ 群主/群管保护分支**（`memberRole === "owner" || memberRole === "admin"`）：
  - 当关闭「豁免 QQ 群主与群管理员」时可进入检测，但**绝不调用撤回/禁言 API、不计入累犯升级、不在群内发公开提醒**；仅记录 `violation_logs`（`is_privileged = 1`）并推送固定 QQ 会话管理员告警。
- **普通成员处置**：
  - 按 `escalation` 统计时间窗口内 `is_privileged = 0` 的历史违规次数，达阈值自动升级为禁言；
  - 执行 `recallGroupMessage` / `muteGroupMember`；
  - 发送群内提醒（若 `auto_delete_notice_seconds > 0` 且返回了 `sentId`，写入 `pending_recalls` 等待外部 Cron 撤回）；
  - 推送固定 QQ 会话审计报告（`admin_notify_targets`），报告中自动从 D1 读取 `alias || name` 展示 `来源群: <群名称/备注> (<group_openid>)`。

---

## 4. Cloudflare D1 数据库 Schema（共 10 张表）

定义位于 `src/db/schema.ts` 与 `migrations/0001_init.sql`（增量 `0002_qq_entities.sql`）。

| 表名 | 主键 | 核心用途 | 清理策略 |
| --- | --- | --- | --- |
| `app_config` | `key` | 存主配置 JSON (`key='main_config'`)、清理时间戳 (`last_cleanup_at`)、历史回填完成标记 (`entities_backfilled_v2`) | 永久保留 |
| `qq_tokens` | `app_id` | 缓存 QQ `access_token` 与 `expires_at`（提前 300s 刷新） | 覆盖更新 |
| `processed_events` | `event_id` | Webhook 幂等去重表 | Cron 清理 24h 前记录 |
| `group_messages` | `id` (自增) | 按群保存最近聊天上下文摘要（供 LLM 参考） | Cron 清理 24h 前记录 |
| `rate_limit_buckets` | `(group_openid, minute_bucket)` | 原子 `UPSERT ... RETURNING count` 每分钟群审核限流桶 | Cron 清理 2h 前分桶 |
| `violation_logs` | `id` (自增) | 持久化违规审计日志、群管告警与累犯统计数据源 | 支持后台按时间/全量手动清理 |
| `pending_recalls` | `id` (自增) | 延时自动撤回队列（`status`: `pending` / `done` / `failed` / `expired`） | Cron 清理 7 天前非 pending；支持后台手动清理 |
| `runtime_stats` | `key` | 运行累计计数（`total_checked`, `total_violated`, `total_recalled`, `total_muted`, `total_errors`） | 可在清理日志时选择重置 |
| `qq_entities` | `(entity_type, openid)` | 历史 QQ 群 (`group`)、群成员 (`group_member`)、私聊用户 (`c2c_user`) 的名称 `name`、自定义备注 `alias`、最近预览与活跃时间 | 支持后台单删或按时间/类型手动清理（可选保留已备注） |
| `qq_group_memberships` | `(group_openid, member_openid)` | 按群独立记录每个成员在该群的 `role`（`owner`/`admin`/`member`）、名称与活跃时间 | 随实体删除/清理自动级联清理 |

> **历史回填防复活机制**：`D1Repository.backfillEntitiesFromHistory()` 会检查 `app_config['entities_backfilled_v2']`，仅在老库首次升级时把旧 `group_messages` / `violation_logs` 幂等回填到 `qq_entities` 与 `qq_group_memberships`；执行 `purgeEntities()` 时也会写入该标记，确保手动清空通讯录后 Worker 重启不会复活旧记录。

---

## 5. 完整 HTTP API 参考

所有 `/api/*`（除 `/api/auth/*` 与 `/api/cron/*` 外）均受管理鉴权保护，支持两种认证方式（`src/auth.ts`）：
1. **Cookie**：`ai_insp_session=<base64url(payload).hmac_sha256>`（`HttpOnly; SameSite=Lax; Max-Age=604800`，HTTPS 下自动加 `Secure`）
2. **Header**：`Authorization: Bearer <ADMIN_PASSWORD>`（常量时间比对，适合脚本/自动化调用）

### 5.1 公开与外部集成接口

| 方法与路径 | 鉴权 | 请求参数 / Body | 响应说明 |
| --- | --- | --- | --- |
| `GET /health` | 无 | 无 | `200 { status: "ok", service: "ai-inspection-worker" }` |
| `POST /webhook/qq` | Ed25519 签名（`op=13` 除外） | QQ Webhook Payload | `op=13`: `{ plain_token, signature }`；`op=0`: 立即返回 `200 { op: 12, d: 0 }` |
| `POST /api/cron/tick`<br>`GET /api/cron/tick` | `CRON_SECRET`（支持 `Authorization: Bearer`、`X-Cron-Secret` 或 `?token=`） | 无 | `{ ok, processed, recalled, expired, failed, retried, housekeeping: { ran, deleted } }`（同时默认导出 `scheduled` 供 Cloudflare 原生 Cron `[triggers] crons = ["* * * * *"]` 调用，原生调用无需 `CRON_SECRET`） |

### 5.2 管理后台认证接口

| 方法与路径 | 请求 Body | 响应说明 |
| --- | --- | --- |
| `GET /api/auth/me` | 无 | `{ configured: boolean, authenticated: boolean }` |
| `POST /api/auth/login` | `{ password: string }` | 成功返回 `200 { ok: true }` 并写入 `Set-Cookie`；未配置密码返回 `503`，密码错返回 `401` |
| `POST /api/auth/logout` | 无 | `200 { ok: true }` 并清除会话 Cookie |

### 5.3 看板、配置与审核测试接口（需管理员鉴权）

| 方法与路径 | 请求参数 / Body | 响应说明 |
| --- | --- | --- |
| `GET /api/dashboard` | 无 | `{ enabled, schedule, active_category_count, monitored_group_count, audit_all_groups, primary_model, pending_recalls, stats, category_breakdown, recent_violations, env_status }` |
| `GET /api/config` | 无 | `{ config: AppConfig }`（`llm.primary.api_key`、`llm.fallback.api_key`、`qq_official_api.qq_official_secret` 非空时脱敏为 `"••••••••"`） |
| `PUT /api/config` | `AppConfig` JSON | 自动将值仍为 `"••••••••"` 的密钥字段还原为 D1 原值后保存，返回 `{ ok: true, config }`（已脱敏） |
| `POST /api/test` | `{ text?: string, image_urls?: string[], sender_name?: string, context_lines?: string[] }` | 试运行本地敏感词层与 LLM 审核层，返回 `{ threshold, keyword, llm, llm_error }` |
| `POST /api/mute` | `{ group_openid: string, member_openid: string, mute_minutes: number }`（1~43200 分钟） | 调用 QQ 官方禁言接口，成功 `200 { ok: true, mute_minutes }`，QQ API 失败返回 `502 { ok: false, error }` |
| `POST /api/unmute` | `{ group_openid: string, member_openid: string }` | 调用 QQ 官方解禁接口，成功 `200 { ok: true }`，QQ API 失败返回 `502 { ok: false, error }` |

### 5.4 审计日志与延时撤回队列接口（需管理员鉴权）

| 方法与路径 | 请求参数 / Body | 响应说明 |
| --- | --- | --- |
| `GET /api/logs` | Query: `page`, `pageSize` (1~100), `group_openid`, `member_openid`, `category_key`, `source` | `{ items: ViolationLogRow[], total: number }` |
| `POST /api/logs/purge` | `{ all?: boolean, before_ms?: number, reset_stats?: boolean }`（`all: true` 或 `before_ms > 0` 二选一必填） | `{ ok: true, deleted: number, stats_reset: boolean }` |
| `GET /api/recalls` | 无 | `{ items: PendingRecallRow[] }`（最近 50 条） |
| `POST /api/recalls/run` | 无 | 立即手动执行一次 `executeCronTick()`，返回 `CronTickResult` |
| `POST /api/recalls/purge` | `{ all?: boolean, before_ms?: number, only_finished?: boolean }` | `{ ok: true, deleted: number }` |

### 5.5 QQ 通讯录接口（需管理员鉴权）

| 方法与路径 | 请求参数 / Body | 响应说明 |
| --- | --- | --- |
| `GET /api/entities` | Query: `type` (`group`/`group_member`/`c2c_user`), `q`, `limit` (1~1000, 默认 500) | `{ items: QQEntityRow[] }`（每个 `group_member` 附带 `memberships: QQGroupMembership[]`） |
| `PUT /api/entities/alias` | `{ entity_type: QQEntityType, openid: string, alias: string }` | 更新或插入自定义备注名（不会被后续消息覆盖），返回 `{ ok: true, item }` |
| `DELETE /api/entities` | Query 或 JSON Body: `entity_type`, `openid` | 删除指定实体并级联清理其 `qq_group_memberships`，返回 `{ ok: true, deleted: boolean }` |
| `POST /api/entities/sync` | 可选 `{ group_openid?: string }`（留空批量同步最多 25 个群） | 调用 QQ 官方 `GET /v2/groups/{id}/info` 同步群名到 D1，返回 `{ ok, total, synced_groups, failed_groups, results }` |
| `POST /api/entities/purge` | `{ all?: boolean, before_ms?: number, entity_type?: QQEntityType \| "", keep_aliased?: boolean }` | 按时间/类型清理通讯录并级联清理关系表，返回 `{ ok: true, deleted: number, deleted_memberships: number }` |

---

## 6. QQ 官方 OpenAPI v2 调用细节 (`src/qq/client.ts`)

- **获取 Token**：`POST https://bots.qq.com/app/getAppAccessToken`，请求体 `{ appId, clientSecret }`；Token 持久化于 D1 `qq_tokens`，缓存 TTL 为 `max(60, expires_in - 300)` 秒；业务请求遇 `HTTP 401` 自动强制刷新并重试一次。
- **鉴权头**：`Authorization: QQBot <access_token>`；群信息/成员信息查询接口额外附带 `X-Union-Appid: <appId>`。
- **已封装业务接口**：
  - 撤回群消息：`DELETE /v2/groups/{group_openid}/messages/{message_id}`
  - 禁言/解禁成员：`POST /v2/groups/{group_openid}/restrict_chat_setting`（`op: "add" | "del"`，`mute_expire_at` 为 UTC+8 RFC3339 字符串，1~43200 分钟）
  - 发送群消息：`POST /v2/groups/{group_openid}/messages`（`msg_type: 0`，可选被动回复 `msg_id` / `msg_seq`）
  - 发送私聊消息：`POST /v2/users/{user_openid}/messages`
  - 获取群信息：`GET /v2/groups/{group_openid}/info`（解析 `group_name`、`group_member_num`，30 QPM 限流）
  - 获取群成员信息：`GET /v2/groups/{group_openid}/members/{member_openid}`（解析 `username`、`member_role`）

---

## 7. 前端关键设计细节 (`worker/web/`)

- **全局实体共享**：`App.tsx` 登录成功后统一拉取一次 `GET /api/entities`，下发至 `DashboardView`、`ConfigView`、`LogsView`、`RecallsView`、`TesterView`；在 `ContactsPanel` 修改备注、同步群名或批量清理后调用 `onRefreshEntities()` 即时同步全站下拉框与群名显示。
- **OpenID 选择器语义 (`OpenIdPicker.tsx`)**：
  - 有指定群上下文（传入 `preferGroupOpenid`）时，仅依据 `memberships` 中该群的记录显示 `当前群 · 群主/群管/成员`，并提供「仅当前群 / 全部成员」切换；
  - 全局配置场景（无特定群）时，始终以 `群名: 角色` 成对展示多群身份，避免跨群管理员角色误导，并内置按群过滤下拉框。
- **多行文本编辑 (`LineListTextarea`)**：维护独立本地 `draft` 字符串状态，避免受控输入在每次 `onChange` 时吃掉换行符和正在输入的空格，仅在失焦或外部配置重置时规整列表。
- **主题无闪烁**：`web/index.html` 中在 React 挂载前读取 `localStorage.getItem("ai_insp_theme")` 与 `prefers-color-scheme`，预先设置 `document.documentElement.dataset.theme`。
- **响应式断点**：`<= 960px` 双列转单列，`<= 820px` 隐藏桌面侧边栏并启用粘性顶部栏 + 固定底部 5 Tab 导航，`<= 640px` 表格自动转换为卡片堆叠（`.responsive-table` + `data-label`）。

---

## 8. 常用开发与验证命令

在仓库根目录执行（Windows PowerShell 需使用 `npm.cmd` / `npx.cmd`）：

```powershell
# 1. 前后端类型检查
npm.cmd --prefix worker run typecheck

# 2. 运行全部单元测试与集成测试（Vitest + node:sqlite 模拟 D1）
npm.cmd --prefix worker test

# 3. 构建前端静态资源到 worker/public/
npm.cmd --prefix worker run build

# 4. 沙箱/本地 dry-run 验证 Worker 打包（无写权限时重定向 XDG/LOG 目录）
$env:XDG_CONFIG_HOME="d:\Data\Repositories\astrbot_plugin_AI-Inspection\worker\.wrangler\xdg"
$env:WRANGLER_LOG_PATH="d:\Data\Repositories\astrbot_plugin_AI-Inspection\worker\.wrangler\logs"
npx.cmd --prefix worker wrangler deploy --dry-run --cwd worker
```

### 已踩坑记录（修改前必读）
1. **Cloudflare `workerd` `Illegal invocation`**：`QQOfficialClient` 中绝不可直接 `this.fetchImpl = fetchImpl` 后调用 `this.fetchImpl(...)`，必须箭头函数包裹。
2. **远程 D1 未跑迁移导致控制台 500**：所有 D1 访问都经由 `D1Repository.ensureSchema()`（基于 `WeakMap<D1Database, Promise<void>>` 每个 isolate 仅执行一次幂等批建表），且 `createApp()` 注册了全局 `app.onError` 返回 JSON `{ error }` 便于定位。
3. **群消息 `@机器人 /audit` 不触发**：QQ 官机经常在 `<@!...>` 前带空格或零宽字符，所有指令匹配前必须经过 `normalizeCommandText()`。
4. **图片 + 安全词绕过**：`keyword_allowlist` 仅在 `imageUrls.length === 0` 时生效，含图片消息绝不跳过审核。
5. **批量清理通讯录后重启复活**：回填状态已持久化在 `app_config['entities_backfilled_v2']`，不要移除此标记。
