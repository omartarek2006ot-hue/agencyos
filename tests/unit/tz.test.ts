import { describe, expect, it } from "vitest";
import { formatInTz, isoDateInTz, minutesInTz, timeInTz, todayInTz, zonedToUtc } from "@/lib/tz";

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

describe("zonedToUtc / minutesInTz / timeInTz", () => {
  it("converts Cairo wall-clock time (UTC+2 in winter) to UTC", () => {
    expect(zonedToUtc("2026-12-19", "09:30", "Africa/Cairo").toISOString()).toBe("2026-12-19T07:30:00.000Z");
  });
  it("uses the summer offset when DST applies (Cairo UTC+3 in July)", () => {
    expect(zonedToUtc("2026-07-15", "09:30", "Africa/Cairo").toISOString()).toBe("2026-07-15T06:30:00.000Z");
  });
  it("handles a time inside a spring-forward gap (New York, 8 Mar 2026 02:30)", () => {
    const d = zonedToUtc("2026-03-08", "02:30", "America/New_York");
    expect(d.toISOString()).toBe("2026-03-08T07:30:00.000Z"); // 03:30 EDT
  });
  it("converts midnight across the date line", () => {
    expect(zonedToUtc("2026-01-01", "00:00", "Asia/Tokyo").toISOString()).toBe("2025-12-31T15:00:00.000Z");
  });
  it("round-trips through minutesInTz and timeInTz", () => {
    const d = zonedToUtc("2026-12-19", "17:45", "Africa/Cairo");
    expect(minutesInTz(d, "Africa/Cairo")).toBe(17 * 60 + 45);
    expect(timeInTz(d, "Africa/Cairo")).toBe("17:45");
    expect(isoDateInTz(d, "Africa/Cairo")).toBe("2026-12-19");
  });
});
