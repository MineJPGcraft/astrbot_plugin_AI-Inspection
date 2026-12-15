import React, { useEffect, useState } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

type PurgePreset = "1h" | "24h" | "7d" | "30d" | "custom" | "all";

const PRESETS: Array<{
  key: PurgePreset;
  label: string;
  ms?: number;
}> = [
  { key: "1h", label: "1 小时前", ms: 60 * 60 * 1000 },
  { key: "24h", label: "24 小时前", ms: 24 * 60 * 60 * 1000 },
  { key: "7d", label: "7 天前", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "30 天前", ms: 30 * 24 * 60 * 60 * 1000 },
  { key: "custom", label: "指定时间之前" },
  { key: "all", label: "全部清空" },
];

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

export interface PurgeModalProps {
  open: boolean;
  title: string;
  description: string;
  timeFieldLabel?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (range: { all: boolean; before_ms?: number }) => Promise<void>;
  children?: React.ReactNode;
}

export function PurgeModal({
  open,
  title,
  description,
  timeFieldLabel = "记录时间",
  busy = false,
  onClose,
  onConfirm,
  children,
}: PurgeModalProps) {
  const [preset, setPreset] = useState<PurgePreset>("7d");
  const [customTime, setCustomTime] = useState(() =>
    toDatetimeLocalValue(Date.now() - 24 * 60 * 60 * 1000)
  );
  const [localErr, setLocalErr] = useState("");

  useEffect(() => {
    if (!open) return;
    setLocalErr("");
    setCustomTime(toDatetimeLocalValue(Date.now() - 24 * 60 * 60 * 1000));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const computeRange = ():
    | { ok: true; all: boolean; before_ms?: number; summary: string }
    | { ok: false; error: string } => {
    if (preset === "all") {
      return { ok: true, all: true, summary: "全部历史记录" };
    }
    if (preset === "custom") {
      const parsed = Date.parse(customTime);
      if (!customTime || !Number.isFinite(parsed) || parsed <= 0) {
        return { ok: false, error: "请选择有效的截止日期和时间" };
      }
      return {
        ok: true,
        all: false,
        before_ms: parsed,
        summary: `${new Date(parsed).toLocaleString("zh-CN", { hour12: false })} 之前的记录`,
      };
    }
    const found = PRESETS.find((p) => p.key === preset);
    const cutoff = Date.now() - (found?.ms ?? 7 * 24 * 60 * 60 * 1000);
    return {
      ok: true,
      all: false,
      before_ms: cutoff,
      summary: `${found?.label ?? ""}（${new Date(cutoff).toLocaleString("zh-CN", { hour12: false })} 之前）的记录`,
    };
  };

  const previewRange = computeRange();

  const handleConfirm = async () => {
    setLocalErr("");
    const computed = computeRange();
    if (!computed.ok) {
      setLocalErr(computed.error);
      return;
    }
    await onConfirm({ all: computed.all, before_ms: computed.before_ms });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h3 style={{ margin: 0 }}>{title}</h3>
            <div className="hint" style={{ marginTop: 3 }}>
              {description}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            disabled={busy}
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <label>清理时间范围（按{timeFieldLabel}）</label>
            <div className="chip-group">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  disabled={busy}
                  className={`chip-btn ${
                    preset === p.key
                      ? p.key === "all"
                        ? "active-danger"
                        : "active"
                      : ""
                  }`}
                  onClick={() => {
                    setPreset(p.key);
                    setLocalErr("");
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {preset === "custom" && (
            <div className="field">
              <label>选择截止时间（将清理早于此时间的记录）</label>
              <input
                type="datetime-local"
                className="input mono"
                value={customTime}
                disabled={busy}
                onChange={(e) => setCustomTime(e.target.value)}
              />
            </div>
          )}

          {children}

          {localErr && <div className="alert alert-err">{localErr}</div>}

          <div className="modal-warning">
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              即将永久删除
              <strong>
                {" "}
                {previewRange.ok ? previewRange.summary : "所选范围"}{" "}
              </strong>
              ，操作直接作用于 Cloudflare D1 且不可恢复。
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger-solid"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            <Trash2 size={14} />
            {busy ? "清理中..." : "确认清理"}
          </button>
        </div>
      </div>
    </div>
  );
}
