import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/integrations/crypto";
import { runAutomations } from "@/lib/integrations/scheduler";
import { hasServiceRole } from "@/lib/supabase/admin";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Scheduler entry point (Vercel Cron, Supabase pg_cron + pg_net, or any
 * scheduler). Send `Authorization: Bearer <CRON_SECRET>`. Run hourly.
 */
async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !hasServiceRole()) {
    return NextResponse.json({ error: "The scheduler is not configured (CRON_SECRET and SUPABASE_SERVICE_ROLE_KEY)." }, { status: 503 });
  }
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!safeEqual(given, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const summary = await runAutomations();
  return NextResponse.json({ ok: true, ...summary });
}

export const GET = handle;
export const POST = handle;
