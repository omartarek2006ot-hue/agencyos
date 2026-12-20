import { z } from "zod";

export const SYNC_RANGE_MAX_DAYS = 400;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const syncRangeSchema = z.object({
  from: isoDate,
  to: isoDate,
}).refine((v) => v.from <= v.to, { path: ["to"], message: "The end date must be on or after the start date" })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < SYNC_RANGE_MAX_DAYS, {
    path: ["from"], message: `Refresh at most ${SYNC_RANGE_MAX_DAYS} days at a time`,
  });
export type SyncRangeInput = z.infer<typeof syncRangeSchema>;

export const SYNC_STATUS_TONE: Record<string, "neutral" | "success" | "warning" | "danger" | "info"> = {
  running: "info", succeeded: "success", partial: "warning", failed: "danger", skipped: "neutral",
};
export const CONNECTION_STATUS_TONE: Record<string, "neutral" | "success" | "warning" | "danger"> = {
  connected: "success", expired: "danger", revoked: "danger", error: "warning", disconnected: "neutral",
};

/** Error codes the OAuth routes pass back (never raw platform text). */
export const OAUTH_ERRORS: Record<string, string> = {
  unknown_platform: "That platform is not supported.",
  forbidden: "You need the integrations permission to connect platforms.",
  not_configured: "This platform's app credentials are not set on the server yet.",
  state_failed: "Could not start the connection. Try again.",
  state_mismatch: "The connection attempt could not be verified (it may have been started in another tab). Try again.",
  state_expired: "The connection attempt expired. Try again.",
  denied: "Access was not granted on the platform.",
  no_code: "The platform did not return an authorization code.",
  missing_permission: "Access was granted without the permissions AgencyOS needs (read access to ad accounts). Connect again and allow them.",
  exchange_failed: "The platform did not accept the authorization. Check the app credentials and try again.",
};
