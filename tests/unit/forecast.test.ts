import { describe, expect, it } from "vitest";
import { addMonths, campaignPacing, forecastSeries, historyWindow } from "@/lib/finance/forecast";

describe("periods", () => {
  it("adds months across years", () => {
    expect(addMonths("2026-11", 2)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", 0)).toBe("2026-12");
  });
  it("uses full months before the current one", () => {
    expect(historyWindow("2026-12-20", 3)).toEqual({ from: "2026-09-01", to: "2026-11-30", periods: ["2026-09", "2026-10", "2026-11"] });
    expect(historyWindow("2028-03-01", 1).to).toBe("2028-02-29");
  });
});

describe("forecastSeries", () => {
  it("extends an exact linear trend with no spread", () => {
    const f = forecastSeries(["100", "200", "300", "400"], { method: "linear_trend", horizon: 2, startPeriod: "2027-01" });
    expect(f.enough).toBe(true);
    expect(f.trendPerMonth).toBe("100.00");
    expect(f.points).toEqual([
      { period: "2027-01", expected: "500.00", lower: "500.00", upper: "500.00" },
      { period: "2027-02", expected: "600.00", lower: "600.00", upper: "600.00" },
    ]);
  });
  it("keeps cents exact (no float drift)", () => {
    const f = forecastSeries(["0.10", "0.20", "0.30"], { method: "average", horizon: 1, startPeriod: "2027-01" });
    expect(f.points[0].expected).toBe("0.20");
    expect(f.historyMean).toBe("0.20");
  });
  it("gives a band from the variation in history", () => {
    const f = forecastSeries(["90", "110", "90", "110"], { method: "average", horizon: 1, startPeriod: "2027-01" });
    // mean 100, sample sd = sqrt(400/3) = 11.547; 1.28 * sd = 14.78
    expect(f.points[0]).toEqual({ period: "2027-01", expected: "100.00", lower: "85.22", upper: "114.78" });
  });
  it("applies the growth adjustment to every month", () => {
    const f = forecastSeries(["100", "100", "100"], { method: "average", horizon: 2, growthPct: "10", startPeriod: "2027-01" });
    expect(f.points.map((p) => p.expected)).toEqual(["110.00", "110.00"]);
  });
  it("never forecasts negative money", () => {
    const f = forecastSeries(["300", "200", "100"], { method: "linear_trend", horizon: 3, startPeriod: "2027-01" });
    expect(f.points.map((p) => p.expected)).toEqual(["0.00", "0.00", "0.00"]);
  });
  it("refuses to forecast from too little or empty history", () => {
    expect(forecastSeries(["100", "200"], { method: "average", horizon: 3, startPeriod: "2027-01" }).enough).toBe(false);
    expect(forecastSeries(["0", "0", "0"], { method: "linear_trend", horizon: 3, startPeriod: "2027-01" }).enough).toBe(false);
  });
});

describe("campaignPacing", () => {
  it("projects end spend from the current daily rate", () => {
    const p = campaignPacing({ start: "2026-12-01", end: "2026-12-30", today: "2026-12-10", spent: "5000", budget: "12000" })!;
    expect(p).toMatchObject({ elapsedPct: "33.3", spentPct: "41.7", projected: "15000.00", projectedPct: "125.0", finished: false, notStarted: false });
  });
  it("handles missing dates, no budget and future campaigns", () => {
    expect(campaignPacing({ start: null, end: "2026-12-30", today: "2026-12-10", spent: "1", budget: "1" })).toBeNull();
    const p = campaignPacing({ start: "2027-01-01", end: "2027-01-31", today: "2026-12-10", spent: "0", budget: null })!;
    expect(p).toMatchObject({ notStarted: true, projected: null, spentPct: null, elapsedPct: "0.0" });
  });
});
