/**
 * Phase 3 end-to-end flows (Playwright): the financial ledger (revenue,
 * expenses, corrections, refunds, voids, exchange rates), campaign plans and
 * platform figures, invoices and payments with PDF, client billing profiles,
 * report exports, and finance permissions for read-only and excluded roles.
 * Requires the app at BASE_URL and a freshly seeded database (`npm run seed:demo`).
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... node tests/e2e/finance.mjs
 */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error("DEMO_USER_PASSWORD is required");

const browser = await chromium.launch();
const results = [];
let failed = false;
let current = null;
const step = async (name, fn) => {
  try { await fn(); results.push(`ok - ${name}`); }
  catch (e) {
    let seen = "";
    if (current) {
      const toasts = await current.locator("[data-sonner-toast]").allInnerTexts().catch(() => []);
      const alerts = await current.getByRole("alert").allInnerTexts().catch(() => []);
      seen = ` [url ${current.url().replace(BASE, "")}; toasts ${JSON.stringify(toasts)}; alerts ${JSON.stringify(alerts)}]`;
    }
    results.push(`FAIL - ${name}: ${e.message.split("\n")[0]}${seen}`);
    failed = true;
  }
};

async function session(who) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30000 });
  return { ctx, page, errors };
}

const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: 15000 });
const dialog = (page) => page.getByRole("dialog");
const run = Date.now().toString(36).toUpperCase();

async function campaignId(page, name) {
  await page.goto(`${BASE}/finance/campaigns`);
  const href = await page.getByRole("link", { name, exact: true }).getAttribute("href");
  return href.split("/").pop();
}

