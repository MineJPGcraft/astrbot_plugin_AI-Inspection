import { useMemo, useState } from "react";
import { FlaskConical, Lock, Unlock } from "lucide-react";
import { api, type QQEntityRow } from "../api";
import {
  findEntityByOpenid,
  getMembershipInGroup,
  OpenIdSingleSelect,
  ROLE_LABELS,
} from "./OpenIdPicker";

const MUTE_PRESETS: Array<{ label: string; minutes: number }> = [
  { label: "10 分钟", minutes: 10 },
  { label: "30 分钟", minutes: 30 },
  { label: "1 小时", minutes: 60 },
  { label: "12 小时", minutes: 720 },
  { label: "1 天", minutes: 1440 },
  { label: "7 天", minutes: 10080 },
  { label: "30 天", minutes: 43200 },
];

function formatDurationHuman(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) return "无效时长";
  const total = Math.trunc(minutes);
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (mins > 0) parts.push(`${mins} 分钟`);
  return parts.join(" ") || `${total} 分钟`;
}

export function TesterView({ entities }: { entities: QQEntityRow[] }) {
  const [text, setText] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [senderName, setSenderName] = useState("测试成员");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<Awaited<
    ReturnType<typeof api.testModeration>
  > | null>(null);
  const [testErr, setTestErr] = useState("");

  // Manual mute state
  const [muteGroup, setMuteGroup] = useState("");
  const [muteMember, setMuteMember] = useState("");
  const [muteMinutes, setMuteMinutes] = useState(10);
  const [muting, setMuting] = useState(false);
  const [muteMsg, setMuteMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Manual unmute state
  const [unmuteGroup, setUnmuteGroup] = useState("");
  const [unmuteMember, setUnmuteMember] = useState("");
  const [unmuting, setUnmuting] = useState(false);
  const [unmuteMsg, setUnmuteMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const selectedMuteRole = useMemo(() => {
    const memberEntity = findEntityByOpenid(entities, muteMember, [
      "group_member",
    ]);
    return getMembershipInGroup(memberEntity, muteGroup)?.role ?? "";
  }, [entities, muteGroup, muteMember]);

  const selectedUnmuteRole = useMemo(() => {
    const memberEntity = findEntityByOpenid(entities, unmuteMember, [
      "group_member",
    ]);
    return getMembershipInGroup(memberEntity, unmuteGroup)?.role ?? "";
  }, [entities, unmuteGroup, unmuteMember]);

  const validMuteMinutes =
    Number.isFinite(muteMinutes) && muteMinutes >= 1 && muteMinutes <= 43200;

  const runTest = async () => {
    setTesting(true);
    setTestErr("");
    setResult(null);
    try {
      const res = await api.testModeration({
        text,
        image_urls: imageUrl.trim() ? [imageUrl.trim()] : [],
        sender_name: senderName,
      });
      setResult(res);
    } catch (e) {
      setTestErr(e instanceof Error ? e.message : "测试失败");
    } finally {
      setTesting(false);
    }
  };

  const runMute = async () => {
    setMuting(true);
    setMuteMsg(null);
    try {
      const minutes = Math.trunc(muteMinutes);
      await api.muteMember(muteGroup.trim(), muteMember.trim(), minutes);
      setMuteMsg({
        type: "ok",
        text: `已向 QQ 开放平台发送禁言请求（时长：${formatDurationHuman(minutes)}）。`,
      });
    } catch (e) {
      setMuteMsg({
        type: "err",
        text: e instanceof Error ? e.message : "禁言失败",
      });
    } finally {
      setMuting(false);
    }
  };

  const runUnmute = async () => {
    setUnmuting(true);
    setUnmuteMsg(null);
    try {
      await api.unmuteMember(unmuteGroup.trim(), unmuteMember.trim());
      setUnmuteMsg({ type: "ok", text: "已向 QQ 开放平台发送解禁请求。" });
    } catch (e) {
      setUnmuteMsg({
        type: "err",
        text: e instanceof Error ? e.message : "解禁失败",
      });
    } finally {
      setUnmuting(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>在线测试与快捷禁言 / 解禁</h1>
          <div className="page-sub">
            模拟审核消息验证敏感词与 AI 判定，或远程禁言 / 解除指定 QQ 群成员禁言
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>手动禁言 QQ 群成员</h2>
          <div className="section-desc">
            调用 QQ 官方群禁言接口，支持指定 1 ~ 43200 分钟（最长 30 天）
          </div>
          {muteMsg && (
            <div
              className={`alert ${muteMsg.type === "ok" ? "alert-ok" : "alert-err"}`}
            >
              {muteMsg.text}
            </div>
          )}
          <div className="field">
            <label>群 group_openid</label>
            <OpenIdSingleSelect
              value={muteGroup}
              onChange={setMuteGroup}
              entities={entities}
              allowedTypes={["group"]}
              placeholder="下拉选择 QQ 群，或输入 group_openid"
            />
          </div>
          <div className="field">
            <label>成员 member_openid</label>
            <OpenIdSingleSelect
              value={muteMember}
              onChange={setMuteMember}
              onSelectEntity={(entity) => {
                if (!muteGroup.trim() && entity.last_group_openid) {
                  setMuteGroup(entity.last_group_openid);
                }
              }}
              entities={entities}
              allowedTypes={["group_member"]}
              preferGroupOpenid={muteGroup.trim() || undefined}
              placeholder="下拉选择群成员，或输入 member_openid"
            />
          </div>
          <div className="field">
            <label>
              禁言时长（分钟，1 ~ 43200）
              {validMuteMinutes && (
                <span className="hint" style={{ marginLeft: 8 }}>
                  = {formatDurationHuman(muteMinutes)}
                </span>
              )}
            </label>
            <div className="chip-group" style={{ marginBottom: 8 }}>
              {MUTE_PRESETS.map((p) => (
                <button
                  key={p.minutes}
                  type="button"
                  className={`chip-btn ${muteMinutes === p.minutes ? "active" : ""}`}
                  onClick={() => setMuteMinutes(p.minutes)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={43200}
              className="input mono"
              value={Number.isFinite(muteMinutes) ? muteMinutes : ""}
              onChange={(e) => setMuteMinutes(Number(e.target.value))}
              placeholder="输入分钟数（例如 60）"
            />
          </div>
          {(selectedMuteRole === "owner" || selectedMuteRole === "admin") && (
            <div className="alert alert-err" style={{ marginBottom: 12 }}>
              注意：该成员在当前所选群中为{" "}
              <strong>{ROLE_LABELS[selectedMuteRole]}</strong>，QQ 官方接口无法对群主或群管理员执行禁言。
            </div>
          )}
          <button
            type="button"
            className="btn btn-danger-solid mobile-full-btn"
            onClick={runMute}
            disabled={
              muting ||
              !muteGroup.trim() ||
              !muteMember.trim() ||
              !validMuteMinutes
            }
          >
            <Lock size={14} /> {muting ? "禁言中..." : "立即执行禁言"}
          </button>
        </div>

        <div className="card">
          <h2>手动解除 QQ 群成员禁言</h2>
          <div className="section-desc">
            等同于在群内执行 <code>/audit unmute &lt;member_openid&gt;</code>
          </div>
          {unmuteMsg && (
            <div
              className={`alert ${unmuteMsg.type === "ok" ? "alert-ok" : "alert-err"}`}
            >
              {unmuteMsg.text}
            </div>
          )}
          <div className="field">
            <label>群 group_openid</label>
            <OpenIdSingleSelect
              value={unmuteGroup}
              onChange={setUnmuteGroup}
              entities={entities}
              allowedTypes={["group"]}
              placeholder="下拉选择 QQ 群，或输入 group_openid"
            />
          </div>
          <div className="field">
            <label>成员 member_openid</label>
            <OpenIdSingleSelect
              value={unmuteMember}
              onChange={setUnmuteMember}
              onSelectEntity={(entity) => {
                if (!unmuteGroup.trim() && entity.last_group_openid) {
                  setUnmuteGroup(entity.last_group_openid);
                }
              }}
              entities={entities}
              allowedTypes={["group_member"]}
              preferGroupOpenid={unmuteGroup.trim() || undefined}
              placeholder="下拉选择群成员，或输入 member_openid"
            />
          </div>
          {(selectedUnmuteRole === "owner" || selectedUnmuteRole === "admin") && (
            <div className="alert alert-err" style={{ marginBottom: 12 }}>
              注意：该成员在当前所选群中为{" "}
              <strong>{ROLE_LABELS[selectedUnmuteRole]}</strong>，QQ 官方接口无法对群主或群管理员执行禁言/解禁。
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary mobile-full-btn"
            onClick={runUnmute}
            disabled={unmuting || !unmuteGroup.trim() || !unmuteMember.trim()}
          >
            <Unlock size={14} /> {unmuting ? "解禁中..." : "立即解除禁言"}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>在线审核试运行（不执行撤回/禁言）</h2>
        <div className="grid-2">
          <div className="field">
            <label>模拟发送者昵称</label>
            <input
              className="input"
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
            />
          </div>
          <div className="field">
            <label>可选测试图片 URL</label>
            <input
              className="input"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
            />
          </div>
        </div>
        <div className="field">
          <label>待审核消息文本</label>
          <textarea
            className="textarea"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="输入测试消息，同时校验本地敏感词层与 LLM 审核层..."
          />
        </div>
        <button
          type="button"
          className="btn btn-primary mobile-full-btn"
          onClick={runTest}
          disabled={testing || (!text.trim() && !imageUrl.trim())}
        >
          <FlaskConical size={14} />
          {testing ? "审核中..." : "开始试运行"}
        </button>

        {testErr && (
          <div className="alert alert-err" style={{ marginTop: 14 }}>
            {testErr}
          </div>
        )}

        {result && (
          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="cat-box" style={{ marginBottom: 0 }}>
              <div className="row" style={{ gap: 8 }}>
                <strong>1. 本地敏感词层</strong>
                {result.keyword.matched ? (
                  <span className="badge badge-danger">
                    命中规则 ({result.keyword.rule})
                  </span>
                ) : (
                  <span className="badge badge-ok">未命中</span>
                )}
              </div>
              {result.keyword.decision && (
                <div className="hint" style={{ marginTop: 6 }}>
                  分类：{result.keyword.decision.category_name} · 动作：
                  {result.keyword.decision.action}
                </div>
              )}
            </div>

            <div className="cat-box" style={{ marginBottom: 0 }}>
              <strong>2. AI LLM 审核层（阈值 {result.threshold}）</strong>
              {result.llm_error ? (
                <div className="hint text-danger" style={{ marginTop: 6 }}>
                  {result.llm_error}
                </div>
              ) : result.llm ? (
                <div style={{ marginTop: 8 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <span
                      className={`badge ${result.llm.violated && result.llm.confidence >= result.threshold ? "badge-danger" : "badge-ok"}`}
                    >
                      {result.llm.violated ? "判定违规" : "判定安全"}
                    </span>
                    <span className="mono">
                      {result.llm.category_name} ({result.llm.category_key})
                    </span>
                  </div>
                  <div className="hint" style={{ marginTop: 6 }}>
                    置信度：{result.llm.confidence.toFixed(2)} · 来源：
                    {result.llm.source}
                  </div>
                  <div className="hint" style={{ marginTop: 4 }}>
                    理由：{result.llm.reason}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
