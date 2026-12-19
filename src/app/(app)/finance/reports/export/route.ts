import { getAuthState } from "@/lib/auth/context";
import { pdfResponse } from "@/lib/pdf/writer";
import { xlsxResponse } from "@/lib/xlsx/writer";
import { buildReport, parseReportParams } from "@/features/finance/report";
import { renderReportPdf, renderReportXlsx } from "@/features/finance/report-render";

/** GET /finance/reports/export?format=pdf|xlsx&scope=… — built on demand as the signed-in user (RLS applies). */
export async function GET(req: Request) {
  const state = await getAuthState();
  if (state.status !== "ready") return new Response("Sign in required", { status: 401 });
  const ctx = state.context;
  if (!ctx.permissions.has("finance.read")) return new Response("Forbidden", { status: 403 });
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const format = params.format === "xlsx" ? "xlsx" : params.format === "pdf" ? "pdf" : null;
  if (!format) return new Response("Unknown format", { status: 400 });
  const { scope, id, filters } = parseReportParams(params, ctx);
  if (scope !== "agency" && !id) return new Response(`Choose a ${scope} for this report`, { status: 400 });
  const report = await buildReport(ctx, scope, id, filters);
  if (!report) return new Response("Not found", { status: 404 });
  const name = `${report.fileStem}.${format}`;
  return format === "pdf" ? pdfResponse(await renderReportPdf(report, ctx.organization.name, ctx.organization.base_currency), name) : xlsxResponse(renderReportXlsx(report), name);
}
