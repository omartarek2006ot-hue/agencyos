import { z } from "zod";
import { getAuthState } from "@/lib/auth/context";
import { pdfResponse } from "@/lib/pdf/writer";
import { getInvoice, getInvoicePrintContext } from "@/features/invoices/queries";
import { renderInvoicePdf } from "@/features/invoices/invoice-pdf";

/** GET /finance/invoices/:id/pdf — generated on demand as the signed-in user (RLS applies). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await getAuthState();
  if (state.status !== "ready") return new Response("Sign in required", { status: 401 });
  const ctx = state.context;
  if (!ctx.permissions.has("invoices.read")) return new Response("Forbidden", { status: 403 });
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response("Not found", { status: 404 });
  const invoice = await getInvoice(ctx, id.data);
  if (!invoice) return new Response("Not found", { status: 404 });
  const bytes = await renderInvoicePdf(invoice, await getInvoicePrintContext(ctx, invoice.client?.id ?? ""));
  return pdfResponse(bytes, `${invoice.invoice_number}.pdf`);
}
