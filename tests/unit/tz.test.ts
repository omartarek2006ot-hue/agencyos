import { describe, expect, it } from "vitest";
import { formatInTz, isoDateInTz, todayInTz } from "@/lib/tz";

describe("time zones", () => {
  // 22:30 UTC on 31 Dec is already 1 Jan in Cairo (UTC+2).
  const instant = new Date("2026-12-31T22:30:00Z");
  it("computes the calendar date in the org time zone", () => {
    expect(isoDateInTz(instant, "UTC")).toBe("2026-12-31");
    expect(isoDateInTz(instant, "Africa/Cairo")).toBe("2027-01-01");
  });
  it("builds 'today' for range math", () => {
    const d = todayInTz("Africa/Cairo", instant);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2027, 0, 1]);
  });
  it("formats times in the org time zone", () => {
    expect(formatInTz(instant, "Africa/Cairo", "time")).toBe("00:30");
    expect(formatInTz(instant, "UTC", "time")).toBe("22:30");
  });
});
