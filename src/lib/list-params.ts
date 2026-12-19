/**
 * Parses list-page URL parameters (search, filters, sorting, paging) against
 * whitelists, so nothing from the URL reaches a query unchecked.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

export const PAGE_SIZE = 25;

export function one(params: SearchParams, key: string): string | undefined {
  const v = params[key];
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : undefined;
}

export function pick<T extends string>(params: SearchParams, key: string, allowed: readonly T[]): T | undefined {
  const v = one(params, key);
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

export function uuidParam(params: SearchParams, key: string): string | undefined {
  const v = one(params, key);
  return v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : undefined;
}

export function pageParam(params: SearchParams): number {
  const n = Number(one(params, "page"));
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : 1;
}

export function sortParam<T extends string>(
  params: SearchParams,
  allowed: readonly T[],
  fallback: { sort: T; dir: "asc" | "desc" },
): { sort: T; dir: "asc" | "desc" } {
  const sort = pick(params, "sort", allowed) ?? fallback.sort;
  const dir = pick(params, "dir", ["asc", "desc"] as const) ?? (sort === fallback.sort ? fallback.dir : "asc");
  return { sort, dir };
}

/** Escapes a user search term for a PostgREST `ilike` filter inside `or=(...)`. */
export function ilikeTerm(q: string): string {
  const cleaned = q.slice(0, 100).replace(/[%_\\]/g, (c) => `\\${c}`).replace(/[(),."':]/g, " ").trim();
  return `%${cleaned}%`;
}

export function rangeFor(page: number, size = PAGE_SIZE): [number, number] {
  const from = (page - 1) * size;
  return [from, from + size - 1];
}
