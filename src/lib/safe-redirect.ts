/**
 * Returns `next` only if it is a same-origin relative path. Rejects
 * protocol-relative URLs ("//evil.com"), backslash tricks ("/\evil.com",
 * which browsers normalise to "//"), encoded variants and control characters.
 */
export function safeNextPath(next: unknown, fallback = "/dashboard"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  let decoded = next;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  for (const candidate of [next, decoded]) {
    if (!candidate.startsWith("/")) return fallback;
    if (candidate.startsWith("//") || candidate.includes("\\")) return fallback;
    if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback;
  }
  try {
    const url = new URL(next, "http://agencyos.local");
    if (url.origin !== "http://agencyos.local") return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
