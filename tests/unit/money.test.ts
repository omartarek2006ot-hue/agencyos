import { describe, expect, it } from "vitest";
import { formatMoney, isValidAmount, percent, sum, toDbAmount, toDecimal } from "@/lib/money";

describe("money", () => {
  it("adds without floating-point drift", () => {
    expect(0.1 + 0.2).not.toBe(0.3); // the problem we avoid
    expect(sum(["0.1", "0.2"]).toFixed(2)).toBe("0.30");
    expect(sum(Array(10).fill("0.10")).toString()).toBe("1");
  });

  it("keeps precision for large NUMERIC values", () => {
    expect(sum(["99999999999999.99", "0.01"]).toFixed(2)).toBe("100000000000000.00");
  });

  it("treats null/empty as zero and rejects garbage", () => {
    expect(toDecimal(null).isZero()).toBe(true);
    expect(toDecimal("").isZero()).toBe(true);
    expect(() => toDecimal("abc")).toThrow();
    expect(() => toDecimal(Number.NaN)).toThrow();
  });

  it("rounds half-up to the database scale", () => {
    expect(toDbAmount("2.345")).toBe("2.35");
    expect(toDbAmount("2.344")).toBe("2.34");
    expect(toDbAmount("8333.325")).toBe("8333.33");
  });

  it("validates user-entered amounts", () => {
    expect(isValidAmount("1500")).toBe(true);
    expect(isValidAmount("1500.50")).toBe(true);
    expect(isValidAmount("1500.505")).toBe(false);
    expect(isValidAmount("-5")).toBe(false);
    expect(isValidAmount("-5", { allowNegative: true })).toBe(true);
    expect(isValidAmount("1e5")).toBe(false);
  });

  it("formats currency for display", () => {
    expect(formatMoney("125000.5", "EGP")).toBe("EGP 125,000.50");
    expect(formatMoney("1250000", "USD", { compact: true })).toBe("USD 1.3M");
    expect(formatMoney("123456789012345678.91", "EGP")).toBe("EGP 123,456,789,012,345,678.91");
  });

  it("returns N/A for zero denominators", () => {
    expect(percent("10", "0")).toBe("N/A");
    expect(percent("1", "3")).toBe("33.3%");
  });
});
