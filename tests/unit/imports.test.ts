import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { buildXlsx } from "@/lib/xlsx/writer";
import { ImportFileError, parseCsv, readSheet, readXlsx } from "@/lib/imports/parse";
import { cleanNumber, matchColumns, parseDate, parseTimestamp, summarize, validateSheet, type Lookups } from "@/lib/imports/validate";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const P2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const lk: Lookups = {
  timezone: "Africa/Cairo",
  baseCurrency: "EGP",
  currencies: new Set(["EGP", "USD", "EUR"]),
  rateDates: new Map([["USD", ["2026-01-01"]]]),
  clients: [{ id: C1, name: "Nile Cosmetics" }, { id: C2, name: "Cairo Roastery" }],
  campaigns: [
    { id: P1, name: "Winter Launch", client_id: C1 },
    { id: P2, name: "Winter Launch", client_id: C2 }, // same name, different client
    { id: P3, name: "Ramadan", client_id: C2 },
  ],
};

const sheet = (csv: string) => {
  const [headers, ...rows] = parseCsv(csv).filter((r) => r.some((c) => c.trim()));
  return { headers, rows };
};

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, CRLF and BOM", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n1,2')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["1", "2"]]);
  });
  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("keeps newlines inside quoted fields", () => {
    expect(parseCsv('a,b\n"line1\nline2",x')).toEqual([["a", "b"], ["line1\nline2", "x"]]);
  });
  it("rejects an unclosed quote", () => {
    expect(() => parseCsv('a,b\n"oops,1')).toThrow(ImportFileError);
  });
});

describe("readXlsx / readSheet", () => {
  it("reads a workbook written by the report exporter", () => {
    const bytes = buildXlsx([{ name: "Data", rows: [
      [{ t: "s", v: "Date" }, { t: "s", v: "Amount" }, { t: "s", v: "Client & Co" }],
      [{ t: "s", v: "2026-03-01" }, { t: "n", v: "1500.25" }, null],
    ] }]);
    const rows = readXlsx(bytes);
    expect(rows[0]).toEqual(["Date", "Amount", "Client & Co"]);
    expect(rows[1].slice(0, 2)).toEqual(["2026-03-01", "1500.25"]);
  });
  it("reads shared strings and sparse cells", () => {
    const bytes = zipSync({
      "xl/sharedStrings.xml": strToU8('<sst><si><t>Name</t></si><si><r><t>Rich </t></r><r><t>text</t></r></si></sst>'),
      "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="B2"><v>42</v></c></row></sheetData></worksheet>'),
    });
    expect(readXlsx(bytes)).toEqual([["Name", "", "Rich text"], ["", "42"]]);
  });
  it("refuses unsupported or oversized files", () => {
    expect(() => readSheet("x.xls", new Uint8Array(10))).toThrow(/xls files are not supported/);
    expect(() => readSheet("x.pdf", new Uint8Array(10))).toThrow(/csv or .xlsx/);
    expect(() => readSheet("x.csv", new Uint8Array(6 * 1024 * 1024))).toThrow(/5 MB/);
    expect(() => readSheet("x.csv", strToU8("a,b\n"))).toThrow(/no data rows/);
    expect(() => readSheet("x.csv", new Uint8Array([0x61, 0xff, 0xfe]))).toThrow(/UTF-8/);
  });
});

describe("value parsing", () => {
  it("parses unambiguous dates only", () => {
    expect(parseDate("2026-03-05")).toBe("2026-03-05");
    expect(parseDate("2026/3/5")).toBe("2026-03-05");
    expect(parseDate("46086")).toBe("2026-03-05"); // Excel serial
    expect(parseDate("05/03/2026")).toBeNull(); // day/month order is ambiguous
    expect(parseDate("2026-02-30")).toBeNull();
  });
  it("reads wall-clock times in the organization's time zone", () => {
    expect(parseTimestamp("2026-03-05 14:30", "Africa/Cairo")).toBe("2026-03-05T12:30:00.000Z");
    expect(parseTimestamp("2026-03-05T14:30:00Z", "Africa/Cairo")).toBe("2026-03-05T14:30:00.000Z");
    expect(parseTimestamp("2026-03-05 25:00", "Africa/Cairo")).toBeNull();
  });
  it("only strips commas used as thousands separators", () => {
    expect(cleanNumber("1,234.50")).toBe("1234.50");
    expect(cleanNumber("EGP 12,000")).toBe("12000");
    expect(cleanNumber("1234,50")).toBeNull(); // possible decimal comma: refuse rather than guess
    expect(cleanNumber("0.1")).toBe("0.1");
  });
});

describe("column matching", () => {
  it("matches aliases case- and punctuation-insensitively and reports the rest", () => {
    const m = matchColumns("sales", ["Order Date", "CLIENT", "Order_Total", "Mystery"]);
    expect(m.matched).toMatchObject({ revenue_date: 0, client: 1, amount: 2 });
    expect(m.ignored).toEqual(["Mystery"]);
    expect(m.missing).toEqual([]);
  });
  it("lists missing required columns", () => {
    expect(matchColumns("ad_performance", ["Date", "Spend"]).missing).toEqual(["Campaign", "Platform"]);
  });
});

