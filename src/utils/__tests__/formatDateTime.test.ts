import { describe, expect, it } from "vitest";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../formatDateTime";

describe("formatDateTime & resource date/time sorting helpers", () => {
  it("resolves primary timestamp preferring updatedAt -> createdAt -> triggerAt", () => {
    expect(getResourceTimestamp(null)).toBe(0);
    expect(getResourceTimestamp(undefined)).toBe(0);
    expect(getResourceTimestamp({ triggerAt: 100 })).toBe(100);
    expect(getResourceTimestamp({ createdAt: 200, triggerAt: 100 })).toBe(200);
    expect(getResourceTimestamp({ updatedAt: 300, createdAt: 200, triggerAt: 100 })).toBe(300);
    expect(getResourceTimestamp({ updatedAt: Number.NaN, createdAt: 200 })).toBe(0);
  });

  it("sorts resources newest-first by date & time with createdAt tie-breaker", () => {
    const items = [
      { id: "oldest", createdAt: 1000, updatedAt: 1000 },
      { id: "updated-newest", createdAt: 1500, updatedAt: 5000 },
      { id: "mid", createdAt: 3000, updatedAt: 3000 },
      { id: "tie-older-create", createdAt: 2000, updatedAt: 4000 },
      { id: "tie-newer-create", createdAt: 2500, updatedAt: 4000 },
    ];
    const sorted = [...items].sort(compareByDateTimeDesc).map((i) => i.id);
    expect(sorted).toEqual([
      "updated-newest",
      "tie-newer-create",
      "tie-older-create",
      "mid",
      "oldest",
    ]);
  });

  it("formats epoch timestamps into concise date + time strings and handles invalid values", () => {
    expect(formatDateTime(null)).toBe("");
    expect(formatDateTime(undefined)).toBe("");
    expect(formatDateTime(0)).toBe("");
    expect(formatDateTime(-50)).toBe("");
    expect(formatDateTime(Number.NaN)).toBe("");

    const nowMs = new Date(2026, 11, 12, 10, 0, 0).getTime();
    const sameYearMs = new Date(2026, 11, 12, 14, 35, 0).getTime();
    const prevYearMs = new Date(2025, 4, 3, 9, 15, 0).getTime();

    const sameYearStr = formatDateTime(sameYearMs, nowMs);
    expect(sameYearStr).toContain("12");
    expect(sameYearStr).toMatch(/35/);
    expect(sameYearStr).not.toContain("2026");

    const prevYearStr = formatDateTime(prevYearMs, nowMs);
    expect(prevYearStr).toContain("2025");
    expect(prevYearStr).toMatch(/15/);
  });
});
