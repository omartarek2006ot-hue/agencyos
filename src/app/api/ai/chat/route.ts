import { z } from "zod";
import type { NextRequest } from "next/server";
import { getAuthState } from "@/lib/auth/context";
import { aiSetup } from "@/lib/ai/config";
import { runTurn, TurnError } from "@/lib/ai/assistant";
import type { TurnEvent } from "@/lib/ai/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const body = z.object({
  conversationId: z.uuid().nullable().optional(),
  message: z.string().trim().min(1, "Type a question").max(4000, "Keep questions under 4,000 characters"),
});

const json = (status: number, error: string) => Response.json({ error }, { status });

/**
 * Streams one answer as newline-delimited JSON events. The browser sends only the
 * question; the API key, the data and the tool calls all stay on the server.
 */
export async function POST(request: NextRequest) {
  // Same-origin only: the session cookie must not be usable from another site.
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return json(403, "Cross-site request refused.");

  const auth = await getAuthState();
  if (auth.status !== "ready") return json(401, "Please sign in.");
  const ctx = auth.context;
  if (!ctx.permissions.has("ai.use")) return json(403, "Your role cannot use the AI assistant.");
  if (!aiSetup().ready) return json(503, "The AI assistant is not configured on this server.");

  let input: z.output<typeof body>;
  try {
    const parsed = body.safeParse(await request.json());
    if (!parsed.success) return json(400, parsed.error.issues[0]?.message ?? "Invalid request.");
    input = parsed.data;
  } catch {
    return json(400, "Invalid request.");
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (e: TurnEvent) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`)); } catch { open = false; }
      };
      try {
        await runTurn({ ctx, conversationId: input.conversationId ?? null, question: input.message, emit, signal: request.signal });
      } catch (e) {
        if (e instanceof TurnError) emit({ type: "error", message: e.message });
        else { console.error("[ai] chat failed", e); emit({ type: "error", message: "Something went wrong while answering." }); }
      } finally {
        open = false;
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
