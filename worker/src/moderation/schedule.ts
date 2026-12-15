import type { AppConfig } from "../types";

export const MODE_FULL = "full" as const;
export const MODE_KEYWORD_ONLY = "keyword_only" as const;
export const MODE_DISABLED = "disabled" as const;

export type ScheduleMode =
  | typeof MODE_FULL
  | typeof MODE_KEYWORD_ONLY
  | typeof MODE_DISABLED;

export interface ScheduleStatus {
  schedule_enabled: boolean;
  in_active_window: boolean;
  mode: ScheduleMode;
  summary: string;
}

const RANGE_PATTERN =
  /^\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~～至]\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*$/;

export function parseTimeRange(spec: string): [number, number] | null {
  const match = RANGE_PATTERN.exec(String(spec ?? ""));
  if (!match) return null;

  const sh = Number(match[1]);
  const sm = Number(match[2]);
  const eh = Number(match[3]);
  const em = Number(match[4]);

  if (!(sh >= 0 && sh <= 23 && sm >= 0 && sm <= 59)) return null;
  if (!((eh >= 0 && eh <= 23 && em >= 0 && em <= 59) || (eh === 24 && em === 0))) {
    return null;
  }

  return [sh * 60 + sm, eh * 60 + em];
}

function getIsoWeekday(utcDate: Date): number {
  const day = utcDate.getUTCDay(); // 0=Sun..6=Sat
  return day === 0 ? 7 : day; // 1=Mon..7=Sun
}

function isRangeActive(
  minuteOfDay: number,
  start: number,
  end: number,
  todayWeekday: number,
  yesterdayWeekday: number,
  allowedWeekdays: Set<number>
): boolean {
  const dayOk = (d: number) => allowedWeekdays.size === 0 || allowedWeekdays.has(d);

  if (start === end) {
    return dayOk(todayWeekday);
  }
  if (start < end) {
    return dayOk(todayWeekday) && minuteOfDay >= start && minuteOfDay < end;
  }
  // Cross-midnight range, e.g. 22:00-08:00:
  // Evening part checks today's weekday; post-midnight tail checks yesterday's weekday.
  if (minuteOfDay >= start) {
    return dayOk(todayWeekday);
  }
  if (minuteOfDay < end) {
    return dayOk(yesterdayWeekday);
  }
  return false;
}

export function evaluateSchedule(
  config: AppConfig,
  nowMs = Date.now()
): ScheduleStatus {
  const sched = config.schedule;
  if (!sched.enabled) {
    return {
      schedule_enabled: false,
      in_active_window: true,
      mode: MODE_FULL,
      summary: "全天候 AI 审核",
    };
  }

  const tzOffset = Math.max(-12, Math.min(14, Math.trunc(sched.timezone_offset_hours ?? 8)));
  const shifted = new Date(nowMs + tzOffset * 3600_000);
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const minuteOfDay = hour * 60 + minute;
  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const todayWeekday = getIsoWeekday(shifted);
  const yesterdayWeekday = todayWeekday === 1 ? 7 : todayWeekday - 1;
  const allowedWeekdays = new Set(
    (sched.active_weekdays ?? []).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
  );

  const parsedRanges: Array<[number, number]> = [];
  for (const raw of sched.active_ranges ?? []) {
    const parsed = parseTimeRange(raw);
    if (parsed) parsedRanges.push(parsed);
  }

  const inWindow = parsedRanges.some(([start, end]) =>
    isRangeActive(
      minuteOfDay,
      start,
      end,
      todayWeekday,
      yesterdayWeekday,
      allowedWeekdays
    )
  );

  if (inWindow) {
    return {
      schedule_enabled: true,
      in_active_window: true,
      mode: MODE_FULL,
      summary: `分时段审核中（当前 ${hhmm} 处于 AI 审核时段）`,
    };
  }

  if (sched.off_hours_mode === "disable_all") {
    return {
      schedule_enabled: true,
      in_active_window: false,
      mode: MODE_DISABLED,
      summary: `非审核时段（当前 ${hhmm}，已彻底关闭审核）`,
    };
  }

  return {
    schedule_enabled: true,
    in_active_window: false,
    mode: MODE_KEYWORD_ONLY,
    summary: `非审核时段（当前 ${hhmm}，仅保留本地关键词屏蔽）`,
  };
}
