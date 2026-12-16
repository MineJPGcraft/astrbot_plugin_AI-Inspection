import { useEffect, useState } from "react";
import {
  Bell,
  BookUser,
  Bot,
  Clock,
  Filter,
  Globe,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
} from "lucide-react";
import {
  ACTION_OPTIONS,
  api,
  type AppConfig,
  getEntityDisplayName,
  type ModerationAction,
  PRESET_LABELS,
  type QQEntityRow,
} from "../api";
import { ContactsPanel } from "./ContactsPanel";
import { OpenIdMultiSelect, OpenIdSingleSelect } from "./OpenIdPicker";

type TabKey =
  | "scope"
  | "schedule"
  | "llm"
  | "categories"
  | "policy"
  | "filter"
  | "advanced"
  | "contacts";

const WEEKDAY_LABELS = [
  { day: 1, label: "周一" },
  { day: 2, label: "周二" },
  { day: 3, label: "周三" },
  { day: 4, label: "周四" },
  { day: 5, label: "周五" },
  { day: 6, label: "周六" },
  { day: 7, label: "周日" },
];

function linesToList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function listToLines(list: string[]): string {
  return (list ?? []).join("\n");
}

function sameStringList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Controlled multi-line list editor that preserves raw newlines and spaces while typing,
 * only normalizing into trimmed non-empty entries on state sync / blur.
 */
function LineListTextarea({
  values,
  onChange,
  placeholder,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(() => listToLines(values));

  useEffect(() => {
    const normalizedDraft = linesToList(draft);
    if (!sameStringList(normalizedDraft, values ?? [])) {
      setDraft(listToLines(values));
    }
  }, [values]);

  return (
    <textarea
      className="textarea"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = linesToList(raw);
        if (!sameStringList(parsed, values ?? [])) {
          onChange(parsed);
        }
      }}
      onBlur={() => {
        const parsed = linesToList(draft);
        setDraft(listToLines(parsed));
        if (!sameStringList(parsed, values ?? [])) {
          onChange(parsed);
        }
      }}
    />
  );
}

function ToggleRow({
  checked,
  onChange,
  title,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  hint?: string;
}) {
  return (
    <label className="switch-item">
      <div className="switch-text">
        <div className="switch-title">{title}</div>
        {hint && <div className="switch-hint">{hint}</div>}
      </div>
      <span className="switch-control">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="switch-track" />
      </span>
    </label>
  );
}

