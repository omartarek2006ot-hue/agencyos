/**
 * Phase 5 end-to-end flows (Playwright) against the local ad-platform simulator:
 * OAuth connect (Meta, Google Ads, TikTok), account selection, campaign mapping
 * with duplicate names, manual and historical sync without duplicates, rate
 * limits with automatic retry through the cron endpoint, expired tokens,
 * disconnect, CSV imports with preview, attribution, alerts with webhook
 * delivery, notifications, forecasting, and permissions.
 *
 * Requires: the app at BASE_URL started with INTEGRATIONS_TEST_API_BASE pointing at
 * the simulator (tests/e2e/fake-ad-platforms.mjs), a freshly seeded database, and
 * DATABASE_URL (psql) for the checks that read rows directly.
 *   node tests/e2e/fake-ad-platforms.mjs &
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... CRON_SECRET=... DATABASE_URL=... node tests/e2e/automations.mjs
 *
 * Passing here shows the app works against the simulator's documented request and
 * response shapes. It does not show that the live platform APIs accept these calls.
 */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const FAKE = process.env.FAKE_ADS_URL ?? "http://127.0.0.1:4010";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
const CRON = process.env.CRON_SECRET;
const DB = process.env.DATABASE_URL;
if (!PASSWORD || !CRON || !DB) throw new Error("DEMO_USER_PASSWORD, CRON_SECRET and DATABASE_URL are required");

const sql = (q) => execFileSync("psql", [DB, "-Atq", "-c", q], { encoding: "utf8" }).trim();
const control = (body) => fetch(`${FAKE}/__control`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const cron = (secret = CRON) => fetch(`${BASE}/api/cron/automations`, { method: "POST", headers: { authorization: `Bearer ${secret}` } });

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
    results.push(`FAIL - ${name}: ${e.message.replace(/\s+/g, " ").slice(0, 300)}${seen}`);
    failed = true;
  }
};

async function session(who) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/(dashboard|portal)/, { timeout: 30000 });
  return { ctx, page, errors };
}
const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: 20000 });
const files = mkdtempSync(path.join(tmpdir(), "aos-e2e-"));
const file = (name, body) => { const p = path.join(files, name); writeFileSync(p, body); return p; };

await control({ reset: true });
const finishedRuns = () => Number(sql("select count(*) from ad_sync_runs where finished_at is not null"));
async function clickAndWaitForRun(page, name) {
  const before = finishedRuns();
  await page.getByRole("button", { name }).click();
  for (let i = 0; i < 100 && finishedRuns() <= before; i++) await page.waitForTimeout(200);
  assert.ok(finishedRuns() > before, "sync run did not finish");
  await page.waitForTimeout(300);
}
const lastPerf = (cols) => sql(`select ${cols} from ad_sync_runs where kind = 'performance' order by started_at desc limit 1`);
const apiRows = () => Number(sql("select count(*) from ad_performance_daily where source = 'api'"));

