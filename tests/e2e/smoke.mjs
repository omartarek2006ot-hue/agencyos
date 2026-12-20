/**
 * End-to-end smoke test (Playwright). Requires the app running at BASE_URL
 * against a database seeded with `npm run seed:demo`.
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... node tests/e2e/smoke.mjs
 */
import { createRequire } from "node:module";
// Uses the project-local or globally installed Playwright.
const { chromium } = createRequire(import.meta.url)("playwright");
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR;
if (!PASSWORD) throw new Error("DEMO_USER_PASSWORD is required");

const browser = await chromium.launch();
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(`ok - ${name}`); }
  catch (e) { results.push(`FAIL - ${name}: ${e.message}`); }
};

async function login(page, who) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30000 });
}

// ---- Owner ------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await step("unauthenticated users are redirected to login", async () => {
    await page.goto(`${BASE}/dashboard`);
    assert.match(page.url(), /\/login\?next=%2Fdashboard/);
  });
  await step("invalid credentials show an error", async () => {
    await page.getByLabel("Email").fill("owner@demo.muse.test");
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText("Invalid email or password.").waitFor();
  });
  await step("owner signs in and sees the dashboard", async () => {
    await login(page, "owner");
    await page.getByRole("heading", { name: /Good to see you, Laila/ }).waitFor();
    await page.getByText("Active clients").waitFor();
  });
  await step("dashboard KPIs reflect seeded data", async () => {
    const card = page.locator("a", { hasText: "Active clients" });
    assert.match(await card.innerText(), /\n3\n/);
    const overdue = await page.locator("a", { hasText: "Overdue tasks" }).innerText();
    assert.match(overdue, /\n2\n/, overdue);
    const out = await page.locator("a", { hasText: "Outstanding payments" }).innerText();
    assert.match(out, /EGP/);
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dashboard-owner.png`, fullPage: true });

  await step("date range filter updates the URL", async () => {
    await page.getByLabel("Date range").selectOption("ytd");
    await page.waitForURL(/range=ytd/);
    await page.getByText(/Year to date/).first().waitFor();
  });
  await step("quick action: validation blocks an empty client", async () => {
    await page.getByRole("button", { name: "Add client" }).click();
    await page.getByRole("button", { name: "Create client" }).click();
    await page.getByText("Company name is required").waitFor();
  });
  await step("quick action: create a client", async () => {
    await page.getByLabel("Company name").fill("Pyramid Telecom");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Create client" }).click();
    await page.getByText("Enter a valid email").waitFor();
    await page.getByLabel("Email").fill("hello@pyramid.example");
    await page.getByRole("button", { name: "Create client" }).click();
    await page.getByText("Client “Pyramid Telecom” created.").waitFor();
    await page.getByText(/created client.*Pyramid Telecom/).first().waitFor({ timeout: 10000 });
  });
  await step("quick action: create a task linked to a project", async () => {
    await page.getByRole("button", { name: "Create task" }).click();
    await page.getByLabel("Title").fill("Prepare launch report");
    await page.getByLabel("Project").selectOption({ label: "Summer Glow Launch" });
    await page.getByLabel("Assignee").selectOption({ label: "Karim Mostafa" });
    await page.getByRole("button", { name: "Create task" }).last().click();
    await page.getByText("Task “Prepare launch report” created.").waitFor();
  });
  await step("users & permissions lists all members and the matrix", async () => {
    await page.goto(`${BASE}/settings/users`);
    await page.getByRole("heading", { name: "Users & Permissions" }).waitFor();
    assert.equal(await page.locator("tbody").first().locator("tr").count(), 8);
    await page.getByText("client@demo.muse.test").waitFor();
    await page.getByText("users.manage").waitFor();
  });
  await step("owner adds a member and gets a temporary password", async () => {
    await page.getByRole("button", { name: "Add member" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Full name").fill("Rana Magdy");
    await dialog.getByLabel("Email").fill("rana@demo.muse.test");
    await dialog.getByLabel("Role").selectOption("designer");
    await page.getByRole("button", { name: "Add member" }).last().click();
    await page.getByText("Share these sign-in details").waitFor();
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByText("rana@demo.muse.test").waitFor();
  });
  await step("role change asks for confirmation and can be cancelled", async () => {
    await page.getByLabel("Role for Rana Magdy").selectOption("photographer");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.getByLabel("Role for Rana Magdy").inputValue(), "designer");
  });
  await step("owner changes a member's role after confirming", async () => {
    await page.getByLabel("Role for Rana Magdy").selectOption("photographer");
    await page.getByRole("button", { name: "Change role" }).click();
    await page.getByText("Member updated.").first().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Role for Rana Magdy"]')?.value === "photographer");
  });
  await step("owner suspends and reactivates a member", async () => {
    await page.getByRole("button", { name: "Actions for Rana Magdy" }).click();
    await page.getByRole("menuitem", { name: "Suspend access" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Suspend" }).click();
    await page.getByRole("row", { name: /Rana Magdy/ }).getByText("Suspended").waitFor();
    await page.getByRole("button", { name: "Actions for Rana Magdy" }).click();
    await page.getByRole("menuitem", { name: "Reactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate" }).click();
    await page.getByRole("row", { name: /Rana Magdy/ }).getByText("Active").waitFor();
  });
  await step("owner removes a member after confirming", async () => {
    await page.getByRole("button", { name: "Actions for Rana Magdy" }).click();
    await page.getByRole("menuitem", { name: "Remove from organization" }).click();
    await page.getByRole("button", { name: "Remove member" }).click();
    await page.getByText(/Member removed/).waitFor();
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/users-permissions.png`, fullPage: false });
  await step("audit log records changes", async () => {
    await page.goto(`${BASE}/settings/audit`);
    await page.getByText("Pyramid Telecom").first().waitFor();
  });
  await step("AI assistant page loads (chat, or setup steps when no key is configured)", async () => {
    await page.goto(`${BASE}/ai`);
    await page.getByRole("heading", { name: "AI Assistant" }).waitFor();
    await page.locator("#ai-input, :text('ANTHROPIC_API_KEY')").first().waitFor();
  });
  await step("no client-side runtime errors", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Designer (restricted role) ---------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await step("designer signs in", () => login(page, "designer"));
  await step("designer sees no finance or admin navigation", async () => {
    const nav = await page.getByRole("navigation", { name: "Main" }).innerText();
    assert.ok(!nav.includes("Financial Intelligence"), "finance visible");
    assert.ok(!nav.includes("Users & Permissions"), "users visible");
    assert.ok(nav.includes("Tasks"));
  });
  await step("designer sees billing KPIs as restricted", async () => {
    await page.getByText("Active clients").waitFor();
    assert.ok((await page.getByText("Restricted").count()) >= 2);
  });
  await step("designer cannot add clients (no button)", async () => {
    assert.equal(await page.getByRole("button", { name: "Add client" }).count(), 0);
  });
  await step("designer is blocked from admin pages", async () => {
    await page.goto(`${BASE}/settings/users`);
    await page.waitForURL(/\/forbidden/);
  });
  await ctx.close();
}

