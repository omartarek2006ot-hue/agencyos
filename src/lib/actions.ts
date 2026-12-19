import "server-only";
import { z } from "zod";
import { AuthorizationError } from "@/lib/auth/context";

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** Maps Postgres / PostgREST errors to safe, user-facing messages. */
export function dbErrorMessage(error: { code?: string; message: string } | null | undefined): string {
  if (!error) return "Something went wrong.";
  switch (error.code) {
    case "42501":
      // Messages raised deliberately by AgencyOS functions are readable; generic
      // RLS / privilege failures are not shown verbatim.
      return /row-level security|permission denied/i.test(error.message)
        ? "You do not have permission to perform this action."
        : error.message;
    case "23505":
      return "A record with these details already exists.";
    case "23503":
      return "This record is linked to other records and cannot be changed this way.";
    case "23514":
    case "55000":
    case "22023":
      return error.message; // Raised deliberately by AgencyOS triggers with readable text.
    case "PGRST116":
      return "Record not found.";
    default:
      return "The request could not be completed. Please try again.";
  }
}

export async function runAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AuthorizationError) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) {
      return { ok: false, error: "Please correct the highlighted fields.", fieldErrors: z.flattenError(err).fieldErrors as Record<string, string[]> };
    }
    // Next.js control-flow errors (redirect/notFound) must propagate.
    if (err && typeof err === "object" && "digest" in err) throw err;
    console.error("[action]", err);
    return { ok: false, error: "An unexpected error occurred." };
  }
}