// ---- Owner: connect platforms -------------------------------------------------
{
  const { ctx, page, errors } = await session("owner");
  current = page;

  await step("settings shows setup status and no connections", async () => {
    await page.goto(`${BASE}/settings/integrations`);
    await page.getByText("No platforms connected").waitFor();
    await page.getByText("Token encryption key").waitFor();
    assert.equal(await page.getByText("/api/integrations/meta/callback").count(), 1, "redirect URI shown");
  });

  for (const [label, key] of [["Meta (Facebook & Instagram)", "meta"], ["Google Ads", "google"], ["TikTok Ads", "tiktok"]]) {
    await step(`OAuth connects ${label}`, async () => {
      await page.goto(`${BASE}/settings/integrations`);
      await page.getByRole("link", { name: new RegExp(`^Connect ${label.replace(/[()]/g, "\\$&")}`) }).click();
      await page.waitForURL(new RegExp(`connected=${key}`));
      await page.getByRole("status").filter({ hasText: `${label} connected` }).waitFor();
    });
  }

  await step("tokens are stored encrypted, never in plain text", async () => {
    assert.equal(sql("select count(*) from ad_platform_tokens"), "3");
    assert.equal(sql("select count(*) from ad_platform_tokens where token_enc like 'v1.%' and token_enc not like '%meta-%' and token_enc not like '%g-access%'"), "3");
    assert.equal(sql("select count(*) from ad_oauth_states"), "0", "OAuth states are single use");
  });

  await step("a forged OAuth callback is rejected", async () => {
    await page.goto(`${BASE}/api/integrations/meta/callback?code=stolen&state=forged`);
    await page.waitForURL(/error=state_mismatch/);
    await page.getByRole("alert").filter({ hasText: "could not be verified" }).waitFor();
  });

  await step("accounts discovered, including a Google manager's client account", async () => {
    await page.goto(`${BASE}/settings/integrations`);
    for (const id of ["act_5550001", "act_5550002", "1112223333", "4445556666", "7001"]) {
      await page.locator("tr", { hasText: id }).first().waitFor();
    }
  });

  await step("select an account and assign its client", async () => {
    const row = page.locator("tr", { hasText: "act_5550001" });
    await row.getByRole("combobox").selectOption({ label: "Nile Cosmetics" });
    await toast(page, "Client saved");
    await row.getByRole("checkbox").check();
    await toast(page, "will sync daily");
    assert.equal(sql("select is_selected from ad_accounts where external_account_id = 'act_5550001'"), "t");
  });
  assert.deepEqual(errors, []);
  await ctx.close();
}

