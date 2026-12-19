import "server-only";
import { GOLD, MUTED, PdfWriter } from "@/lib/pdf/writer";
import { buildXlsx, type XCell, type XSheet } from "@/lib/xlsx/writer";
import type { Cell, Report } from "./report";

/** PDF: parameters, then each section's key figures and tables. */
/** Moves a shared currency code from every money cell of a column into its header, so amounts fit on one line. */
function compactTable(t: NonNullable<Report["sections"][number]["table"]>, currency: string) {
  const prefix = `${currency} `;
  const all = [...t.rows, ...(t.total ? [t.total] : [])];
  const moneyCol = t.columns.map((_, i) => {
    const cells = all.map((r) => r[i]).filter((c) => c && c.value !== undefined && c.value !== null);
    return cells.length > 0 && cells.every((c) => c.fmt === "money" && c.text.startsWith(prefix))
      && all.every((r) => !r[i] || r[i].fmt === "money" || r[i].text === "" || r[i].value === null || r[i].value === undefined);
  });
  const strip = (r: Cell[]) => r.map((c, i) => (moneyCol[i] && c.text.startsWith(prefix) ? c.text.slice(prefix.length) : c.text));
  return {
    columns: t.columns.map((c, i) => (moneyCol[i] ? { ...c, label: `${c.label} (${currency})` } : c)),
    rows: t.rows.map(strip),
    total: t.total ? strip(t.total) : undefined,
  };
}

export async function renderReportPdf(report: Report, orgName: string, currency: string): Promise<Uint8Array> {
  const w = await PdfWriter.create(report.title, `${orgName} · ${report.title}`);
  w.text(report.title, { size: 18, bold: true, color: GOLD });
  if (report.subtitle) w.text(report.subtitle, { size: 10, color: MUTED });
  w.gap(10);
  w.pairs(report.parameters, { size: 8.5 });
  w.gap(6);
  w.rule();
  for (const s of report.sections) {
    w.gap(12);
    w.ensure(60);
    w.text(s.heading, { size: 12, bold: true });
    if (s.note) { w.gap(2); w.text(s.note, { size: 8.5, color: MUTED }); }
    w.gap(6);
    if (s.pairs) w.pairs(s.pairs.map(([k, c]) => [k, c.text]), { size: 9.5, width: w.width * 0.7 });
    if (s.table) {
      if (s.table.note) { w.text(s.table.note, { size: 8, color: MUTED }); w.gap(4); }
      if (s.table.rows.length === 0) w.text("Nothing recorded.", { size: 9, color: MUTED });
      else {
        const t = compactTable(s.table, currency);
        w.table(t.columns, t.rows, { totalRow: t.total });
      }
    }
  }
  return w.save();
}

const toX = (c: Cell, bold = false): XCell =>
  c.value === undefined ? { t: "s", v: c.text, bold }
    : c.value === null ? { t: "s", v: "N/A", bold }
    : { t: "n", v: c.value, fmt: c.fmt, bold };

/** Excel: a Summary sheet (parameters and key figures) plus one sheet per table, with real numeric cells. */
export function renderReportXlsx(report: Report): Uint8Array {
  const summary: XCell[][] = [
    [{ t: "s", v: report.title, bold: true }],
    ...(report.subtitle ? [[{ t: "s", v: report.subtitle } as XCell]] : []),
    [],
    ...report.parameters.map(([k, v]): XCell[] => [{ t: "s", v: k }, { t: "s", v }]),
  ];
  for (const s of report.sections) {
    if (!s.pairs && !s.note) continue;
    summary.push([], [{ t: "s", v: s.heading, bold: true }]);
    if (s.note) summary.push([{ t: "s", v: s.note }]);
    for (const [k, c] of s.pairs ?? []) summary.push([{ t: "s", v: k }, toX(c)]);
  }
  const sheets: XSheet[] = [{ name: "Summary", rows: summary, widths: [34, 60] }];
  for (const s of report.sections) {
    if (!s.table) continue;
    const t = s.table;
    sheets.push({
      name: t.name,
      widths: t.columns.map((c) => c.xlsxWidth ?? 16),
      rows: [
        [{ t: "s", v: t.title, bold: true }],
        ...(t.note ? [[{ t: "s", v: t.note } as XCell]] : []),
        [],
        t.columns.map((c): XCell => ({ t: "s", v: c.label, bold: true })),
        ...t.rows.map((r) => r.map((c) => toX(c))),
        ...(t.total ? [t.total.map((c) => toX(c, true))] : []),
      ],
    });
  }
  return buildXlsx(sheets, { title: report.title });
}
