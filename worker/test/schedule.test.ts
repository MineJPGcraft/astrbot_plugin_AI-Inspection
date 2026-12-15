import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config/defaults";
import {
  evaluateSchedule,
  MODE_DISABLED,
  MODE_FULL,
  MODE_KEYWORD_ONLY,
  parseTimeRange,
} from "../src/moderation/schedule";

describe("Schedule evaluation", () => {
  it("parses standard and full-width ranges", () => {
    expect(parseTimeRange("22:00-08:00")).toEqual([22 * 60, 8 * 60]);
    expect(parseTimeRange("09：30～18：00")).toEqual([9 * 60 + 30, 18 * 60]);
    expect(parseTimeRange("invalid")).toBeNull();
  });

  it("handles cross-midnight range with weekday restriction accurately", () => {
    const cfg = createDefaultConfig();
    cfg.schedule.enabled = true;
    cfg.schedule.active_ranges = ["22:00-08:00"];
    cfg.schedule.active_weekdays = [1]; // Monday only
    cfg.schedule.timezone_offset_hours = 8;
    cfg.schedule.off_hours_mode = "keyword_only";

    // Monday 23:00 UTC+8 -> active (Monday evening)
    const mon23 = Date.parse("2026-12-14T23:00:00+08:00");
    expect(evaluateSchedule(cfg, mon23).mode).toBe(MODE_FULL);

    // Tuesday 02:00 UTC+8 -> STILL active (overnight tail of Monday 22:00-08:00!)
    const tue02 = Date.parse("2026-12-15T02:00:00+08:00");
    expect(evaluateSchedule(cfg, tue02).mode).toBe(MODE_FULL);

    // Tuesday 23:00 UTC+8 -> NOT active (Tuesday is not in active_weekdays)
    const tue23 = Date.parse("2026-12-15T23:00:00+08:00");
    expect(evaluateSchedule(cfg, tue23).mode).toBe(MODE_KEYWORD_ONLY);

    // Switch off_hours_mode to disable_all
    cfg.schedule.off_hours_mode = "disable_all";
    expect(evaluateSchedule(cfg, tue23).mode).toBe(MODE_DISABLED);
  });
});