export function ConfigView({
  entities,
  entitiesLoading,
  onRefreshEntities,
}: {
  entities: QQEntityRow[];
  entitiesLoading: boolean;
  onRefreshEntities: () => Promise<void>;
}) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [tab, setTab] = useState<TabKey>("scope");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  useEffect(() => {
    api
      .getConfig()
      .then((res) => {
        setConfig(res.config);
        setSavedSnapshot(JSON.stringify(res.config));
      })
      .catch((e) =>
        setMsg({
          type: "err",
          text: e instanceof Error ? e.message : "加载失败",
        })
      );
  }, []);

  const isDirty = config ? JSON.stringify(config) !== savedSnapshot : false;

  const save = async () => {
    if (!config) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await api.saveConfig(config);
      setConfig(res.config);
      setSavedSnapshot(JSON.stringify(res.config));
      setMsg({ type: "ok", text: "配置已持久化保存到 Cloudflare D1" });
    } catch (e) {
      setMsg({
        type: "err",
        text: e instanceof Error ? e.message : "保存失败",
      });
    } finally {
      setSaving(false);
    }
  };

  const resetUnsaved = () => {
    if (!savedSnapshot) return;
    setConfig(JSON.parse(savedSnapshot) as AppConfig);
    setMsg(null);
  };

  if (!config) {
    return (
      <div className="card">
        {msg ? (
          <div className="alert alert-err">{msg.text}</div>
        ) : (
          <span className="text-muted">加载配置中...</span>
        )}
      </div>
    );
  }

  const update = (mutator: (draft: AppConfig) => void) => {
    const next: AppConfig = JSON.parse(JSON.stringify(config));
    mutator(next);
    setConfig(next);
  };

  const toggleWeekday = (day: number) => {
    update((d) => {
      const exists = d.schedule.active_weekdays.includes(day);
      d.schedule.active_weekdays = exists
        ? d.schedule.active_weekdays.filter((x) => x !== day)
        : [...d.schedule.active_weekdays, day].sort((a, b) => a - b);
    });
  };

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: "scope", label: "基础与群范围", icon: <Globe size={14} /> },
    { key: "schedule", label: "分时段控制", icon: <Clock size={14} /> },
    { key: "llm", label: "LLM 与提示词", icon: <Bot size={14} /> },
    { key: "categories", label: "违规分类", icon: <ShieldAlert size={14} /> },
    { key: "policy", label: "处置与 QQ 通知", icon: <Bell size={14} /> },
    { key: "filter", label: "黑白名单与敏感词", icon: <Filter size={14} /> },
    { key: "advanced", label: "累犯与 QQ 接口", icon: <Sliders size={14} /> },
    {
      key: "contacts",
      label: `QQ 通讯录 (${entities.length})`,
      icon: <BookUser size={14} />,
    },
  ];

  return (
    <div>
      <div className="sticky-toolbar">
        <div>
          <div className="row" style={{ gap: 8 }}>
            <strong style={{ fontSize: 16 }}>审核配置管理</strong>
            {isDirty && (
              <span className="badge badge-warn">
                <span className="dirty-dot" style={{ marginRight: 5 }} />
                有未保存更改
              </span>
            )}
          </div>
          <div className="hint" style={{ marginTop: 2 }}>
            所有规则与配置统一持久化在 Cloudflare D1
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {isDirty && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={resetUnsaved}
              disabled={saving}
            >
              <RotateCcw size={13} /> 放弃更改
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={save}
            disabled={saving}
          >
            <Save size={14} />
            {saving ? "保存中..." : "保存配置"}
          </button>
        </div>
      </div>

      {msg && (
        <div className={`alert ${msg.type === "ok" ? "alert-ok" : "alert-err"}`}>
          {msg.text}
        </div>
      )}

      <div className="tabs-scroll" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`tab-btn ${tab === t.key ? "active" : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {tab === "scope" && (
        <div className="card">
          <h2>总开关与群聊监控范围</h2>
          <ToggleRow
            checked={config.enabled}
            onChange={(v) => update((d) => (d.enabled = v))}
            title="启用 AI 群消息审核总开关"
            hint="关闭后将暂停对全部群聊执行审核，仅保留 /audit 管理指令响应。"
          />
          <ToggleRow
            checked={config.scope.audit_all_groups}
            onChange={(v) => update((d) => (d.scope.audit_all_groups = v))}
            title="审核所有已接入的 QQ 群"
            hint="开启后监控全部群聊（下方忽略列表中的群除外）；关闭时仅监控指定群列表。"
          />
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="field">
              <label>监控群列表 (group_openid)</label>
              <OpenIdMultiSelect
                values={config.scope.monitored_group_ids}
                onChange={(next) =>
                  update((d) => (d.scope.monitored_group_ids = next))
                }
                entities={entities}
                allowedTypes={["group"]}
                placeholder="下拉选择历史 QQ 群，或输入 group_openid 回车添加"
                emptyHint="暂无历史群聊记录，在群内发一条消息或 /audit id 后即自动收录"
              />
            </div>
            <div className="field">
              <label>忽略群列表 (group_openid，优先级最高)</label>
              <OpenIdMultiSelect
                values={config.scope.ignored_group_ids}
                onChange={(next) =>
                  update((d) => (d.scope.ignored_group_ids = next))
                }
                entities={entities}
                allowedTypes={["group"]}
                placeholder="下拉选择需要忽略的 QQ 群，或手动输入 group_openid"
                emptyHint="暂无历史群聊记录，收到群消息后将自动出现在此列表"
              />
            </div>
          </div>
        </div>
      )}

      {tab === "schedule" && (
        <div className="card">
          <h2>分时段审核限制</h2>
          <ToggleRow
            checked={config.schedule.enabled}
            onChange={(v) => update((d) => (d.schedule.enabled = v))}
            title="启用分时段审核控制"
            hint="关闭时全天 24 小时执行 AI 审核；开启后仅在下方时段内调用 LLM。"
          />
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="field">
              <label>
                允许 AI 审核的时间段（每行一条，支持跨午夜如 22:00-08:00）
              </label>
              <LineListTextarea
                values={config.schedule.active_ranges}
                onChange={(next) =>
                  update((d) => (d.schedule.active_ranges = next))
                }
                placeholder={"22:00-08:00\n12:00-14:00"}
              />
              <div className="hint">
                支持多条时间段，跨午夜时段次日凌晨会自动按起始日星期校验。
              </div>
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
                <label>生效星期（全部不选表示每天生效）</label>
                <div className="chip-group">
                  {WEEKDAY_LABELS.map((w) => {
                    const active = config.schedule.active_weekdays.includes(
                      w.day
                    );
                    return (
                      <button
                        key={w.day}
                        type="button"
                        className={`chip-btn ${active ? "active" : ""}`}
                        onClick={() => toggleWeekday(w.day)}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                  {config.schedule.active_weekdays.length > 0 && (
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() =>
                        update((d) => (d.schedule.active_weekdays = []))
                      }
                    >
                      清空（每天）
                    </button>
                  )}
                </div>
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
                <label>API Key（已保存密钥脱敏显示，未改则保留原值）</label>
                <input
                  type="password"
                  className="input"
                  value={config.llm.primary.api_key}
                  onChange={(e) =>
                    update((d) => (d.llm.primary.api_key = e.target.value))
                  }
                  placeholder="sk-..."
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
              <h2>备用 LLM 提供商</h2>
              <ToggleRow
                checked={config.llm.fallback.enabled}
                onChange={(v) => update((d) => (d.llm.fallback.enabled = v))}
                title="启用备用 LLM 自动降级"
                hint="主模型超时或接口报错时自动切换备用模型重审。"
              />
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
            <div className="grid-2" style={{ marginBottom: 14 }}>
              <ToggleRow
                checked={config.llm.audit_image}
                onChange={(v) => update((d) => (d.llm.audit_image = v))}
                title="审核图片内容（多模态）"
                hint="将群消息附件图片随文本一同送审，需模型支持视觉理解。"
              />
              <ToggleRow
                checked={config.llm.inline_image_base64}
                onChange={(v) => update((d) => (d.llm.inline_image_base64 = v))}
                title="Worker 转 Base64 送审图片"
                hint="由 Worker 拉取腾讯图床转 Base64 后发送，防止海外模型访问超时。"
              />
            </div>

            <div className="grid-3" style={{ marginBottom: 14 }}>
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
                      (d) =>
                        (d.llm.audit_context_count = Number(e.target.value))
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
                      (d) =>
                        (d.llm.llm_timeout_seconds = Number(e.target.value))
                    )
                  }
                />
              </div>
              <div className="field">
                <label>采样温度（越低越稳定，推荐 0.1）</label>
                <div className="range-row">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.1}
                    value={config.llm.temperature}
                    onChange={(e) =>
                      update((d) => (d.llm.temperature = Number(e.target.value)))
                    }
                  />
                  <span className="range-value mono">
                    {config.llm.temperature.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 14 }}>
              <div className="field">
                <label>失败自动重试次数 (0~5，推荐 2)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  className="input"
                  value={config.llm.max_retries}
                  onChange={(e) =>
                    update(
                      (d) => (d.llm.max_retries = Number(e.target.value))
                    )
                  }
                />
                <div className="hint">
                  遇超时、网络抖动、HTTP 429/5xx 或无效 JSON 时自动重试；401/403/404 等配置错误不重试直接快速失败或降级。
                </div>
              </div>
              <div className="field">
                <label>重试基础间隔 (100~10000 毫秒)</label>
                <input
                  type="number"
                  min={100}
                  max={10000}
                  step={100}
                  className="input"
                  value={config.llm.retry_delay_ms}
                  onChange={(e) =>
                    update(
                      (d) => (d.llm.retry_delay_ms = Number(e.target.value))
                    )
                  }
                />
                <div className="hint">
                  按指数退避递增（如 1000ms → 2000ms，上限 8000ms），若上游返回 Retry-After 响应头则优先遵循。
                </div>
              </div>
            </div>

            <div className="field">
              <label>额外补充给 LLM 的审核提示（本群专属群规 / 豁免语境）</label>
              <textarea
                className="textarea"
                value={config.llm.extra_system_prompt}
                onChange={(e) =>
                  update((d) => (d.llm.extra_system_prompt = e.target.value))
                }
                placeholder="例如：允许分享 GitHub / 技术博客链接，严禁一切代练、卖号和加群推广。"
              />
            </div>
            <div className="field">
              <label>完全自定义系统提示词（高级，留空使用内置专业提示词）</label>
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
            <div className="section-desc">
              独立控制每类违规的检测开关、处置动作、禁言时长（1~43200 分钟）与给
              LLM 的判定标准。
            </div>
            {Object.entries(config.categories).map(([key, item]) => (
              <div className="cat-box" key={key}>
                <div className="cat-header">
                  <label className="switch-compact">
                    <span className="switch-control">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(e) =>
                          update(
                            (d) =>
                              (d.categories[key].enabled = e.target.checked)
                          )
                        }
                      />
                      <span className="switch-track" />
                    </span>
                    <div>
                      <strong>{PRESET_LABELS[key] ?? key}</strong>
                      <div className="hint mono" style={{ marginTop: 0 }}>
                        {key}
                      </div>
                    </div>
                  </label>
                  <div className="cat-controls">
                    <select
                      className="select"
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
                    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      <input
                        type="number"
                        min={1}
                        max={43200}
                        className="input"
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
                      <span className="hint" style={{ whiteSpace: "nowrap" }}>
                        分钟
                      </span>
                    </div>
                  </div>
                </div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 62 }}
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
            <div className="row" style={{ marginBottom: 14 }}>
              <h2 style={{ margin: 0 }}>自定义违规分类</h2>
              <div className="spacer" />
              <button
                type="button"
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
              <div className="hint">
                暂无自定义分类，可点击右上角添加群专属违规规则。
              </div>
            ) : (
              config.custom_categories.map((cat, idx) => (
                <div className="cat-box" key={idx}>
                  <div className="cat-header">
                    <label className="switch-compact">
                      <span className="switch-control">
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
                        <span className="switch-track" />
                      </span>
                      <strong>启用规则 #{idx + 1}</strong>
                    </label>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        update((d) => d.custom_categories.splice(idx, 1))
                      }
                    >
                      <Trash2 size={14} /> 删除
                    </button>
                  </div>
                  <div className="custom-cat-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>英文标识 (key)</label>
                      <input
                        className="input mono"
                        value={cat.key}
                        onChange={(e) =>
                          update(
                            (d) =>
                              (d.custom_categories[idx].key = e.target.value)
                          )
                        }
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>分类名称</label>
                      <input
                        className="input"
                        value={cat.name}
                        onChange={(e) =>
                          update(
                            (d) =>
                              (d.custom_categories[idx].name = e.target.value)
                          )
                        }
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>处置动作</label>
                      <select
                        className="select"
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
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>禁言(分钟)</label>
                      <input
                        type="number"
                        min={1}
                        max={43200}
                        className="input"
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
                    </div>
                  </div>
                  <div className="field" style={{ marginTop: 10 }}>
                    <label>给 LLM 的判定说明</label>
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
            <div className="grid-2" style={{ marginBottom: 14 }}>
              <ToggleRow
                checked={config.moderation_policy.enable_recall}
                onChange={(v) =>
                  update((d) => (d.moderation_policy.enable_recall = v))
                }
                title="允许自动撤回违规消息"
                hint="需要机器人在目标 QQ 群具备管理员身份及撤回权限。"
              />
              <ToggleRow
                checked={config.moderation_policy.enable_mute}
                onChange={(v) =>
                  update((d) => (d.moderation_policy.enable_mute = v))
                }
                title="允许自动禁言违规成员"
                hint="关闭后即使分类策略为禁言，也仅撤回或提醒。"
              />
              <ToggleRow
                checked={config.moderation_policy.notify_in_group}
                onChange={(v) =>
                  update((d) => (d.moderation_policy.notify_in_group = v))
                }
                title="群内发送违规提醒"
                hint="处置普通成员违规后在群内回复提示（群管保护分支不发送）。"
              />
              <ToggleRow
                checked={config.moderation_policy.notify_include_at}
                onChange={(v) =>
                  update((d) => (d.moderation_policy.notify_include_at = v))
                }
                title="群内提醒 @ 违规发送者"
                hint="在提醒消息开头附带 @发送者 提示。"
              />
            </div>

            <div className="grid-3" style={{ marginBottom: 14 }}>
              <div className="field">
                <label>违规判定置信度阈值</label>
                <div className="range-row">
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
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
                  <span className="range-value mono">
                    {config.moderation_policy.confidence_threshold.toFixed(2)}
                  </span>
                </div>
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
                <label>提醒延时自动撤回（秒，0=不撤回）</label>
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
                  原生 Cron 每分钟触发（建议设 15~55 秒），外部 Cron 可设 15~90 秒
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
                style={{ minHeight: 68 }}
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
                  支持固定 QQ 群（<code>group_openid</code>）或 QQ 私聊（
                  <code>user_openid</code>）；发送 <code>/audit id</code> 即可获取。
                </div>
              </div>
              <div className="spacer" />
              <button
                type="button"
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
              <div className="hint">暂未配置固定 QQ 审计推送会话。</div>
            ) : (
              config.moderation_policy.admin_notify_targets.map((t, idx) => (
                <div className="target-row" key={idx}>
                  <select
                    className="select"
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
                  <OpenIdSingleSelect
                    value={t.openid}
                    onChange={(next) =>
                      update(
                        (d) =>
                          (d.moderation_policy.admin_notify_targets[idx].openid =
                            next)
                      )
                    }
                    onSelectEntity={(entity) => {
                      const autoLabel = getEntityDisplayName(entity);
                      update((d) => {
                        d.moderation_policy.admin_notify_targets[idx].openid =
                          entity.openid;
                        if (
                          autoLabel &&
                          !d.moderation_policy.admin_notify_targets[idx].label.trim()
                        ) {
                          d.moderation_policy.admin_notify_targets[idx].label =
                            autoLabel;
                        }
                      });
                    }}
                    entities={entities}
                    allowedTypes={
                      t.type === "group" ? ["group"] : ["c2c_user"]
                    }
                    placeholder={
                      t.type === "group"
                        ? "下拉选择或填写 group_openid"
                        : "下拉选择或填写 user_openid"
                    }
                  />
                  <input
                    className="input"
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
                    type="button"
                    className="btn btn-danger btn-sm mobile-full-btn"
                    onClick={() =>
                      update((d) =>
                        d.moderation_policy.admin_notify_targets.splice(idx, 1)
                      )
                    }
                  >
                    <Trash2 size={14} /> 删除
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
            <div className="grid-2" style={{ marginBottom: 14 }}>
              <ToggleRow
                checked={config.whitelist_and_filter.exempt_bot_admins}
                onChange={(v) =>
                  update((d) => (d.whitelist_and_filter.exempt_bot_admins = v))
                }
                title="豁免机器人管理员"
                hint="不审核在下方管理员列表或 ADMIN_OPENIDS 中的用户。"
              />
              <ToggleRow
                checked={config.whitelist_and_filter.exempt_group_admins}
                onChange={(v) =>
                  update((d) => (d.whitelist_and_filter.exempt_group_admins = v))
                }
                title="豁免 QQ 群主与群管理员"
                hint="关闭后仍会检测其消息，但命中后仅记录告警、不调用撤回/禁言接口。"
              />
              <ToggleRow
                checked={config.whitelist_and_filter.skip_commands}
                onChange={(v) =>
                  update((d) => (d.whitelist_and_filter.skip_commands = v))
                }
                title="跳过 `/` 开头指令消息"
                hint="避免误审其他机器人指令（黑名单用户除外）。"
              />
              <ToggleRow
                checked={config.whitelist_and_filter.ignore_pure_emoji_face}
                onChange={(v) =>
                  update(
                    (d) => (d.whitelist_and_filter.ignore_pure_emoji_face = v)
                  )
                }
                title="跳过纯表情消息"
                hint="无文本无图片的纯表情发言不送审。"
              />
            </div>

            <div className="grid-2">
              <div className="field">
                <label>机器人管理员 OpenID（拥有 /audit 权限）</label>
                <OpenIdMultiSelect
                  values={config.whitelist_and_filter.bot_admins}
                  onChange={(next) =>
                    update((d) => (d.whitelist_and_filter.bot_admins = next))
                  }
                  entities={entities}
                  allowedTypes={["c2c_user", "group_member"]}
                  placeholder="下拉选择私聊/群成员，或手动输入 OpenID"
                />
              </div>
              <div className="field">
                <label>白名单用户 member_openid</label>
                <OpenIdMultiSelect
                  values={config.whitelist_and_filter.whitelist_users}
                  onChange={(next) =>
                    update(
                      (d) => (d.whitelist_and_filter.whitelist_users = next)
                    )
                  }
                  entities={entities}
                  allowedTypes={["group_member", "c2c_user"]}
                  placeholder="下拉选择历史成员，或手动输入 member_openid"
                />
              </div>
              <div className="field">
                <label>
                  重点监控黑名单 member_openid（穿透时段、白名单与长度限制）
                </label>
                <OpenIdMultiSelect
                  values={config.whitelist_and_filter.blacklist_users}
                  onChange={(next) =>
                    update(
                      (d) => (d.whitelist_and_filter.blacklist_users = next)
                    )
                  }
                  entities={entities}
                  allowedTypes={["group_member", "c2c_user"]}
                  placeholder="下拉选择历史成员，或手动输入 member_openid"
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
            <div className="grid-2" style={{ marginBottom: 14 }}>
              <div className="field">
                <label>本地直拦敏感词（每行一条，支持普通词或 re:正则）</label>
                <LineListTextarea
                  values={config.whitelist_and_filter.keyword_blocklist}
                  onChange={(next) =>
                    update(
                      (d) => (d.whitelist_and_filter.keyword_blocklist = next)
                    )
                  }
                  placeholder={"每行一条敏感词或正则，例如：\n加V领福利\nre:代刷|低价充值"}
                />
              </div>
              <div className="field">
                <label>本地直放安全词（纯文本整条精确匹配，每行一条）</label>
                <LineListTextarea
                  values={config.whitelist_and_filter.keyword_allowlist}
                  onChange={(next) =>
                    update(
                      (d) => (d.whitelist_and_filter.keyword_allowlist = next)
                    )
                  }
                  placeholder={"每行一条安全词，例如：\n早安\n收到"}
                />
              </div>
            </div>
            <div className="grid-3">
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
            <ToggleRow
              checked={config.escalation.enabled}
              onChange={(v) => update((d) => (d.escalation.enabled = v))}
              title="启用累犯升级惩罚"
              hint="基于 D1 违规日志统计时间窗口内的累计违规次数，自动升级为禁言。"
            />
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
            <ToggleRow
              checked={config.qq_official_api.debug_log}
              onChange={(v) =>
                update((d) => (d.qq_official_api.debug_log = v))
              }
              title="输出详细审核调试日志"
              hint="在 Cloudflare Workers Logs 中打印送审详情与 QQ API 调用结果。"
            />
          </div>
        </div>
      )}
      {tab === "contacts" && (
        <ContactsPanel
          entities={entities}
          loading={entitiesLoading}
          onRefresh={onRefreshEntities}
        />
      )}
    </div>
  );
}
