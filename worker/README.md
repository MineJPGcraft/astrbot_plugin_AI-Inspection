# AI-Inspection Standalone (Cloudflare Workers + D1)

脱离 AstrBot 独立运行的 **QQ 官方机器人群消息 AI 智能审核全栈应用**，基于 **Cloudflare Workers + D1 + Workers Static Assets** 构建，单命令部署后端审核服务与可视化 Web 管理后台。

## 核心特性

- **双向公网 Webhook**：原生支持 QQ 开放平台 `op=13` Ed25519 回调校验与入站请求验签，3 秒内极速 ACK，异步执行审核与处罚。
- **全量 D1 持久化**：配置、QQ `access_token` 缓存、Webhook 幂等去重、群聊上下文、原子限流、累犯记录、审计日志与延时撤回队列统一存储于 Cloudflare D1。
- **完整规则能力**：
  - 6 类预设违规分类 + 无限自定义分类（独立开关、动作、禁言时长与判定描述）
  - OpenAI 兼容 Function Calling（`submit_moderation_decision`），支持主/备 LLM 自动降级、多模态图片转 Base64 送审与纯文本兜底解析
  - 分时段审核（多时段、跨午夜+起始日星期限制、时区偏移）、重点监控黑名单穿透、独立本地敏感词策略
  - QQ 群主与群管理员权限保护（关闭豁免后仅记日志与告警，不调用撤回/禁言接口）
  - 固定 QQ 会话（QQ 群 `group_openid` / QQ 私聊 `user_openid`）审计告警推送
- **外部 Cron Trigger 延时撤回**：群内提醒发送后写入 D1 `pending_recalls`，由外部定时服务周期性调用 `/api/cron/tick` 完成自动撤回与过期表清理。
- **一体化 Web 管理后台**：密码登录（HMAC Cookie）、概览看板、全量可视化配置、审计日志检索、待撤回队列管理、在线审核试运行与远程解禁。

---

## 快速部署

### 1. 安装依赖

```bash
cd worker
npm install
```

### 2. 创建并初始化 D1 数据库

```bash
npx wrangler d1 create ai-inspection-db
```

将返回的 `database_id` 填入 `worker/wrangler.toml` 的 `[[d1_databases]]` 中，然后执行远程迁移：

```bash
npm run db:migrate:remote
```

### 3. 配置 Cloudflare Secrets

```bash
npx wrangler secret put QQ_APP_ID
npx wrangler secret put QQ_APP_SECRET
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put CRON_SECRET
# 可选：自定义 Cookie 签名密钥
npx wrangler secret put SESSION_SECRET
# 可选：初始机器人管理员 OpenID（逗号分隔，用于 /audit 指令权限）
npx wrangler secret put ADMIN_OPENIDS
```

### 4. 构建并部署

```bash
npm run deploy
```

部署完成后：
- **Web 管理后台**：`https://<你的自定义域名>/`（使用 `ADMIN_PASSWORD` 登录）
- **QQ Webhook 回调地址**：`https://<你的自定义域名>/webhook/qq`
- **外部 Cron Trigger 地址**：`POST https://<你的自定义域名>/api/cron/tick`

---

## 配置外部 Cron Trigger（延时自动撤回）

当在后台开启「提醒延时自动撤回（秒）」时，配置任意外部定时服务（如 cron-job.org、Uptime Kuma、自建服务器 crontab 等），建议每 **15 ~ 30 秒** 调用一次：

```bash
curl -X POST "https://<你的自定义域名>/api/cron/tick" \
  -H "Authorization: Bearer <你的 CRON_SECRET>"
```

也支持 `GET https://<你的自定义域名>/api/cron/tick?token=<你的 CRON_SECRET>`（适合仅支持 GET 的外部监控/Cron 服务）。

> 提示：QQ 官方机器人撤回自身消息的平台时限为 2 分钟（120 秒），超出窗口的队列任务会被自动标记为 `expired`。

---

## 群内与私聊 `/audit` 管理指令

| 指令 | 说明 |
| --- | --- |
| `/audit id` | 查看当前群 `group_openid`、`member_openid`、`member_role`（私聊发送返回 `user_openid`；未配置任何管理员前所有人可用以便初始化） |
| `/audit status` | 查看开关、当前群监控状态、时段状态、待撤回队列与 D1 统计数据 |
| `/audit enable` | 将当前群加入监控列表并保存到 D1 |
| `/audit disable` | 将当前群移出监控列表（全量模式下加入忽略列表）并保存到 D1 |
| `/audit test <文本>` | 试运行敏感词层与 AI 审核层（不执行撤回与禁言） |
| `/audit unmute <member_openid>` | 解除当前群指定成员禁言 |

---

## 本地开发与测试

```bash
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run typecheck
npm test
npm run build
npm run dev
```
