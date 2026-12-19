import Decimal from "decimal.js";

/**
 * Money helpers. Monetary values travel as strings (from Postgres NUMERIC) and
 * are handled with decimal.js — never with JavaScript floating-point numbers.
 */
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = string | number | Decimal | null | undefined;

export function toDecimal(value: MoneyInput): Decimal {
  if (value === null || value === undefined || value === "") return new Decimal(0);
  if (value instanceof Decimal) return value;
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Invalid monetary value");
  try {
    return new Decimal(typeof value === "number" ? value.toString() : value.trim());
  } catch {
    throw new Error(`Invalid monetary value: ${String(value)}`);
  }
}

export function sum(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(toDecimal(v)), new Decimal(0));
}

/** Validates a user-entered amount string: up to `scale` decimals, optional sign. */
export function isValidAmount(input: string, { scale = 2, allowNegative = false } = {}): boolean {
  const re = new RegExp(`^${allowNegative ? "-?" : ""}\\d{1,12}(\\.\\d{1,${scale}})?$`);
  return re.test(input.trim());
}

/** Canonical string for sending to the database (fixed scale, no float conversion). */
export function toDbAmount(value: MoneyInput, scale = 2): string {
  return toDecimal(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, compact: boolean, decimals: number) {
  const key = `${currency}|${compact}|${decimals}`;
  let f = formatterCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "code",
      notation: compact ? "compact" : "standard",
      minimumFractionDigits: compact ? 0 : decimals,
      maximumFractionDigits: compact ? 1 : decimals,
    });
    formatterCache.set(key, f);
  }
  return f;
}

/**
 * Formats for display. Intl only accepts numbers, so this is the single place
 * where a Decimal becomes a float — for rendering only, after all arithmetic.
 * Values beyond the safe range fall back to exact string formatting.
 */
export function formatMoney(value: MoneyInput, currency = "EGP", { compact = false, decimals = 2 } = {}): string {
  const d = toDecimal(value).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  if (d.abs().greaterThan(Number.MAX_SAFE_INTEGER / 100)) {
    const [int, frac] = d.toFixed(decimals).split(".");
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return `${currency} ${grouped}${frac ? "." + frac : ""}`;
  }
  return formatter(currency, compact, decimals).format(d.toNumber()).replace(/\u00a0/g, " ");
}

/** Ratio as a percentage string, or "N/A" when the denominator is zero. */
export function percent(numerator: MoneyInput, denominator: MoneyInput, decimals = 1): string {
  const den = toDecimal(denominator);
  if (den.isZero()) return "N/A";
  return `${toDecimal(numerator).div(den).times(100).toDecimalPlaces(decimals).toFixed(decimals)}%`;
}

export { Decimal };
