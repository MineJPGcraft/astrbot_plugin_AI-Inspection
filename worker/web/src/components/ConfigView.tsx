import { useEffect, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import {
  ACTION_OPTIONS,
  api,
  type AppConfig,
  type ModerationAction,
  PRESET_LABELS,
} from "../api";

type TabKey =
  | "scope"
  | "schedule"
  | "llm"
  | "categories"
  | "policy"
  | "filter"
  | "advanced";

function linesToList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function listToLines(list: string[]): string {
  return (list ?? []).join("\n");
}

export function ConfigView() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [tab, setTab] = useState<TabKey>("scope");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  useEffect(() => {
    api
      .getConfig()
      .then((res) => setConfig(res.config))
      .catch((e) =>
        setMsg({ type: "err", text: e instanceof Error ? e.message : "加载失败" })
      );
  }, []);

  const save = async () => {
    if (!config) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await api.saveConfig(config);
      setConfig(res.config);
      setMsg({ type: "ok", text: "配置已持久化保存到 Cloudflare D1" });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "保存失败" });
    } finally {
      setSaving(false);
    }
  };

  if (!config) {
    return (
      <div className="card">
        {msg ? <div className="alert alert-err">{msg.text}</div> : "加载配置中..."}
      </div>
    );
  }

  const update = (mutator: (draft: AppConfig) => void) => {
    const next: AppConfig = JSON.parse(JSON.stringify(config));
    mutator(next);
    setConfig(next);
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "scope", label: "基础与群范围" },
    { key: "schedule", label: "分时段控制" },
    { key: "llm", label: "LLM 与提示词" },
    { key: "categories", label: "违规分类" },
    { key: "policy", label: "处置与 QQ 通知" },
    { key: "filter", label: "黑白名单与敏感词" },
    { key: "advanced", label: "累犯与 QQ 接口" },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>审核配置管理</h1>
          <div className="page-sub">
            完整对齐原插件配置项，保存后立即写入 D1 生效
          </div>
        </div>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          <Save size={14} />
          {saving ? "保存中..." : "保存全部配置"}
        </button>
      </div>

      {msg && (
        <div className={`alert ${msg.type === "ok" ? "alert-ok" : "alert-err"}`}>
          {msg.text}
        </div>
      )}

      <div className="tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`tab-btn ${tab === t.key ? "active" : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "scope" && (
        <div className="card">
          <h2>总开关与群聊监控范围</h2>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => update((d) => (d.enabled = e.target.checked))}
            />
            <span>启用 AI 群消息审核总开关</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.scope.audit_all_groups}
              onChange={(e) =>
                update((d) => (d.scope.audit_all_groups = e.target.checked))
              }
            />
            <span>审核所有已接入的 QQ 群（除下方忽略列表外）</span>
          </label>
          <div className="grid-2" style={{ marginTop: 12 }}>
            <div className="field">
              <label>监控群列表 (group_openid，每行一个)</label>
              <textarea
                className="textarea"
                value={listToLines(config.scope.monitored_group_ids)}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.scope.monitored_group_ids = linesToList(e.target.value))
                  )
                }
                placeholder="可在群内发送 /audit id 获取，或发送 /audit enable 自动添加"
              />
            </div>
            <div className="field">
              <label>忽略群列表 (group_openid，每行一个，优先级最高)</label>
              <textarea
                className="textarea"
                value={listToLines(config.scope.ignored_group_ids)}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.scope.ignored_group_ids = linesToList(e.target.value))
                  )
                }
              />
            </div>
          </div>
        </div>
      )}

      {tab === "schedule" && (
        <div className="card">
          <h2>分时段审核限制</h2>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.schedule.enabled}
              onChange={(e) =>
                update((d) => (d.schedule.enabled = e.target.checked))
              }
            />
            <span>启用分时段审核控制（关闭则全天 24 小时 AI 审核）</span>
          </label>
          <div className="grid-2">
            <div className="field">
              <label>允许 AI 审核的时间段（每行一条，支持跨午夜如 22:00-08:00）</label>
              <textarea
                className="textarea"
                value={listToLines(config.schedule.active_ranges)}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.schedule.active_ranges = linesToList(e.target.value))
                  )
                }
              />
            </div>
            <div>
              <div className="field">
                <label>非审核时段策略</label>
                <select
                  className="select"
                  value={config.schedule.off_hours_mode}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.schedule.off_hours_mode = e.target.value as
                          | "keyword_only"
                          | "disable_all")
                    )
                  }
                >
                  <option value="keyword_only">仅保留本地关键词屏蔽</option>
                  <option value="disable_all">彻底关闭审核（完全放行）</option>
                </select>
              </div>
              <div className="field">
                <label>时区偏移（UTC+N 小时，北京时间为 8）</label>
                <input
                  type="number"
                  min={-12}
                  max={14}
                  className="input"
                  value={config.schedule.timezone_offset_hours}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.schedule.timezone_offset_hours = Number(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>生效星期（1~7 逗号分隔，留空表示每天生效）</label>
                <input
                  className="input"
                  value={config.schedule.active_weekdays.join(",")}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.schedule.active_weekdays = e.target.value
                          .split(",")
                          .map((x) => Number(x.trim()))
                          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))
                    )
                  }
                  placeholder="例如：1,2,3,4,5"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "llm" && (
        <>
          <div className="grid-2">
            <div className="card">
              <h2>主审核 LLM（OpenAI 兼容接口）</h2>
              <div className="field">
                <label>API Base URL</label>
                <input
                  className="input"
                  value={config.llm.primary.base_url}
                  onChange={(e) =>
                    update((d) => (d.llm.primary.base_url = e.target.value))
                  }
                  placeholder="https://api.openai.com/v1"
                />
              </div>
              <div className="field">
                <label>API Key（已保存密钥以 •••••••• 脱敏显示）</label>
                <input
                  type="password"
                  className="input"
                  value={config.llm.primary.api_key}
                  onChange={(e) =>
                    update((d) => (d.llm.primary.api_key = e.target.value))
                  }
                />
              </div>
              <div className="field">
                <label>模型名称</label>
                <input
                  className="input"
                  value={config.llm.primary.model}
                  onChange={(e) =>
                    update((d) => (d.llm.primary.model = e.target.value))
                  }
                  placeholder="gpt-4o-mini / deepseek-chat / gemini-2.5-flash"
                />
              </div>
            </div>

            <div className="card">
              <h2>备用 LLM 提供商（主模型异常时自动降级）</h2>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.llm.fallback.enabled}
                  onChange={(e) =>
                    update((d) => (d.llm.fallback.enabled = e.target.checked))
                  }
                />
                <span>启用备用 LLM</span>
              </label>
              <div className="field">
                <label>备用 Base URL</label>
                <input
                  className="input"
                  value={config.llm.fallback.base_url}
                  onChange={(e) =>
                    update((d) => (d.llm.fallback.base_url = e.target.value))
                  }
                />
              </div>
              <div className="field">
                <label>备用 API Key</label>
                <input
                  type="password"
                  className="input"
                  value={config.llm.fallback.api_key}
                  onChange={(e) =>
                    update((d) => (d.llm.fallback.api_key = e.target.value))
                  }
                />
              </div>
              <div className="field">
                <label>备用模型名称</label>
                <input
                  className="input"
                  value={config.llm.fallback.model}
                  onChange={(e) =>
                    update((d) => (d.llm.fallback.model = e.target.value))
                  }
                />
              </div>
            </div>
          </div>

          <div className="card">
            <h2>提示词与调用参数</h2>
            <div className="row" style={{ marginBottom: 12 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.llm.audit_image}
                  onChange={(e) =>
                    update((d) => (d.llm.audit_image = e.target.checked))
                  }
                />
                <span>审核图片内容（多模态）</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.llm.inline_image_base64}
                  onChange={(e) =>
                    update((d) => (d.llm.inline_image_base64 = e.target.checked))
                  }
                />
                <span>由 Worker 拉取图片转 Base64 送审（海外模型推荐开启）</span>
              </label>
            </div>
            <div className="stats-grid">
              <div className="field">
                <label>携带群聊上下文条数 (0~10)</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  className="input"
                  value={config.llm.audit_context_count}
                  onChange={(e) =>
                    update(
                      (d) => (d.llm.audit_context_count = Number(e.target.value))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>LLM 超时时间 (5~60 秒)</label>
                <input
                  type="number"
                  min={5}
                  max={60}
                  className="input"
                  value={config.llm.llm_timeout_seconds}
                  onChange={(e) =>
                    update(
                      (d) => (d.llm.llm_timeout_seconds = Number(e.target.value))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>采样温度 (0.0~1.0)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={1}
                  className="input"
                  value={config.llm.temperature}
                  onChange={(e) =>
                    update((d) => (d.llm.temperature = Number(e.target.value)))
                  }
                />
              </div>
            </div>
            <div className="field">
              <label>额外补充给 LLM 的审核提示（本群专属群规/豁免语境）</label>
              <textarea
                className="textarea"
                value={config.llm.extra_system_prompt}
                onChange={(e) =>
                  update((d) => (d.llm.extra_system_prompt = e.target.value))
                }
              />
            </div>
            <div className="field">
              <label>完全自定义系统提示词（高级，留空使用内置提示词）</label>
              <textarea
                className="textarea"
                value={config.llm.custom_system_prompt}
                onChange={(e) =>
                  update((d) => (d.llm.custom_system_prompt = e.target.value))
                }
              />
            </div>
          </div>
        </>
      )}

      {tab === "categories" && (
        <>
          <div className="card">
            <h2>6 类预设违规分类</h2>
            {Object.entries(config.categories).map(([key, item]) => (
              <div className="cat-box" key={key}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <label className="checkbox-row" style={{ marginBottom: 0 }}>
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      onChange={(e) =>
                        update(
                          (d) => (d.categories[key].enabled = e.target.checked)
                        )
                      }
                    />
                    <strong>{PRESET_LABELS[key] ?? key}</strong>
                    <span className="hint mono">({key})</span>
                  </label>
                  <div className="spacer" />
                  <select
                    className="select"
                    style={{ width: 160 }}
                    value={item.action}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.categories[key].action = e.target
                            .value as ModerationAction)
                      )
                    }
                  >
                    {ACTION_OPTIONS.map((op) => (
                      <option key={op.value} value={op.value}>
                        {op.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    className="input"
                    style={{ width: 120 }}
                    value={item.mute_minutes}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.categories[key].mute_minutes = Number(
                            e.target.value
                          ))
                      )
                    }
                    title="禁言时长（分钟）"
                  />
                  <span className="hint">分钟</span>
                </div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 58 }}
                  value={item.description}
                  onChange={(e) =>
                    update(
                      (d) => (d.categories[key].description = e.target.value)
                    )
                  }
                />
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>自定义违规分类</h2>
              <div className="spacer" />
              <button
                className="btn btn-sm"
                onClick={() =>
                  update((d) =>
                    d.custom_categories.push({
                      key: `custom_rule_${d.custom_categories.length + 1}`,
                      name: "自定义违规",
                      enabled: true,
                      action: "recall_and_mute",
                      mute_minutes: 30,
                      description: "请描述该违规类型的判定标准。",
                    })
                  )
                }
              >
                <Plus size={14} /> 添加分类
              </button>
            </div>
            {config.custom_categories.length === 0 ? (
              <div className="hint">暂无自定义分类</div>
            ) : (
              config.custom_categories.map((cat, idx) => (
                <div className="cat-box" key={idx}>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <label className="checkbox-row" style={{ marginBottom: 0 }}>
                      <input
                        type="checkbox"
                        checked={cat.enabled}
                        onChange={(e) =>
                          update(
                            (d) =>
                              (d.custom_categories[idx].enabled =
                                e.target.checked)
                          )
                        }
                      />
                      <span>启用</span>
                    </label>
                    <input
                      className="input"
                      style={{ width: 160 }}
                      value={cat.key}
                      placeholder="英文 key"
                      onChange={(e) =>
                        update(
                          (d) => (d.custom_categories[idx].key = e.target.value)
                        )
                      }
                    />
                    <input
                      className="input"
                      style={{ width: 180 }}
                      value={cat.name}
                      placeholder="显示名称"
                      onChange={(e) =>
                        update(
                          (d) =>
                            (d.custom_categories[idx].name = e.target.value)
                        )
                      }
                    />
                    <select
                      className="select"
                      style={{ width: 150 }}
                      value={cat.action}
                      onChange={(e) =>
                        update(
                          (d) =>
                            (d.custom_categories[idx].action = e.target
                              .value as ModerationAction)
                        )
                      }
                    >
                      {ACTION_OPTIONS.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={43200}
                      className="input"
                      style={{ width: 100 }}
                      value={cat.mute_minutes}
                      onChange={(e) =>
                        update(
                          (d) =>
                            (d.custom_categories[idx].mute_minutes = Number(
                              e.target.value
                            ))
                        )
                      }
                    />
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        update((d) => d.custom_categories.splice(idx, 1))
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 58 }}
                    value={cat.description}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.custom_categories[idx].description =
                            e.target.value)
                      )
                    }
                  />
                </div>
              ))
            )}
          </div>
        </>
      )}

      {tab === "policy" && (
        <>
          <div className="card">
            <h2>处置策略与群内提醒</h2>
            <div className="row" style={{ marginBottom: 12 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.moderation_policy.enable_recall}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.enable_recall = e.target.checked)
                    )
                  }
                />
                <span>允许自动撤回</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.moderation_policy.enable_mute}
                  onChange={(e) =>
                    update(
                      (d) => (d.moderation_policy.enable_mute = e.target.checked)
                    )
                  }
                />
                <span>允许自动禁言</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.moderation_policy.notify_in_group}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.notify_in_group = e.target.checked)
                    )
                  }
                />
                <span>群内发送违规提醒</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.moderation_policy.notify_include_at}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.notify_include_at =
                          e.target.checked)
                    )
                  }
                />
                <span>群内提醒 @发送者</span>
              </label>
            </div>
            <div className="stats-grid">
              <div className="field">
                <label>置信度阈值 (0.1~1.0)</label>
                <input
                  type="number"
                  step={0.05}
                  min={0.1}
                  max={1}
                  className="input"
                  value={config.moderation_policy.confidence_threshold}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.confidence_threshold = Number(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>兜底默认禁言时长（分钟）</label>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  className="input"
                  value={config.moderation_policy.default_mute_minutes}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.default_mute_minutes = Number(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>提醒延时自动撤回（秒，0=不撤回，由外部 Cron 执行）</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  className="input"
                  value={config.moderation_policy.auto_delete_notice_seconds}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.moderation_policy.auto_delete_notice_seconds =
                          Number(e.target.value))
                    )
                  }
                />
                <div className="hint">
                  QQ 撤回自己消息上限为 120 秒，建议配合外部 Cron 设为 15~90 秒
                </div>
              </div>
            </div>
            <div className="field">
              <label>
                群内提醒消息模板（可用：{"{user}"} {"{category}"} {"{reason}"}{" "}
                {"{action}"} {"{mute_minutes}"} {"{confidence}"}）
              </label>
              <textarea
                className="textarea"
                style={{ minHeight: 64 }}
                value={config.moderation_policy.notify_template}
                onChange={(e) =>
                  update(
                    (d) => (d.moderation_policy.notify_template = e.target.value)
                  )
                }
              />
            </div>
          </div>

          <div className="card">
            <div className="row" style={{ marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0 }}>固定 QQ 会话管理员审计通知</h2>
                <div className="hint">
                  可推送到固定 QQ 群（group_openid）或固定 QQ 私聊（user_openid）；在群内或私聊向机器人发送{" "}
                  <code>/audit id</code> 即可获取对应 OpenID。
                </div>
              </div>
              <div className="spacer" />
              <button
                className="btn btn-sm"
                onClick={() =>
                  update((d) =>
                    d.moderation_policy.admin_notify_targets.push({
                      type: "group",
                      openid: "",
                      label: "",
                    })
                  )
                }
              >
                <Plus size={14} /> 添加 QQ 会话
              </button>
            </div>
            {config.moderation_policy.admin_notify_targets.length === 0 ? (
              <div className="hint">暂未配置审计推送 QQ 会话</div>
            ) : (
              config.moderation_policy.admin_notify_targets.map((t, idx) => (
                <div className="row" key={idx} style={{ marginBottom: 10 }}>
                  <select
                    className="select"
                    style={{ width: 140 }}
                    value={t.type}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.moderation_policy.admin_notify_targets[idx].type =
                            e.target.value as "group" | "user")
                      )
                    }
                  >
                    <option value="group">QQ 群 (group)</option>
                    <option value="user">QQ 私聊 (user)</option>
                  </select>
                  <input
                    className="input"
                    style={{ flex: 2, minWidth: 220 }}
                    placeholder={
                      t.type === "group" ? "填写 group_openid" : "填写 user_openid"
                    }
                    value={t.openid}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.moderation_policy.admin_notify_targets[idx].openid =
                            e.target.value)
                      )
                    }
                  />
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 140 }}
                    placeholder="备注名称（可选）"
                    value={t.label}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.moderation_policy.admin_notify_targets[idx].label =
                            e.target.value)
                      )
                    }
                  />
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() =>
                      update((d) =>
                        d.moderation_policy.admin_notify_targets.splice(idx, 1)
                      )
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {tab === "filter" && (
        <>
          <div className="card">
            <h2>管理员与黑白名单</h2>
            <div className="row" style={{ marginBottom: 12 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.whitelist_and_filter.exempt_bot_admins}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.exempt_bot_admins =
                          e.target.checked)
                    )
                  }
                />
                <span>豁免机器人管理员</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.whitelist_and_filter.exempt_group_admins}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.exempt_group_admins =
                          e.target.checked)
                    )
                  }
                />
                <span>豁免 QQ 群主与群管理员（关闭后仅记录告警不调用处罚接口）</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.whitelist_and_filter.skip_commands}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.skip_commands =
                          e.target.checked)
                    )
                  }
                />
                <span>跳过 `/` 开头指令</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={config.whitelist_and_filter.ignore_pure_emoji_face}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.ignore_pure_emoji_face =
                          e.target.checked)
                    )
                  }
                />
                <span>跳过纯表情消息</span>
              </label>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>机器人管理员 OpenID（拥有 /audit 指令权限，每行一个）</label>
                <textarea
                  className="textarea"
                  value={listToLines(config.whitelist_and_filter.bot_admins)}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.bot_admins = linesToList(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>白名单用户 member_openid（每行一个）</label>
                <textarea
                  className="textarea"
                  value={listToLines(config.whitelist_and_filter.whitelist_users)}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.whitelist_users = linesToList(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>
                  重点监控黑名单 member_openid（穿透时段、白名单与长度预过滤）
                </label>
                <textarea
                  className="textarea"
                  value={listToLines(config.whitelist_and_filter.blacklist_users)}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.blacklist_users = linesToList(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div>
                <div className="field">
                  <label>最短送审纯文本长度 (0~50)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    className="input"
                    value={config.whitelist_and_filter.min_text_length}
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.whitelist_and_filter.min_text_length = Number(
                            e.target.value
                          ))
                      )
                    }
                  />
                </div>
                <div className="field">
                  <label>单群每分钟最大 AI 审核次数 (0=不限)</label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    className="input"
                    value={
                      config.whitelist_and_filter.rate_limit_per_group_per_minute
                    }
                    onChange={(e) =>
                      update(
                        (d) =>
                          (d.whitelist_and_filter.rate_limit_per_group_per_minute =
                            Number(e.target.value))
                      )
                    }
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <h2>本地极速敏感词与安全词</h2>
            <div className="grid-2">
              <div className="field">
                <label>本地直拦敏感词（每行一条，支持普通词或 re:正则）</label>
                <textarea
                  className="textarea"
                  value={listToLines(
                    config.whitelist_and_filter.keyword_blocklist
                  )}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.keyword_blocklist = linesToList(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>本地直放安全词（纯文本整条精确匹配，每行一条）</label>
                <textarea
                  className="textarea"
                  value={listToLines(
                    config.whitelist_and_filter.keyword_allowlist
                  )}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.keyword_allowlist = linesToList(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
            </div>
            <div className="stats-grid">
              <div className="field">
                <label>敏感词违规显示分类名</label>
                <input
                  className="input"
                  value={config.whitelist_and_filter.keyword_category_name}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.keyword_category_name =
                          e.target.value)
                    )
                  }
                />
              </div>
              <div className="field">
                <label>敏感词处置动作</label>
                <select
                  className="select"
                  value={config.whitelist_and_filter.keyword_action}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.keyword_action = e.target
                          .value as ModerationAction)
                    )
                  }
                >
                  {ACTION_OPTIONS.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>敏感词禁言时长（分钟）</label>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  className="input"
                  value={config.whitelist_and_filter.keyword_mute_minutes}
                  onChange={(e) =>
                    update(
                      (d) =>
                        (d.whitelist_and_filter.keyword_mute_minutes = Number(
                          e.target.value
                        ))
                    )
                  }
                />
              </div>
            </div>
          </div>
        </>
      )}

      {tab === "advanced" && (
        <div className="grid-2">
          <div className="card">
            <h2>累犯升级惩罚</h2>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={config.escalation.enabled}
                onChange={(e) =>
                  update((d) => (d.escalation.enabled = e.target.checked))
                }
              />
              <span>启用累犯升级惩罚（基于 D1 违规日志统计）</span>
            </label>
            <div className="field">
              <label>统计时间窗口（分钟，5~1440）</label>
              <input
                type="number"
                min={5}
                max={1440}
                className="input"
                value={config.escalation.window_minutes}
                onChange={(e) =>
                  update(
                    (d) => (d.escalation.window_minutes = Number(e.target.value))
                  )
                }
              />
            </div>
            <div className="field">
              <label>触发升级的累计违规次数 (2~20)</label>
              <input
                type="number"
                min={2}
                max={20}
                className="input"
                value={config.escalation.threshold_count}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.escalation.threshold_count = Number(e.target.value))
                  )
                }
              />
            </div>
            <div className="field">
              <label>升级后的禁言时长（分钟）</label>
              <input
                type="number"
                min={1}
                max={43200}
                className="input"
                value={config.escalation.escalate_mute_minutes}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.escalation.escalate_mute_minutes = Number(
                        e.target.value
                      ))
                  )
                }
              />
            </div>
          </div>

          <div className="card">
            <h2>QQ 官方机器人接口高级设置</h2>
            <div className="field">
              <label>API Base URL</label>
              <input
                className="input"
                value={config.qq_official_api.api_base_url}
                onChange={(e) =>
                  update(
                    (d) => (d.qq_official_api.api_base_url = e.target.value)
                  )
                }
              />
              <div className="hint">
                正式环境：https://api.sgroup.qq.com；沙箱环境：https://sandbox.api.sgroup.qq.com
              </div>
            </div>
            <div className="field">
              <label>覆盖 AppID（可选，留空读取环境变量 QQ_APP_ID）</label>
              <input
                className="input"
                value={config.qq_official_api.qq_official_appid}
                onChange={(e) =>
                  update(
                    (d) => (d.qq_official_api.qq_official_appid = e.target.value)
                  )
                }
              />
            </div>
            <div className="field">
              <label>覆盖 AppSecret（可选，留空读取环境变量 QQ_APP_SECRET）</label>
              <input
                type="password"
                className="input"
                value={config.qq_official_api.qq_official_secret}
                onChange={(e) =>
                  update(
                    (d) =>
                      (d.qq_official_api.qq_official_secret = e.target.value)
                  )
                }
              />
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={config.qq_official_api.debug_log}
                onChange={(e) =>
                  update(
                    (d) => (d.qq_official_api.debug_log = e.target.checked)
                  )
                }
              />
              <span>输出详细审核调试日志（在 Workers Logs 查看）</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
