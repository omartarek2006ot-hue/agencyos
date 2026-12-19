import { z } from "zod";
import { getAuthState } from "@/lib/auth/context";
import { pdfResponse } from "@/lib/pdf/writer";
import { portalInvoice } from "@/features/portal/queries";
import { renderInvoicePdf } from "@/features/invoices/invoice-pdf";

/** GET /portal/invoices/:id/pdf — the client's own issued invoice, via the client-scoped portal function. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getAuthState();
  if (state.status !== "ready") return new Response("Sign in required", { status: 401 });
  const ctx = state.context;
  if (ctx.role !== "client") return new Response("Forbidden", { status: 403 });
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response("Not found", { status: 404 });
  const data = await portalInvoice(ctx, id.data);
  if (!data) return new Response("Not found", { status: 404 });
  const bytes = await renderInvoicePdf(data.invoice, { org: data.org, profile: data.profile });
  return pdfResponse(bytes, `${data.invoice.invoice_number}.pdf`);
}
