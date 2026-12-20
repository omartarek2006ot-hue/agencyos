import "server-only";
import { PlatformError } from "./types";

export type Classifier = (status: number, body: unknown) => PlatformError | null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON request with a timeout and in-request retries for rate limits, 5xx and
 * network errors (up to 2 retries, honouring Retry-After up to 10 s). Every
 * failure is turned into a PlatformError by the platform's classifier.
 */
export async function requestJson<T>(
  url: string,
  init: RequestInit & { classify: Classifier; allowedHost?: string },
): Promise<T> {
  const { classify, allowedHost, ...rest } = init;
  if (allowedHost && new URL(url).host !== allowedHost) {
    throw new PlatformError("invalid", "The platform returned a link to an unexpected host.");
  }
  let lastError: PlatformError | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(Math.min(lastError?.retryAfterMs ?? 500 * 2 ** attempt, 10_000));
    let res: Response;
    try {
      res = await fetch(url, { ...rest, signal: AbortSignal.timeout(20_000), cache: "no-store", redirect: "error" });
    } catch (err) {
      lastError = new PlatformError("transient", `Could not reach the platform (${(err as Error).name}).`);
      continue;
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const classified = classify(res.status, body);
    if (!classified && res.ok) return body as T;
    const error = classified ?? new PlatformError(res.status >= 500 ? "transient" : "invalid", `The platform answered with HTTP ${res.status}.`, String(res.status));
    const retryAfter = Number(res.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterMs = retryAfter * 1000;
    if (!error.retryable) throw error;
    lastError = error;
  }
  throw lastError ?? new PlatformError("transient", "The platform did not answer.");
}

/** Strict YYYY-MM-DD date. */
export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Decimal string or null; rejects anything that is not a plain non-negative number. */
export function decimalOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const s = typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : String(value).trim();
  return /^\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s) ? s : null;
}

export function intOrZero(value: unknown): number {
  const s = decimalOrNull(value);
  if (s === null) return 0;
  const n = Math.round(Number(s));
  return Number.isSafeInteger(n) ? n : 0;
}

export function intOrNull(value: unknown): number | null {
  return decimalOrNull(value) === null ? null : intOrZero(value);
}

/** Inclusive date chunks of at most `days` days. */
export function dateChunks(from: string, to: string, days: number): [string, string][] {
  const out: [string, string][] = [];
  let start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (start <= end) {
    const chunkEnd = new Date(Math.min(end.getTime(), start.getTime() + (days - 1) * 86_400_000));
    out.push([start.toISOString().slice(0, 10), chunkEnd.toISOString().slice(0, 10)]);
    start = new Date(chunkEnd.getTime() + 86_400_000);
  }
  return out;
}
