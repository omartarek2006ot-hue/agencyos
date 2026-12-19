import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx, colName, sheetNames, xmlText } from "@/lib/xlsx/writer";

describe("xlsx writer", () => {
  it("names columns like Excel", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("makes sheet names valid and unique", () => {
    expect(sheetNames(["Q1/Q2 [draft]", "Summary", "summary", "", "x".repeat(40)])).toEqual([
      "Q1 Q2 draft", "Summary", "summary 2", "Sheet", "x".repeat(31),
    ]);
  });

  it("escapes XML and drops illegal control characters", () => {
    expect(xmlText(`a<b>&"c"\u0001\u0008`)).toBe("a&lt;b&gt;&amp;&quot;c&quot;");
  });

  it("writes a readable package with exact numbers and inert text", () => {
    const bytes = buildXlsx([
      { name: "Data", widths: [20, 14], rows: [
        [{ t: "s", v: "Label", bold: true }, { t: "s", v: "Amount", bold: true }],
        [{ t: "s", v: "=HYPERLINK(\"http://evil\")" }, { t: "n", v: "12345678901234.56", fmt: "money" }],
        [{ t: "s", v: "Ratio" }, { t: "n", v: "-0.1", fmt: "pct" }],
        [null, { t: "s", v: "N/A" }],
      ] },
    ], { title: "Test & report" });
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(expect.arrayContaining([
      "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml",
    ]));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('<c r="B2" s="2"><v>12345678901234.56</v></c>');
    expect(sheet).toContain('<c r="B3" s="6"><v>-0.1</v></c>');
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("=HYPERLINK(&quot;http://evil&quot;)");
    expect(sheet).toContain('<cols><col min="1" max="1" width="20" customWidth="1"/>');
    expect(strFromU8(files["docProps/core.xml"])).toContain("Test &amp; report");
  });

  it("refuses non-decimal numbers and empty workbooks", () => {
    expect(() => buildXlsx([{ name: "x", rows: [[{ t: "n", v: "1e5" }]] }])).toThrow(/decimal/);
    expect(() => buildXlsx([{ name: "x", rows: [[{ t: "n", v: "NaN" }]] }])).toThrow();
    expect(() => buildXlsx([])).toThrow();
  });
});
