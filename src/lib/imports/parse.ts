import { strFromU8, unzipSync } from "fflate";

/** A parsed sheet: header row plus data rows, all cells as trimmed strings. */
export type Sheet = { headers: string[]; rows: string[][] };

export class ImportFileError extends Error {}

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

/** RFC 4180 CSV (quoted fields, doubled quotes, CRLF), with , ; or tab detected from the header line. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const);
  const delimiter = counts.sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); out.push(row); row = []; field = "";
    } else field += ch;
  }
  if (quoted) throw new ImportFileError("The file has an unclosed quote. Check that it is a valid CSV file.");
  if (field !== "" || row.length) { row.push(field); out.push(row); }
  return out;
}

function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "amp") return "&";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    return String.fromCodePoint(k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });
}

/** Text of all <t> runs inside an element (handles rich text). */
function textOf(xml: string): string {
  let s = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) s += m[1];
  return unescapeXml(s);
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, "");
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Minimal reader for the first worksheet of an .xlsx file: shared strings, inline strings,
 * numbers and booleans. Numbers come back as written in the file (no float formatting);
 * date cells come back as Excel serial numbers and are converted by the date columns.
 */
export function readXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") && f.name.endsWith(".xml") && f.originalSize < 50 * 1024 * 1024 });
  } catch {
    throw new ImportFileError("This is not a readable Excel (.xlsx) file.");
  }
  const workbook = files["xl/workbook.xml"] && strFromU8(files["xl/workbook.xml"]);
  const rels = files["xl/_rels/workbook.xml.rels"] && strFromU8(files["xl/_rels/workbook.xml.rels"]);
  let sheetPath = "xl/worksheets/sheet1.xml";
  if (workbook && rels) {
    const rid = workbook.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
    const rel = rid ? [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`)) : undefined;
    const target = rel?.match(/Target="([^"]+)"/)?.[1];
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  const sheet = files[sheetPath];
  if (!sheet) throw new ImportFileError("The Excel file has no worksheet.");
  const shared = files["xl/sharedStrings.xml"]
    ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
    : [];
  const out: string[][] = [];
  for (const rm of strFromU8(sheet).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const idx = ref ? columnIndex(ref) : row.length;
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "s") value = v !== undefined ? shared[Number(v)] ?? "" : "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) value = unescapeXml(v);
      while (row.length < idx) row.push("");
      row[idx] = value;
    }
    out.push(row);
  }
  return out;
}

/** Turns raw rows into a header + data rows, dropping blank rows. */
export function toSheet(raw: string[][]): Sheet {
  const rows = raw.map((r) => r.map((c) => (c ?? "").trim())).filter((r) => r.some((c) => c !== ""));
  if (rows.length === 0) throw new ImportFileError("The file is empty.");
  const [headers, ...data] = rows;
  if (data.length === 0) throw new ImportFileError("The file has a header row but no data rows.");
  if (data.length > MAX_IMPORT_ROWS) throw new ImportFileError(`The file has ${data.length.toLocaleString("en")} rows; import at most ${MAX_IMPORT_ROWS.toLocaleString("en")} at a time.`);
  return { headers, rows: data };
}

export function readSheet(fileName: string, bytes: Uint8Array): Sheet {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new ImportFileError("The file is larger than 5 MB. Split it into smaller files.");
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) return toSheet(readXlsx(bytes));
  if (lower.endsWith(".xls")) throw new ImportFileError("Old .xls files are not supported. Save the sheet as .xlsx or CSV and upload again.");
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || lower.endsWith(".tsv")) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new ImportFileError("The CSV file is not UTF-8 text. Export it as “CSV UTF-8” and upload again.");
    }
    return toSheet(parseCsv(text));
  }
  throw new ImportFileError("Upload a .csv or .xlsx file.");
}
