"use client";

import type { ActionResult } from "@/lib/actions";

/**
 * Calls a server action from the browser and converts network failures
 * (offline, server restart, timeouts) into a normal error result instead of an
 * unhandled rejection that would leave the form stuck.
 */
export async function callAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    const res = await fn();
    return res ?? ({ ok: true, data: undefined } as ActionResult<T>);
  } catch (err) {
    // Next.js redirects are thrown as special errors and must propagate.
    if (err && typeof err === "object" && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw err;
    console.error(err);
    return { ok: false, error: "Could not reach the server. Check your connection and try again." };
  }
}

/**
 * A refusal with a user-facing message (e.g. "This client has 2 projects…").
 * Throw it from a ConfirmDialog handler to show the message as-is.
 */
export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionError";
  }
}