describe("validateSheet", () => {
  it("validates sales and keeps amounts as exact strings", () => {
    const r = validateSheet("sales", sheet("Date,Client,Amount,Currency,Order ref\n2026-03-01,nile cosmetics,\"1,500.10\",,A-1\n2026-03-02,Nile Cosmetics,0.1,USD,A-2"), lk);
    expect(r.rows.map((x) => x.errors)).toEqual([[], []]);
    expect(r.rows[0].values).toMatchObject({ client_id: C1, amount: "1500.10", currency: "EGP", source: "client_reported", attribution_status: "unattributed" });
    expect(r.rows[1].values.amount).toBe("0.1");
  });
  it("never guesses between campaigns that share a name", () => {
    const r = validateSheet("ad_performance", sheet("Date,Campaign,Platform,Spend\n2026-03-01,Winter Launch,facebook,100"), lk);
    expect(r.rows[0].errors.join()).toMatch(/Several campaigns are called/);
    const ok = validateSheet("ad_performance", sheet("Date,Campaign,Client,Platform,Spend\n2026-03-01,Winter Launch,Cairo Roastery,facebook,100"), lk);
    expect(ok.rows[0].errors).toEqual([]);
    expect(ok.rows[0].values).toMatchObject({ campaign_id: P2, platform: "meta" });
    expect(ok.rows[0].values.client_id).toBeUndefined(); // ad rows take the client from the campaign
  });
  it("rejects a campaign that belongs to another client", () => {
    const r = validateSheet("sales", sheet(`Date,Client,Amount,Campaign\n2026-03-01,Nile Cosmetics,10,${P3}`), lk);
    expect(r.rows[0].errors).toContain("The campaign belongs to a different client");
  });
  it("requires an exchange rate on or before the date for foreign currencies", () => {
    const r = validateSheet("expenses", sheet("Date,Category,Amount,Description,Currency,Client\n2025-12-31,ads,10,x,USD,Nile Cosmetics\n2026-01-02,ads,10,x,USD,Nile Cosmetics\n2026-01-02,ads,10,x,EUR,Nile Cosmetics"), lk);
    expect(r.rows[0].errors.join()).toMatch(/No USD exchange rate/);
    expect(r.rows[1].errors).toEqual([]);
    expect(r.rows[2].errors.join()).toMatch(/No EUR exchange rate/);
  });
  it("applies expense rules", () => {
    const r = validateSheet("expenses", sheet("Date,Category,Amount,Description,Client,Paid by,Platform\n2026-03-01,photo,10,x,,client,\n2026-03-01,photography,10,x,Nile Cosmetics,,meta\n2026-03-01,fees,10,x,,,"), lk);
    expect(r.rows[0].errors.join()).toMatch(/paid by MUSE/);
    expect(r.rows[1].errors).toContain("Only advertising expenses have a platform");
    expect(r.rows[2].errors).toEqual([]);
    expect(r.rows[2].values).toMatchObject({ category: "agency_fees", paid_by: "agency", payment_status: "unpaid", client_id: null });
  });
  it("flags repeated order references within a file", () => {
    const r = validateSheet("sales", sheet("Date,Client,Amount,Order ref\n2026-03-01,Nile Cosmetics,10,A-1\n2026-03-02,Nile Cosmetics,12,a-1 \n2026-03-02,Cairo Roastery,12,A-1"), lk);
    expect(r.rows.map((x) => x.duplicate)).toEqual([null, "Same as line 2", null]);
    expect(summarize(r)).toEqual({ total: 3, errors: 0, duplicates: 1, ready: 2 });
  });
  it("groups conversion touchpoints and checks they agree on the order", () => {
    const csv = "Client,Order ref,Converted at,Value,Platform,Campaign,Touched at\n"
      + "Nile Cosmetics,O-1,2026-03-05 12:00,500,meta,Winter Launch,2026-03-01 10:00\n"
      + "Nile Cosmetics,O-1,2026-03-05 12:00,500,google,Winter Launch,2026-03-04 10:00\n"
      + "Nile Cosmetics,O-1,2026-03-05 12:00,550,google,Winter Launch,2026-03-04 11:00\n"
      + "Nile Cosmetics,O-2,2026-03-05 12:00,80,meta,Winter Launch,2026-03-06 10:00\n"
      + "Nile Cosmetics,O-3,2026-03-05 12:00,80,,,";
    const r = validateSheet("conversions", sheet(csv), lk);
    expect(r.rows[0].errors).toEqual([]);
    expect(r.rows[1].errors).toEqual([]);
    expect(r.rows[1].duplicate).toBeNull();
    expect(r.rows[2].errors.join()).toMatch(/different value/);
    expect(r.rows[3].errors).toContain("The touchpoint is after the conversion");
    expect(r.rows[4].errors).toEqual([]);
    expect(r.rows[0].values).toMatchObject({ client_id: C1, campaign_id: P1, interaction: "click", converted_at: "2026-03-05T10:00:00.000Z" });
  });
  it("explains bad values instead of coercing them", () => {
    const r = validateSheet("ad_performance", sheet(`Date,Campaign,Platform,Spend,Impressions,Clicks\n05/03/2026,${P1},myspace,12;5,1.5,10`), lk);
    const e = r.rows[0].errors.join(" | ");
    expect(e).toMatch(/Date: use YYYY-MM-DD/);
    expect(e).toMatch(/Platform: “myspace” is not one of/);
    expect(e).toMatch(/Spend: “12;5” is not a number/);
    expect(e).toMatch(/Impressions: “1.5” is not a whole number/);
  });
});