// ---- Finance manager: campaigns, mapping, sync ------------------------------------
{
  const { ctx, page, errors } = await session("finance");
  current = page;

  await step("refresh campaigns lists platform campaigns", async () => {
    await page.goto(`${BASE}/finance/integrations`);
    await page.getByRole("button", { name: "Refresh campaigns" }).click();
    await toast(page, "campaign");
    await page.goto(`${BASE}/finance/integrations?tab=mapping`);
    await page.locator("tr", { hasText: "23850001" }).waitFor();
  });

  await step("campaigns with the same name stay separate and unmapped", async () => {
    const same = page.locator("tbody tr").filter({ hasText: "Winter | Prospecting" });
    assert.equal(await same.count(), 2);
    assert.equal(sql("select count(*) from ad_campaign_mappings"), "0");
  });

  await step("mapping offers only the account client's campaigns", async () => {
    const opts = await page.locator("tr", { hasText: "23850001" }).getByRole("combobox").locator("option").allInnerTexts();
    assert.ok(opts.some((o) => o.startsWith("Summer Glow Launch")), "Nile campaign offered");
    assert.ok(!opts.some((o) => o.includes("Cairo Roastery")), "other clients' campaigns hidden");
  });

  await step("map a platform campaign", async () => {
    const row = page.locator("tr", { hasText: "23850001" });
    await row.getByRole("combobox").selectOption({ label: "Summer Glow Launch · Nile Cosmetics" });
    await row.getByRole("button", { name: "Map" }).click();
    await toast(page, "Mapped");
    await row.getByText("Summer Glow Launch").waitFor();
  });

  await step("sync imports mapped campaigns only, as platform-reported rows", async () => {
    await page.goto(`${BASE}/finance/integrations`);
    await clickAndWaitForRun(page, "Sync last 7 days");
    assert.equal(apiRows(), 7);
    assert.equal(sql("select count(distinct external_campaign_id) from ad_performance_daily where source = 'api'"), "1");
    assert.equal(sql("select count(*) from ad_performance_daily where source='api' and raw_metrics is not null and reported_cpc is not null"), "7");
  });

  await step("syncing again creates no duplicates", async () => {
    await clickAndWaitForRun(page, "Sync last 7 days");
    assert.equal(apiRows(), 7);
    assert.equal(lastPerf("rows_inserted || '/' || rows_unchanged"), "0/7");
  });

  await step("history refresh validates the range and updates restated days", async () => {
    await page.getByRole("button", { name: "Refresh history…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("From").fill("2026-12-10");
    await dlg.getByLabel("To").fill("2026-12-01");
    await dlg.getByRole("button", { name: "Refresh" }).click();
    await dlg.getByText("on or after the start date").waitFor();
    await control({ restate: true });
    const to = sql("select (current_date - 1)::text"), from = sql("select (current_date - 7)::text");
    await dlg.getByLabel("From").fill(from);
    await dlg.getByLabel("To").fill(to);
    await dlg.getByRole("button", { name: "Refresh" }).click();
    await dlg.waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.equal(apiRows(), 7);
    assert.match(sql("select rows_updated::text from ad_sync_runs where kind = 'performance' order by started_at desc limit 1"), /^[1-7]$/);
  });

  await step("rate limits fail the run and schedule an automatic retry", async () => {
    await control({ platform: "meta", mode: "rate_limit", count: 50 });
    try {
      await clickAndWaitForRun(page, "Sync last 7 days");
      assert.equal(lastPerf("status || '|' || retryable || '|' || (next_retry_at is not null)"), "failed|true|true");
      await toast(page, "User request limit reached");
    } finally { await control({ platform: "meta", mode: "ok" }); }
  });

  await step("the cron endpoint refuses a wrong secret", async () => {
    assert.equal((await cron("wrong-secret-wrong-secret")).status, 401);
    assert.equal((await fetch(`${BASE}/api/cron/automations`, { method: "POST" })).status, 401);
  });

  await step("the cron endpoint runs due retries", async () => {
    sql("update ad_sync_runs set next_retry_at = now() - interval '1 minute' where status = 'failed' and next_retry_at is not null");
    const res = await cron();
    assert.equal(res.status, 200);
    assert.equal(sql("select status || '|' || attempt from ad_sync_runs where trigger = 'retry' order by started_at desc limit 1"), "succeeded|2");
    assert.equal(apiRows(), 7, "retry adds no duplicates");
  });

  await step("sync history shows runs with their logs", async () => {
    await page.goto(`${BASE}/finance/integrations?tab=history`);
    await page.locator("details summary").filter({ hasText: "attempt 2/3" }).first().waitFor();
  });

  await step("an expired token marks the connection and blocks syncing", async () => {
    await control({ platform: "meta", mode: "expired", count: 50 });
    try {
      await page.goto(`${BASE}/finance/integrations`);
      await clickAndWaitForRun(page, "Sync last 7 days");
      assert.equal(sql("select status from ad_platform_connections where platform = 'meta'"), "expired");
      assert.equal(lastPerf("retryable::text"), "false", "an expired login is not retried");
    } finally { await control({ platform: "meta", mode: "ok" }); }
  });

  await step("unmapping removes the data imported through the mapping", async () => {
    await page.goto(`${BASE}/finance/integrations?tab=mapping`);
    const row = page.locator("tr", { hasText: "23850001" });
    await row.getByRole("button", { name: "Unmap" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Unmap" }).click();
    await toast(page, "Mapping removed");
    assert.equal(apiRows(), 0);
  });

  // ---- Imports ----
  const sales = file("sales.csv", "Order Date,Client,Order Total,Currency,Order ID\n2026-12-01,Nile Cosmetics,\"1,250.00\",,E2E-9001\n05/12/2026,Nile Cosmetics,abc,,E2E-9002\n");
  const salesOk = file("sales-ok.csv", "Order Date,Client,Order Total,Currency,Order ID\n2026-12-01,Nile Cosmetics,\"1,250.00\",,E2E-9001\n2026-12-02,Nile Cosmetics,99.5,,E2E-9002\n2026-12-02,Nile Cosmetics,99.5,,e2e-9002\n");

  await step("an import with errors is previewed and blocked", async () => {
    await page.goto(`${BASE}/finance/integrations?tab=imports`);
    await page.waitForLoadState("networkidle");
    await page.locator("#import-kind").selectOption("sales");
    await page.setInputFiles("#import-file", sales);
    await page.getByRole("button", { name: "Check file" }).click();
    await page.getByText("1 with errors").waitFor();
    await page.getByText("Date: use YYYY-MM-DD").waitFor();
    assert.ok(await page.getByRole("button", { name: /^Import \d+/ }).isDisabled());
  });

  await step("a valid import saves rows once and skips repeats", async () => {
    await page.setInputFiles("#import-file", salesOk);
    await page.getByRole("button", { name: "Check file" }).click();
    await page.getByText("1 repeated in file").waitFor();
    await page.getByRole("button", { name: "Import 2 rows" }).click();
    await toast(page, "Imported 2 rows");
    assert.equal(sql("select count(*) from financial_revenues where order_reference ilike 'E2E-900%' and verification_status = 'unverified'"), "2");
  });

  await step("re-importing the same file needs confirmation and adds nothing", async () => {
    await page.setInputFiles("#import-file", salesOk);
    await page.getByRole("button", { name: "Check file" }).click();
    await page.getByText("This exact file was imported before").waitFor();
    await page.getByText("2 already recorded").waitFor();
    assert.ok(await page.getByRole("button", { name: /^Import \d+/ }).isDisabled());
  });

  // ---- Attribution ----
  await step("attribution shows the three sources side by side", async () => {
    await page.goto(`${BASE}/finance/integrations?tab=attribution&range=30d`);
    await page.getByRole("cell", { name: "Total", exact: true }).waitFor();
    await page.getByText("Not totalled (overlapping claims)").waitFor();
    await page.getByRole("cell", { name: /Summer Glow Launch/ }).waitFor();
    await page.getByText("Not attributed").waitFor();
  });

  await step("attribution model and windows change the split, not the total", async () => {
    const total = async () => (await page.locator("tr", { hasText: "Not totalled" }).locator("td").nth(2).innerText()).trim();
    const before = await total();
    await page.goto(`${BASE}/finance/integrations?tab=attribution&range=30d&model=first_touch`);
    await page.getByRole("cell", { name: "Total", exact: true }).waitFor();
    assert.equal(await total(), before);
  });

  await step("attribution settings validate the position shares", async () => {
    await page.goto(`${BASE}/finance/integrations?tab=attribution&range=30d`);
    await page.getByRole("button", { name: "Default settings" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Model").selectOption("position_based");
    await dlg.getByLabel("First touch share %").fill("70");
    await dlg.getByLabel("Last touch share %").fill("40");
    await dlg.getByRole("button", { name: "Save" }).click();
    await dlg.getByText("cannot exceed 100%").waitFor();
    await dlg.getByLabel("Last touch share %").fill("30");
    await dlg.getByRole("button", { name: "Save" }).click();
    await toast(page, "Default attribution settings saved");
  });

  // ---- Alerts ----
  await step("alerts list opens with seeded conditions and can be acknowledged", async () => {
    await page.goto(`${BASE}/finance/alerts`);
    await page.getByText("Invoice overdue:").first().waitFor();
    await page.getByRole("button", { name: "Acknowledge" }).first().click();
    await toast(page, "Alert acknowledged");
    await page.getByText(/Acknowledged by/).first().waitFor();
  });

  await step("alert rules validate and save", async () => {
    await page.goto(`${BASE}/finance/alerts?tab=rules`);
    const id = "#rule-overdue_invoice-t";
    await page.locator(id).fill("2.5");
    await page.locator("form", { has: page.locator(id) }).getByRole("button", { name: "Save" }).click();
    await page.getByText("Use whole days").waitFor();
    await page.locator(id).fill("3");
    await page.locator("form", { has: page.locator(id) }).getByRole("button", { name: "Save" }).click();
    await toast(page, "Alert rule saved");
    assert.equal(sql("select threshold::int from financial_alert_rules where kind = 'overdue_invoice'"), "3");
  });

  await step("webhook URLs to internal hosts are refused", async () => {
    await page.getByLabel(/Webhook URL/).fill("https://169.254.169.254/latest");
    await page.getByRole("button", { name: "Save delivery" }).click();
    await page.getByRole("alert").filter({ hasText: "public host name" }).waitFor();
  });

  await step("webhook delivery sends a test message and stores the URL encrypted", async () => {
    await page.getByLabel(/Webhook URL/).fill(`${FAKE}/webhook`);
    await page.getByLabel("Send new alerts").check();
    await page.getByRole("button", { name: "Save delivery" }).click();
    await toast(page, "Alert delivery saved");
    await page.getByRole("button", { name: "Send test" }).click();
    await toast(page, "Test message delivered");
    const st = await fakeState();
    assert.ok(st.received.some((r) => /test message/.test(r.text)), "simulator received the test");
    assert.equal(sql("select count(*) from org_secrets where value_enc like 'v1.%' and value_enc not like '%webhook%'"), "1");
  });

  await step("the scheduled run delivers open alerts to the webhook", async () => {
    const before = (await fakeState()).received.length;
    assert.equal((await cron()).status, 200);
    const st = await fakeState();
    assert.ok(st.received.length > before, "alerts delivered");
    assert.ok(st.received.at(-1).alerts.length >= 1);
  });

  // ---- Forecast ----
  await step("forecast renders and saves a snapshot", async () => {
    await page.goto(`${BASE}/finance/forecasting?horizon=3`);
    await page.getByText("Forecast by month").waitFor();
    await page.getByRole("button", { name: "Save snapshot" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("E2E forecast");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await toast(page, "Forecast saved");
    await page.locator("details summary", { hasText: "E2E forecast" }).waitFor();
    assert.equal(sql("select count(*) from financial_forecast_lines l join financial_forecasts f on f.id = l.forecast_id where f.name = 'E2E forecast' and l.metric = 'net_revenue'"), "3");
  });

  assert.deepEqual(errors, []);
  await ctx.close();
}

// ---- Owner: disconnect, notifications ---------------------------------------------
{
  const { ctx, page, errors } = await session("owner");
  current = page;

  await step("the expired Meta login offers Reconnect; disconnect deletes its token", async () => {
    await page.goto(`${BASE}/settings/integrations`);
    const row = page.locator("tr", { hasText: "Meta (Facebook & Instagram)" }).first();
    await row.getByRole("link", { name: "Reconnect" }).waitFor();
    await row.getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
    await toast(page, "Disconnected");
    assert.equal(sql("select count(*) from ad_platform_tokens t join ad_platform_connections c on c.id = t.connection_id where c.platform = 'meta'"), "0");
    assert.equal(sql("select count(*) from ad_accounts where platform = 'meta' and is_selected"), "0");
  });

  await step("notification bell lists notifications and marks them read", async () => {
    await page.goto(`${BASE}/dashboard`);
    const bell = page.locator("aside").getByRole("button", { name: /Notifications/ });
    await bell.click();
    await page.getByText("Mark all read").click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    const uid = sql("select id from auth.users where email = 'owner@demo.muse.test'");
    assert.equal(sql(`select count(*) from notifications where user_id = '${uid}' and read_at is null`), "0");
  });

  await step("notification preferences turn a kind off", async () => {
    await page.goto(`${BASE}/settings/notifications`);
    await page.getByLabel(/Payment received/).uncheck();
    await toast(page, "Notifications turned off");
    assert.equal(sql("select count(*) from notification_preferences where kind = 'payment_received' and not in_app"), "1");
  });
  assert.deepEqual(errors, []);
  await ctx.close();
}

// ---- Permissions ----------------------------------------------------------------
await step("roles without finance access cannot open automations pages", async () => {
  const { ctx, page } = await session("designer");
  current = page;
  for (const p of ["/finance/integrations", "/finance/alerts", "/finance/forecasting", "/settings/integrations"]) {
    await page.goto(`${BASE}${p}`);
    await page.waitForURL(/forbidden|dashboard/);
  }
  await ctx.close();
});

await step("account managers can read results but cannot connect platforms or import", async () => {
  const { ctx, page } = await session("am");
  current = page;
  const res = await page.request.get(`${BASE}/api/integrations/meta/connect`, { maxRedirects: 0 });
  assert.ok([302, 303, 307].includes(res.status()), `status ${res.status()}`);
  assert.match(res.headers().location, /error=forbidden/);
  await page.goto(`${BASE}/finance/integrations?tab=imports`);
  await page.getByText("Importing files needs permission").waitFor();
  await page.goto(`${BASE}/settings/integrations`);
  await page.waitForURL(/forbidden/);
  await ctx.close();
});

await step("the client portal shows the notification bell", async () => {
  const { ctx, page } = await session("client");
  current = page;
  await page.getByRole("button", { name: /Notifications/ }).waitFor();
  await ctx.close();
});

await browser.close();
console.log(results.join("\n"));
if (failed) process.exit(1);
console.log(`All ${results.length} automation checks passed (against the local simulator, not the live platform APIs).`);