// ---- Password management ------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const NEW_PASSWORD = "Temporary-Pass-2027";
  const changePassword = async (current, next) => {
    await page.goto(`${BASE}/settings/profile`);
    await page.getByLabel("Current password").fill(current);
    await page.getByLabel(/^New password/).fill(next);
    await page.getByLabel("Confirm new password").fill(next);
    await page.getByRole("button", { name: "Update password" }).click();
  };
  await step("forgot password gives a generic answer", async () => {
    await page.goto(`${BASE}/forgot-password`);
    await page.getByLabel("Email").fill("nobody-here@demo.muse.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByText("If an account exists for that email").waitFor();
  });
  await step("photographer signs in", () => login(page, "photo"));
  await step("weak new password is rejected client-side", async () => {
    await changePassword(PASSWORD, "short");
    await page.getByText(/at least 10 characters/).waitFor();
  });
  await step("wrong current password is rejected", async () => {
    await changePassword("Not-the-password-1", NEW_PASSWORD);
    await page.getByText("Current password is incorrect.").first().waitFor();
  });
  await step("password change succeeds and the new password works", async () => {
    await changePassword(PASSWORD, NEW_PASSWORD);
    await page.getByText("Password updated.").waitFor();
    await ctx.clearCookies();
    await page.goto(`${BASE}/login`);
    await page.getByLabel("Email").fill("photo@demo.muse.test");
    await page.getByLabel("Password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 30000 });
  });
  await step("password is restored", async () => {
    await changePassword(NEW_PASSWORD, PASSWORD);
    await page.getByText("Password updated.").waitFor();
  });
  await ctx.close();
}

// ---- Finance manager + mobile layout ------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await step("finance manager signs in on mobile", () => login(page, "finance"));
  await step("mobile navigation drawer opens", async () => {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("button", { name: /Financial Intelligence/ }).waitFor();
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mobile-nav.png` });
  await step("sign out returns to login", async () => {
    await page.getByRole("button", { name: /Hany Samir/ }).last().click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL(/\/login/);
  });
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL"));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
