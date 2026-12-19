/**
 * Phase 4 end-to-end flows (Playwright): content planner, production manager,
 * media library uploads, the approvals workflow across rounds (team → client
 * portal → revision → approver), the client portal (approvals, content,
 * invoices) and creative-studio permissions.
 * Requires the app at BASE_URL and a freshly seeded database (`npm run seed:demo`).
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... node tests/e2e/creative.mjs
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
  await page.waitForURL(who === "client" ? /\/portal$/ : /\/dashboard/, { timeout: 30000 });
  current = page;
  return { ctx, page, errors };
}

const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: 15000 });
const dialog = (page) => page.getByRole("dialog");
const run = Date.now().toString(36).toUpperCase();
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
// 2×2 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
const fileTitle = `e2e upload ${run}`.toLowerCase();
let approvalUrl = "";
const postTitle = `E2E post ${run}`;

// ---- Designer: plan, produce, upload, send for approval ---------------------------
{
  const { ctx, page, errors } = await session("designer");

  await step("content: required fields are validated", async () => {
    await page.goto(`${BASE}/studio/content?view=list`);
    await page.getByRole("button", { name: "Plan content" }).first().click();
    await dialog(page).getByRole("button", { name: "Add to plan" }).click();
    for (const id of ["#cf-title", "#cf-client", "#cf-date"]) {
      await page.locator(`${id}[aria-invalid="true"]`).waitFor({ timeout: 5000 });
    }
  });
  await step("content: a writer cannot pick Approved by hand", async () => {
    const options = await page.locator("#cf-status option").allInnerTexts();
    assert.ok(!options.includes("Approved"), options.join(","));
  });
  await step("content: plan a post", async () => {
    await page.fill("#cf-title", postTitle);
    await page.selectOption("#cf-client", { label: "Nile Cosmetics" });
    await page.selectOption("#cf-project", { label: "Summer Glow Launch" });
    await page.selectOption("#cf-platform", "tiktok");
    await page.selectOption("#cf-type", "short");
    await page.fill("#cf-date", inDays(3));
    await page.fill("#cf-time", "19:00");
    await page.fill("#cf-caption", "E2E caption");
    await dialog(page).getByRole("button", { name: "Add to plan" }).click();
    await toast(page, "added to the plan");
    await page.getByText(postTitle, { exact: true }).waitFor();
  });
  await step("content: status changes from the list", async () => {
    await page.getByLabel(`Status of ${postTitle}`).selectOption("drafting");
    await page.waitForLoadState("networkidle");
    await page.reload();
    assert.equal(await page.getByLabel(`Status of ${postTitle}`).inputValue(), "drafting");
  });

  await step("production: end before start is refused", async () => {
    await page.goto(`${BASE}/studio/production`);
    await page.getByRole("button", { name: "Schedule production" }).first().click();
    await page.fill("#pj-title", `E2E shoot ${run}`);
    await page.selectOption("#pj-project", { index: 1 });
    await page.fill("#pj-date", inDays(4));
    await page.fill("#pj-start", "15:00");
    await page.fill("#pj-end", "11:00");
    await dialog(page).getByRole("button", { name: "Schedule" }).click();
    await page.locator('#pj-end[aria-invalid="true"]').waitFor({ timeout: 5000 });
  });
  await step("production: schedule a shoot and open it", async () => {
    await page.fill("#pj-end", "18:00");
    await page.fill("#pj-location", "E2E studio");
    await dialog(page).getByRole("button", { name: "Schedule" }).click();
    await page.waitForURL(/\/studio\/production\/[0-9a-f-]{36}$/, { timeout: 15000 });
    await page.getByRole("heading", { name: `E2E shoot ${run}` }).waitFor();
    await page.getByText("15:00–18:00").waitFor();
  });
  await step("production: add crew and deliver", async () => {
    await page.locator("#crew-user").selectOption({ label: "Salma Ibrahim" });
    await page.fill("#crew-role", "Camera");
    await page.getByRole("button", { name: "Add to crew" }).click();
    await toast(page, "Crew member added");
    await page.getByText("Camera", { exact: true }).waitFor();
    await page.getByLabel(`Stage of E2E shoot ${run}`).selectOption("delivered");
    await toast(page, "Marked as delivered");
    await page.locator("dt").filter({ hasText: /^Delivered$/ }).waitFor();
  });

  await step("media: upload requires a client and a file", async () => {
    await page.goto(`${BASE}/studio/media`);
    await page.getByRole("button", { name: "Upload files" }).first().click();
    await dialog(page).getByRole("button", { name: /^Upload/ }).click();
    await dialog(page).getByText("Choose a client").last().waitFor();
    await dialog(page).getByText("Choose at least one file").waitFor();
  });
  await step("media: upload an image to a client and project", async () => {
    await page.selectOption("#mu-client", { label: "Nile Cosmetics" });
    await page.selectOption("#mu-project", { label: "Summer Glow Launch" });
    await page.fill("#mu-tags", "E2E, Hero");
    await page.setInputFiles('input[type="file"]', { name: `e2e-upload-${run}.png`, mimeType: "image/png", buffer: PNG });
    await dialog(page).getByRole("button", { name: /^Upload/ }).click();
    await toast(page, "File uploaded");
    await page.getByRole("link", { name: `Preview ${fileTitle}` }).waitFor();
  });
  await step("media: filter by tag and edit details in the preview", async () => {
    await page.goto(`${BASE}/studio/media?tag=e2e`);
    await page.getByRole("link", { name: `Preview ${fileTitle}` }).click();
    await page.waitForURL(/asset=/);
    await page.waitForFunction(() => document.querySelector("#ma-tags")?.value === "e2e, hero", null, { timeout: 15000 });
    await page.fill("#ma-title", `E2E selects ${run}`);
    await page.fill("#ma-tags", "e2e, hero, final");
    await dialog(page).getByRole("button", { name: "Save details" }).click();
    await toast(page, "File details saved");
    await dialog(page).locator("img").first().waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: `Preview E2E selects ${run}` }).waitFor();
  });
  await step("media: select files and send them for approval", async () => {
    await page.getByRole("checkbox", { name: `Select E2E selects ${run}` }).click();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await page.fill("#ap-title", `E2E approval ${run}`);
    assert.equal(await page.locator("#ap-project option:checked").innerText(), "Summer Glow Launch");
    await page.fill("#ap-note", "Round one from e2e");
    await dialog(page).getByRole("button", { name: "Send for approval" }).click();
    await page.waitForURL(/\/studio\/approvals\/[0-9a-f-]{36}$/, { timeout: 15000 });
    approvalUrl = page.url().replace(BASE, "");
    await page.getByText("Awaiting review").first().waitFor();
  });
  await step("approvals: a designer can comment but not decide", async () => {
    assert.equal(await page.getByRole("radiogroup").count(), 0);
    await page.fill("#dc-comment", `Internal e2e note ${run}`);
    await page.getByLabel("Internal note (hidden from the client)").check();
    await page.getByRole("button", { name: "Add internal note" }).click();
    await toast(page, "Comment added");
    await page.getByText(`Internal e2e note ${run}`).waitFor();
  });
  await step("media: files in an approval cannot be deleted", async () => {
    await page.goto(`${BASE}/studio/media?tag=e2e`);
    await page.getByRole("link", { name: `Preview E2E selects ${run}` }).click();
    await dialog(page).getByText("part of an approval").waitFor();
    assert.equal(await dialog(page).getByRole("button", { name: "Delete" }).count(), 0);
  });
  await step("designer: no page errors", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Client portal: review and request changes -----------------------------------
const portalUrl = () => approvalUrl.replace("/studio/", "/portal/");
{
  const { ctx, page, errors } = await session("client");
  await step("portal: client lands on the portal and staff pages redirect there", async () => {
    assert.match(page.url(), /\/portal$/);
    for (const path of ["/dashboard", "/studio/media", "/finance"]) {
      await page.goto(`${BASE}${path}`);
      await page.waitForURL(/\/portal$/);
    }
  });
  await step("portal: the new request is listed and opens with its file", async () => {
    await page.goto(`${BASE}/portal/approvals`);
    await page.getByRole("link", { name: `E2E approval ${run}` }).click();
    await page.waitForURL(/\/portal\/approvals\//);
    await page.getByRole("heading", { name: `E2E approval ${run}` }).waitFor();
    await page.locator(`img[alt="E2E selects ${run}"]`).waitFor();
  });
  await step("portal: internal notes are not visible to the client", async () => {
    assert.equal(await page.getByText(`Internal e2e note ${run}`).count(), 0);
    assert.equal(await page.getByText("Internal note").count(), 0);
  });
  await step("portal: requesting changes needs an explanation", async () => {
    await page.getByRole("radio", { name: "Changes" }).click();
    await page.getByRole("button", { name: "Request changes" }).click();
    await page.getByText("Explain what needs to change").first().waitFor();
  });
  await step("portal: client requests changes", async () => {
    await page.fill("#dc-comment", `Brighter please ${run}`);
    await page.getByRole("button", { name: "Request changes" }).click();
    await toast(page, "Changes requested");
    await page.getByText("the team is working on your changes").waitFor();
    await page.getByText(`Brighter please ${run}`).waitFor();
  });
  await step("portal: approved content and invoices are shown", async () => {
    await page.goto(`${BASE}/portal/content`);
    await page.getByRole("heading", { name: "Content schedule" }).waitFor();
    await page.goto(`${BASE}/portal/invoices`);
    const href = await page.getByRole("link", { name: /Download .* as PDF/ }).first().getAttribute("href");
    const pdf = await page.request.get(`${BASE}${href}`);
    assert.equal(pdf.status(), 200);
    assert.match(pdf.headers()["content-type"], /application\/pdf/);
    assert.equal((await pdf.body()).subarray(0, 4).toString(), "%PDF");
  });
  await step("portal: other invoices and staff PDFs are refused", async () => {
    assert.equal((await page.request.get(`${BASE}/portal/invoices/00000000-0000-0000-0000-000000000000/pdf`)).status(), 404);
    assert.equal((await page.request.get(`${BASE}/finance/invoices/00000000-0000-0000-0000-000000000000/pdf`)).status(), 403);
  });
  await step("portal: no page errors", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Designer: revision round --------------------------------------------------------
{
  const { ctx, page, errors } = await session("designer");
  await step("approvals: a revision needs files", async () => {
    await page.goto(`${BASE}${approvalUrl}`);
    await page.getByRole("button", { name: "Submit revision" }).click();
    await page.fill("#rs-note", "Brighter version");
    await dialog(page).getByRole("button", { name: "Submit revision" }).click();
    await dialog(page).getByText("Select the revised files").waitFor();
  });
  await step("approvals: submit round 2", async () => {
    await dialog(page).getByLabel(`E2E selects ${run}`).check();
    await dialog(page).getByRole("button", { name: "Submit revision" }).click();
    await toast(page, "Revision submitted");
    await page.getByText("Approval · round 2").waitFor();
  });
  await step("designer: no page errors", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Creative director: records the client's approval ------------------------------
{
  const { ctx, page, errors } = await session("cd");
  await step("approvals: an approver records approval on the client's behalf", async () => {
    await page.goto(`${BASE}${approvalUrl}`);
    await page.getByRole("radio", { name: "Approve" }).click();
    await page.getByText("on the client's behalf").waitFor();
    await page.fill("#dc-comment", "Approved by phone");
    await page.getByRole("button", { name: "Approve", exact: true }).last().click();
    await toast(page, "Approved");
    await page.getByText("on behalf of Nile Cosmetics").waitFor();
    assert.equal(await page.getByRole("radiogroup").count(), 0);
  });
  await step("calendar: studio items appear on the calendar", async () => {
    await page.goto(`${BASE}/calendar?show=studio&view=month&date=${inDays(3)}`);
    await page.getByRole("link", { name: new RegExp(postTitle) }).first().waitFor();
  });
  await step("cd: no page errors", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Client sees the decision ----------------------------------------------------------
{
  const { ctx, page } = await session("client");
  await step("portal: the client sees the approval and history", async () => {
    await page.goto(`${BASE}${portalUrl()}`);
    await page.getByText("You approved this work.").waitFor();
    assert.equal(await page.getByRole("radiogroup").count(), 0);
  });
  await ctx.close();
}

// ---- Roles without creative access -------------------------------------------------
{
  const { ctx, page } = await session("finance");
  await step("finance: creative studio pages are forbidden", async () => {
    for (const path of ["/studio/content", "/studio/production", "/studio/media", "/studio/approvals"]) {
      await page.goto(`${BASE}${path}`);
      await page.waitForURL(/\/forbidden/);
    }
  });
  await step("finance: portal pages send staff back to the app", async () => {
    await page.goto(`${BASE}/portal`);
    await page.waitForURL(/\/dashboard/);
    assert.equal((await page.request.get(`${BASE}/portal/invoices/00000000-0000-0000-0000-000000000000/pdf`)).status(), 403);
  });
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(failed ? "\nCreative e2e: FAILED" : `\nCreative e2e: all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