// ---- Finance manager: full write flows -------------------------------------------
{
  const { ctx, page, errors } = await session("finance");
  current = page;
  const orderRef = `E2E-${run}`;
  const expenseDesc = `E2E boosted posts ${run}`;

  await step("overview shows campaign results and MUSE finances separately", async () => {
    await page.goto(`${BASE}/finance`);
    await page.getByRole("heading", { name: "Campaign results" }).waitFor();
    await page.getByRole("heading", { name: "MUSE agency finances" }).waitFor();
    await page.getByText("Agency revenue (invoiced)").waitFor();
    assert.ok(await page.getByText("Overdue invoice", { exact: false }).count() >= 1, "overdue alert expected");
  });

  await step("platform filter shows the partial-totals notice", async () => {
    await page.goto(`${BASE}/finance?platform=meta`);
    await page.getByRole("note").filter({ hasText: "Untagged entries are excluded" }).waitFor();
  });

  await step("revenue form validates required fields", async () => {
    await page.goto(`${BASE}/finance/ledger`);
    await page.getByRole("button", { name: "Record revenue" }).click();
    await dialog(page).getByRole("button", { name: "Record revenue" }).click();
    await dialog(page).locator('#rv-client[aria-invalid="true"]').waitFor();
    await dialog(page).locator('#rv-amount[aria-invalid="true"]').waitFor();
    await dialog(page).getByText("Choose a client").waitFor();
  });

  await step("records campaign revenue with an order reference", async () => {
    const d = dialog(page);
    await d.getByLabel("Client").selectOption({ label: "Nile Cosmetics" });
    await d.getByLabel("Campaign").selectOption({ label: "Summer Glow Launch" });
    await d.getByLabel("Gross amount").fill("12500");
    await d.getByLabel("Order reference").fill(orderRef);
    await d.getByLabel("Orders").fill("25");
    await d.getByRole("button", { name: "Record revenue" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Actions for revenue ${orderRef}` }).waitFor();
  });

  await step("the same order reference cannot be counted twice", async () => {
    await page.getByRole("button", { name: "Record revenue" }).first().click();
    const d = dialog(page);
    await d.getByLabel("Client").selectOption({ label: "Nile Cosmetics" });
    await d.getByLabel("Gross amount").fill("999");
    await d.getByLabel("Order reference").fill(orderRef.toLowerCase());
    await d.getByRole("button", { name: "Record revenue" }).click();
    await d.getByText(/already recorded|duplicate|counted twice/i).first().waitFor();
    await d.getByRole("button", { name: "Cancel" }).click();
  });

  await step("records a refund against the revenue and shows it in history", async () => {
    await page.getByRole("button", { name: `Actions for revenue ${orderRef}` }).click();
    await page.getByRole("menuitem", { name: "Record refund" }).click();
    const d = dialog(page);
    await d.getByLabel("Refund amount").fill("500");
    await d.getByLabel("Reason").fill("Two returned orders");
    await d.getByRole("button", { name: "Record refund" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Actions for revenue ${orderRef}` }).click();
    await page.getByRole("menuitem", { name: "History" }).click();
    await dialog(page).getByText("Two returned orders").waitFor();
    await page.keyboard.press("Escape");
  });

  await step("voids the revenue with a reason; it leaves the active list", async () => {
    await page.getByRole("button", { name: `Actions for revenue ${orderRef}` }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    const d = dialog(page);
    await d.getByLabel("Reason").fill("Recorded against the wrong campaign");
    await d.getByRole("button", { name: "Void entry" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Actions for revenue ${orderRef}` }).waitFor({ state: "detached" });
    await page.goto(`${BASE}/finance/ledger?voided=1&q=${orderRef}`);
    await page.getByText(orderRef).first().waitFor();
  });

  await step("records an expense and adds a correction", async () => {
    await page.goto(`${BASE}/finance/ledger?tab=expenses`);
    await page.getByRole("button", { name: "Record expense" }).click();
    const d = dialog(page);
    await d.getByLabel("Client").selectOption({ label: "Nile Cosmetics" });
    await d.getByLabel("Campaign").selectOption({ label: "Summer Glow Launch" });
    await d.getByLabel("Category").selectOption("advertising");
    await d.getByLabel("Advertising platform").selectOption("meta");
    await d.getByLabel("Amount").fill("3000");
    await d.getByLabel("Description").fill(expenseDesc);
    await d.getByRole("button", { name: "Record expense" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Actions for expense ${expenseDesc}` }).click();
    await page.getByRole("menuitem", { name: "Add correction" }).click();
    const c = dialog(page);
    await c.getByLabel("Correction").fill("-250");
    await c.getByLabel("Reason").fill("Platform credit applied");
    await c.getByRole("button", { name: "Add correction" }).click();
    await c.waitFor({ state: "detached" });
    await page.getByRole("row").filter({ hasText: expenseDesc }).getByText("EGP 2,750.00").waitFor();
  });

  await step("exchange rate: add, then delete with confirmation", async () => {
    await page.goto(`${BASE}/finance/ledger?tab=rates`);
    await page.getByRole("button", { name: "Add rate" }).click();
    const d = dialog(page);
    await d.getByLabel("Currency").selectOption("GBP");
    await d.getByLabel(/^Rate/).fill("63.125");
    await d.getByLabel("Effective from").fill("2026-02-02");
    await d.getByRole("button", { name: "Save rate" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("cell", { name: "63.125" }).waitFor();
    await page.getByRole("button", { name: /Delete GBP rate/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete rate" }).click();
    await page.getByRole("cell", { name: "63.125" }).waitFor({ state: "detached" });
  });

  let summerId = "";
  await step("campaign plan: edit and see it in expected vs actual", async () => {
    summerId = await campaignId(page, "Summer Glow Launch");
    await page.goto(`${BASE}/finance/campaigns/${summerId}`);
    await page.getByRole("button", { name: "Edit plan" }).click();
    const d = dialog(page);
    await d.getByLabel("Expected other costs").fill("12000");
    await d.getByRole("button", { name: "Save plan" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByRole("row").filter({ hasText: "Other costs" }).getByRole("cell", { name: "EGP 12,000.00", exact: true }).waitFor();
  });

  await step("campaign plan rejects invalid amounts", async () => {
    await page.getByRole("button", { name: "Edit plan" }).click();
    const d = dialog(page);
    await d.getByLabel("Expected ad spend").fill("-5");
    await d.getByRole("button", { name: "Save plan" }).click();
    assert.ok(await d.getByText(/amount|positive|number/i).count() > 0);
    await d.getByRole("button", { name: "Cancel" }).click();
  });

  await step("platform figures: add, validate and delete", async () => {
    await page.getByRole("button", { name: "Add figures" }).click();
    const d = dialog(page);
    await d.locator("#pf-platform").selectOption("google");
    await d.getByLabel("Date").fill("2026-12-10");
    await d.getByLabel("Impressions").fill("1000");
    await d.getByLabel("Clicks").fill("2000");
    await d.getByRole("button", { name: "Save figures" }).click();
    await d.getByText("Clicks cannot exceed impressions").waitFor();
    await d.getByLabel("Clicks").fill("40");
    await d.getByLabel("Reported spend").fill("800");
    await d.getByRole("button", { name: "Save figures" }).click();
    await d.waitFor({ state: "detached" });
    const del = page.getByRole("button", { name: "Delete figures for Google Ads on 10 Dec 2026" });
    await del.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete figures" }).click();
    await del.waitFor({ state: "detached" });
  });

  let invoiceUrl = "";
  await step("invoice: create a draft with two lines", async () => {
    await page.goto(`${BASE}/finance/invoices`);
    await page.getByRole("button", { name: "New invoice" }).click();
    const d = dialog(page);
    await d.getByLabel("Client").selectOption({ label: "Cairo Roastery" });
    await d.getByLabel("Item 1 description").fill(`E2E retainer ${run}`);
    await d.getByLabel("Item 1 unit price").fill("10000");
    await d.getByRole("button", { name: /Add line|Add item/ }).click();
    await d.getByLabel("Item 2 description").fill("Extra shoot day");
    await d.getByLabel("Item 2 unit price").fill("2500");
    await d.getByRole("button", { name: "Create draft" }).click();
    await page.waitForURL(/\/finance\/invoices\/[0-9a-f-]{36}$/);
    invoiceUrl = page.url();
    await page.getByText("Draft", { exact: true }).first().waitFor();
  });

  await step("invoice: issue, part-pay, refuse an overpayment, download PDF", async () => {
    await page.getByRole("button", { name: "Issue invoice" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Issue invoice" }).click();
    await page.getByRole("button", { name: "Record payment" }).waitFor();
    await page.getByRole("button", { name: "Record payment" }).click();
    let d = dialog(page);
    await d.getByLabel(/^Amount/).fill("99999999");
    await d.getByRole("button", { name: "Record payment" }).click();
    await d.getByText(/exceed|more than|outstanding/i).first().waitFor();
    await d.getByLabel(/^Amount/).fill("5000");
    await d.getByRole("button", { name: "Record payment" }).click();
    await d.waitFor({ state: "detached" });
    await page.getByText("Partially Paid").first().waitFor();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "PDF" }).click()]);
    assert.match(download.suggestedFilename(), /^INV-\d{4}-\d{4}\.pdf$/);
    const res = await page.request.get(`${invoiceUrl}/pdf`);
    assert.equal(res.status(), 200);
    assert.equal((await res.body()).subarray(0, 5).toString(), "%PDF-");
  });

  await step("client billing profile saves", async () => {
    await page.goto(`${BASE}/finance/clients`);
    await page.getByRole("link", { name: "Cairo Roastery" }).click();
    await page.getByLabel("Payment terms (days)").fill("30");
    await page.getByRole("button", { name: "Save billing profile" }).click();
    await toast(page, "Billing profile saved");
    await page.reload();
    // react-hook-form fills uncontrolled inputs on hydration, so wait for the value rather than reading it once.
    await page.waitForFunction(() => document.querySelector("#fp-terms")?.value === "30", null, { timeout: 15000 });
  });

  await step("reports: preview and PDF/Excel exports", async () => {
    await page.goto(`${BASE}/finance/reports?scope=campaign&campaign=${summerId}`);
    await page.getByRole("heading", { name: "Campaign report — Summer Glow Launch" }).waitFor();
    const pdfHref = await page.getByRole("link", { name: "PDF" }).getAttribute("href");
    const xlsxHref = await page.getByRole("link", { name: "Excel" }).getAttribute("href");
    const pdf = await page.request.get(`${BASE}${pdfHref}`);
    assert.equal(pdf.status(), 200);
    assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
    const xlsx = await page.request.get(`${BASE}${xlsxHref}`);
    assert.equal(xlsx.status(), 200);
    assert.match(xlsx.headers()["content-type"], /spreadsheetml/);
    assert.equal((await xlsx.body()).subarray(0, 2).toString(), "PK");
    const agency = await page.request.get(`${BASE}/finance/reports/export?format=xlsx&scope=agency&range=ytd`);
    assert.equal(agency.status(), 200);
    const missing = await page.request.get(`${BASE}/finance/reports/export?format=pdf&scope=client`);
    assert.equal(missing.status(), 400);
  });

  await step("no client-side errors (finance manager)", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Operations manager: can read finance, cannot change it -----------------------
{
  const { ctx, page, errors } = await session("ops");
  current = page;
  await step("ops: ledger and dashboards are read-only", async () => {
    await page.goto(`${BASE}/finance/ledger`);
    await page.getByRole("heading", { name: "Revenue & Expenses" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Record revenue" }).count(), 0);
    await page.goto(`${BASE}/finance/campaigns`);
    await page.getByRole("link", { name: "Summer Glow Launch", exact: true }).click();
    await page.getByRole("heading", { name: "Expected vs actual" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /plan$/ }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Add figures" }).count(), 0);
    await page.goto(`${BASE}/finance/invoices`);
    assert.equal(await page.getByRole("button", { name: "New invoice" }).count(), 0);
  });
  await step("ops: can export reports", async () => {
    const res = await page.request.get(`${BASE}/finance/reports/export?format=pdf&scope=agency&range=ytd`);
    assert.equal(res.status(), 200);
  });
  await step("no client-side errors (ops)", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Designer: no finance access at all ------------------------------------------------
{
  const { ctx, page } = await session("designer");
  current = page;
  await step("designer: finance pages redirect to forbidden", async () => {
    for (const path of ["/finance", "/finance/ledger", "/finance/campaigns", "/finance/reports"]) {
      await page.goto(`${BASE}${path}`);
      await page.waitForURL(/\/forbidden/);
    }
  });
  await step("designer: exports and invoice PDFs are refused", async () => {
    assert.equal((await page.request.get(`${BASE}/finance/reports/export?format=xlsx&scope=agency`)).status(), 403);
    assert.equal((await page.request.get(`${BASE}/finance/invoices/00000000-0000-0000-0000-000000000000/pdf`)).status(), 403);
  });
  await ctx.close();
}

// ---- Signed out -------------------------------------------------------------------------
{
  const ctx = await browser.newContext();
  await step("signed out: exports require sign-in", async () => {
    const res = await ctx.request.get(`${BASE}/finance/reports/export?format=pdf&scope=agency`, { maxRedirects: 0 });
    assert.ok([401, 302, 307].includes(res.status()), `got ${res.status()}`);
  });
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(failed ? "\nFinance e2e: FAILED" : `\nFinance e2e: all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
