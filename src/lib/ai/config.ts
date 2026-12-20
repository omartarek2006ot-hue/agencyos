import "server-only";
import { hasServiceRole } from "@/lib/supabase/admin";

/**
 * Assistant configuration, read from server-only environment variables.
 * The API key never leaves the server; the browser only learns whether the
 * assistant is configured.
 */
export const DEFAULT_MODEL = "claude-opus-5-5";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export function aiConfig() {
  const effort = process.env.AI_EFFORT as Effort | undefined;
  const limit = Number(process.env.AI_DAILY_MESSAGE_LIMIT ?? "");
  return {
    model: (process.env.AI_MODEL || DEFAULT_MODEL).trim(),
    effort: effort && EFFORTS.includes(effort) ? effort : ("medium" as Effort),
    dailyLimit: Number.isInteger(limit) && limit > 0 ? limit : 100,
    /** Tool rounds within one answer before the assistant must stop and summarize. */
    maxRounds: 10,
    customEndpoint: isCustomEndpoint(process.env.ANTHROPIC_BASE_URL),
  };
}

export function aiSetup() {
  const apiKey = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  const serviceRole = hasServiceRole();
  return { apiKey, serviceRole, ready: apiKey && serviceRole };
}

/** True when ANTHROPIC_BASE_URL points anywhere other than Anthropic's own API. */
function isCustomEndpoint(url: string | undefined) {
  if (!url) return false;
  try {
    return new URL(url).host !== "api.anthropic.com";
  } catch {
    return true;
  }
}
