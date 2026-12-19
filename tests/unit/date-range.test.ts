import { describe, expect, it } from "vitest";
import { resolveDateRange } from "@/lib/date-range";

const today = new Date(2026, 11, 19); // 19 Dec 2026

describe("resolveDateRange", () => {
  it("defaults to the last 30 days", () => {
    expect(resolveDateRange({}, today)).toMatchObject({ from: "2026-11-20", to: "2026-12-19", preset: "30d" });
  });
  it("resolves presets", () => {
    expect(resolveDateRange({ range: "mtd" }, today)).toMatchObject({ from: "2026-12-01", to: "2026-12-19" });
    expect(resolveDateRange({ range: "last_month" }, today)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(resolveDateRange({ range: "ytd" }, today)).toMatchObject({ from: "2026-01-01", to: "2026-12-19" });
    expect(resolveDateRange({ range: "qtd" }, today)).toMatchObject({ from: "2026-10-01", to: "2026-12-19" });
  });
  it("accepts a valid custom range", () => {
    expect(resolveDateRange({ range: "custom", from: "2026-01-05", to: "2026-02-01" }, today)).toMatchObject({
      from: "2026-01-05", to: "2026-02-01", preset: "custom",
    });
  });
  it("rejects inverted, malformed or excessive custom ranges", () => {
    expect(resolveDateRange({ range: "custom", from: "2026-03-01", to: "2026-02-01" }, today).preset).toBe("30d");
    expect(resolveDateRange({ range: "custom", from: "nope", to: "2026-02-01" }, today).preset).toBe("30d");
    expect(resolveDateRange({ range: "custom", from: "2000-01-01", to: "2026-02-01" }, today).preset).toBe("30d");
    expect(resolveDateRange({ range: "'; drop table" }, today).preset).toBe("30d");
  });
});

describe("resolveDateRange (finance)", () => {
  it("supports the last-12-months preset and a custom fallback", () => {
    expect(resolveDateRange({ range: "12m" }, today)).toMatchObject({ from: "2026-01-01", to: "2026-12-19" });
    expect(resolveDateRange({}, today, "12m")).toMatchObject({ preset: "12m", from: "2026-01-01" });
    expect(resolveDateRange({ range: "custom", from: "bad" }, today, "ytd")).toMatchObject({ preset: "ytd" });
  });
});
