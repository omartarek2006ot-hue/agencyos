import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

/**
 * Minimal document writer on pdf-lib: A4 pages, wrapped text, tables with
 * repeated headers and automatic page breaks. Uses the built-in Helvetica
 * (WinAnsi); characters it cannot encode are replaced by "?" rather than
 * failing the export. Printed on white for legibility.
 */

const A4 = { w: 595.28, h: 841.89 };
export const INK = rgb(0.11, 0.11, 0.12);
export const MUTED = rgb(0.42, 0.42, 0.45);
export const RULE = rgb(0.85, 0.85, 0.87);
export const GOLD = rgb(0.62, 0.48, 0.22);

export type Column = { label: string; width: number; align?: "left" | "right" };

export class PdfWriter {
  doc!: PDFDocument;
  font!: PDFFont;
  bold!: PDFFont;
  page!: PDFPage;
  y = 0;
  readonly margin = 48;
  private supported!: Set<number>;
  private footer: string;

  private constructor(footer: string) {
    this.footer = footer;
  }

  static async create(title: string, footer: string) {
    const w = new PdfWriter(footer);
    w.doc = await PDFDocument.create();
    w.doc.setTitle(w.safe(title));
    w.doc.setProducer("AgencyOS");
    w.doc.setCreator("AgencyOS");
    w.font = await w.doc.embedFont(StandardFonts.Helvetica);
    w.bold = await w.doc.embedFont(StandardFonts.HelveticaBold);
    w.supported = new Set(w.font.getCharacterSet());
    w.addPage();
    return w;
  }

  get width() { return A4.w - this.margin * 2; }

  /** Replaces characters Helvetica cannot encode. */
  safe(text: string): string {
    const normalized = (text ?? "").replace(/\u2212/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
      .replace(/\u00a0|\u202f/g, " ").replace(/\u00d7/g, "x");
    if (!this.supported) return normalized;
    let out = "";
    for (const ch of normalized) out += this.supported.has(ch.codePointAt(0)!) || ch === "\n" ? ch : "?";
    return out;
  }

  addPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.y = A4.h - this.margin;
  }

  ensure(space: number) {
    if (this.y - space < this.margin + 24) this.addPage();
  }

  textWidth(text: string, size: number, bold = false) {
    return (bold ? this.bold : this.font).widthOfTextAtSize(this.safe(text), size);
  }

  wrap(text: string, width: number, size: number, bold = false): string[] {
    const lines: string[] = [];
    for (const para of this.safe(text).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (this.textWidth(next, size, bold) <= width || !line) line = next;
        else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    return lines;
  }

  text(text: string, opts: { x?: number; size?: number; bold?: boolean; color?: RGB; align?: "left" | "right"; width?: number; advance?: boolean } = {}) {
    const size = opts.size ?? 10;
    const x0 = opts.x ?? this.margin;
    const width = opts.width ?? this.width - (x0 - this.margin);
    const lines = this.wrap(text, width, size, opts.bold);
    const lh = size * 1.35;
    this.ensure(lh * lines.length);
    for (const line of lines) {
      const tw = this.textWidth(line, size, opts.bold);
      const x = opts.align === "right" ? x0 + width - tw : x0;
      this.page.drawText(line, { x, y: this.y - size, size, font: opts.bold ? this.bold : this.font, color: opts.color ?? INK });
      this.y -= lh;
    }
    if (opts.advance === false) this.y += lh * lines.length;
  }

  gap(h = 8) { this.y -= h; }

  rule(color = RULE, thickness = 0.75) {
    this.ensure(4);
    this.page.drawLine({ start: { x: this.margin, y: this.y }, end: { x: this.margin + this.width, y: this.y }, thickness, color });
    this.y -= 4;
  }

  /** Key/value rows, e.g. totals or report parameters. */
  pairs(rows: [string, string][], opts: { x?: number; width?: number; size?: number; boldLast?: boolean } = {}) {
    const size = opts.size ?? 10;
    const x = opts.x ?? this.margin;
    const width = opts.width ?? this.width;
    rows.forEach(([k, v], i) => {
      const strong = opts.boldLast && i === rows.length - 1;
      this.ensure(size * 1.5);
      this.page.drawText(this.safe(k), { x, y: this.y - size, size, font: strong ? this.bold : this.font, color: strong ? INK : MUTED });
      const vw = this.textWidth(v, size, strong);
      this.page.drawText(this.safe(v), { x: x + width - vw, y: this.y - size, size, font: strong ? this.bold : this.font, color: INK });
      this.y -= size * 1.5;
    });
  }

  /** A table whose column widths are fractions of the content width. Header repeats on new pages. */
  table(columns: Column[], rows: string[][], opts: { size?: number; totalRow?: string[] } = {}) {
    const size = opts.size ?? 8.5;
    const widths = columns.map((c) => c.width * this.width);
    const pad = 4;
    const hs = size - 1;
    const headers = columns.map((c, i) => this.wrap(c.label.toUpperCase(), widths[i] - pad * 2, hs, true));
    const headerLines = Math.max(...headers.map((l) => l.length));
    const drawHeader = () => {
      this.ensure(size * 2.2 + (headerLines - 1) * hs * 1.25);
      let x = this.margin;
      columns.forEach((c, i) => {
        headers[i].forEach((line, j) => {
          const tw = this.textWidth(line, hs, true);
          this.page.drawText(line, { x: c.align === "right" ? x + widths[i] - pad - tw : x + pad, y: this.y - size - j * hs * 1.25, size: hs, font: this.bold, color: MUTED });
        });
        x += widths[i];
      });
      this.y -= size * 1.6 + (headerLines - 1) * hs * 1.25;
      this.rule();
    };
    const drawRow = (cells: string[], strong = false) => {
      const wrapped = cells.map((c, i) => this.wrap(c ?? "", widths[i] - pad * 2, size, strong));
      const h = Math.max(...wrapped.map((l) => l.length)) * size * 1.3 + 4;
      if (this.y - h < this.margin + 24) { this.addPage(); drawHeader(); }
      let x = this.margin;
      wrapped.forEach((lines, i) => {
        lines.forEach((line, j) => {
          const tw = this.textWidth(line, size, strong);
          this.page.drawText(line, {
            x: columns[i].align === "right" ? x + widths[i] - pad - tw : x + pad,
            y: this.y - size - j * size * 1.3, size, font: strong ? this.bold : this.font, color: INK,
          });
        });
        x += widths[i];
      });
      this.y -= h;
      this.page.drawLine({ start: { x: this.margin, y: this.y + 1 }, end: { x: this.margin + this.width, y: this.y + 1 }, thickness: 0.4, color: RULE });
    };
    drawHeader();
    rows.forEach((r) => drawRow(r));
    if (opts.totalRow) drawRow(opts.totalRow, true);
    this.gap(6);
  }

  async save(): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => {
      const label = this.safe(`${this.footer} · Page ${i + 1} of ${pages.length}`);
      p.drawText(label, { x: this.margin, y: this.margin / 2, size: 7.5, font: this.font, color: MUTED });
    });
    return this.doc.save();
  }
}

export function pdfResponse(bytes: Uint8Array, fileName: string) {
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w.-]+/g, "_")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
