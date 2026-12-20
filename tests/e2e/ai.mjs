/**
 * Phase 6 end-to-end flows (Playwright) for the AI assistant, against the local
 * stand-in for the Anthropic API (tests/e2e/fake-anthropic.mjs): asking questions,
 * tool calls with the user's permissions, streamed answers with their sources,
 * multi-turn replay, the figure check, refusals and API errors, stopping an
 * answer, drafting briefs and reports, renaming and deleting conversations,
 * privacy between users, usage totals and the API route's guards.
 *
 * Requires: the app at BASE_URL started with ANTHROPIC_API_KEY set to any value and
 * ANTHROPIC_BASE_URL=http://127.0.0.1:4020 (exported in the shell, so it wins over
 * any value already in the environment), a freshly seeded database, and DATABASE_URL.
 *   node tests/e2e/fake-anthropic.mjs &
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... DATABASE_URL=... node tests/e2e/ai.mjs
 *
 * Passing here shows the app's side of the integration works against the
 * documented streaming protocol. It does not show that the live Anthropic API
 * accepted these requests, or how good the real model's answers are.
 */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const FAKE = process.env.FAKE_ANTHROPIC_URL ?? "http://127.0.0.1:4020";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
const DB = process.env.DATABASE_URL;
if (!PASSWORD || !DB) throw new Error("DEMO_USER_PASSWORD and DATABASE_URL are required");

const sql = (q) => execFileSync("psql", [DB, "-Atq", "-c", q], { encoding: "utf8" }).trim();
const control = (body) => fetch(`${FAKE}/__control`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());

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
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|aborted|AbortError/i.test(m.text())) errors.push(m.text()); });
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/(dashboard|portal)/, { timeout: 30000 });
  current = page;
  return { ctx, page, errors };
}
const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: 20000 });
const answers = (page) => page.getByText("Based on:");
async function ask(page, text) {
  await page.locator("#ai-input").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}
const lastAssistant = () => sql(`select status || '|' || jsonb_array_length(sources) || '|' || unverified::text from ai_messages where role = 'assistant' order by id desc limit 1`);

await control({ reset: true });
const owner = await session("owner");
const { page } = owner;
let convId = "";

await step("the assistant opens with starters, a brief form and a report form", async () => {
  await page.goto(`${BASE}/ai`);
  await page.getByRole("heading", { name: "AI Assistant" }).waitFor();
  await page.getByRole("button", { name: /^Which campaigns are losing money/ }).waitFor();
  await page.locator("#brief-project").waitFor();
  await page.locator("#report-client").waitFor();
  await page.getByRole("link", { name: "Usage" }).waitFor();
});

await step("a question runs AgencyOS tools and streams an answer with its sources", async () => {
  await page.getByRole("button", { name: /^Which campaigns are losing money/ }).click();
  await answers(page).first().waitFor({ timeout: 30000 });
  await page.getByRole("link", { name: /Campaign financials/ }).first().waitFor();
  await page.waitForURL(/\/ai\?c=/);
  convId = new URL(page.url()).searchParams.get("c");
  assert.match(convId, /^[0-9a-f-]{36}$/);
  assert.equal(lastAssistant().split("|").slice(0, 2).join("|"), "complete|1");
});

await step("requests use the configured model, adaptive thinking, effort, refusal fallbacks and eager tool input", async () => {
  const { requests } = await fakeState();
  assert.ok(requests.length >= 2, "expected a tool round and an answer round");
  for (const r of requests) {
    assert.equal(r.apiKey, "present");
    assert.equal(r.model, "claude-opus-5-5");
    assert.equal(r.stream, true);
    assert.deepEqual(r.thinking, { type: "adaptive" });
    assert.equal(r.effort, "medium");
    assert.equal(r.fallbacks, "default");
    assert.match(r.beta ?? "", /server-side-fallback-2026-07-01/);
    assert.equal(r.eager, true);
    assert.equal(r.system.length, 2, "stable prompt, then the per-request context block");
    assert.ok(r.tools.includes("campaign_performance"));
  }
  assert.deepEqual(requests[1].roles, ["user", "assistant", "user"], "tool results go back with the assistant turn unchanged");
});

await step("a follow-up replays the earlier turn, thinking signatures included", async () => {
  await control({ reset: true });
  await ask(page, "Who on the team is busy this week?");
  await page.getByText(/The busiest person is/).waitFor({ timeout: 30000 });
  await page.getByRole("link", { name: /Workload for \d+ team members/ }).waitFor({ timeout: 30000 });
  await answers(page).nth(1).waitFor({ timeout: 30000 });
  const { requests } = await fakeState();
  assert.ok(requests[0].replayedSignatures.length >= 2, `expected replayed signatures, got ${JSON.stringify(requests[0].replayedSignatures)}`);
  assert.equal(requests[0].roles[0], "user");
  assert.equal(sql(`select count(*) from ai_messages where conversation_id = '${convId}'`), "4");
});

await step("figures that match no AgencyOS data are flagged under the answer and stored", async () => {
  await control({ mode: "invent" });
  await ask(page, "What was revenue last quarter?");
  await page.getByText("Not found in AgencyOS data:").waitFor({ timeout: 30000 });
  await page.getByText(/EGP 987,654\.32, 41\.7%/).waitFor();
  assert.match(lastAssistant(), /EGP 987,654\.32/);
});

await step("a refusal is shown as declined, not as an answer", async () => {
  await control({ mode: "refusal" });
  await ask(page, "Tell me something you would refuse.");
  await page.getByText("The assistant declined to answer this request.").waitFor({ timeout: 30000 });
  assert.equal(lastAssistant().split("|")[0], "refused");
});

await step("an API key problem is explained and the question is kept", async () => {
  await control({ mode: "auth" });
  await ask(page, "How is the agency doing?");
  await page.getByText(/rejected the server's API key/).first().waitFor({ timeout: 30000 });
  assert.equal(lastAssistant().split("|")[0], "error");
});

await step("an overloaded API is retried, then reported", async () => {
  await control({ reset: true, mode: "overloaded" });
  await control({ mode: "overloaded" });
  await ask(page, "How is the agency doing?");
  await page.getByText(/returned an error \(529\)/).first().waitFor({ timeout: 60000 });
  const { requests } = await fakeState();
  assert.ok(requests.length >= 2, `expected retries, saw ${requests.length} request(s)`);
});

await step("Stop ends an answer mid-stream and keeps nothing partial", async () => {
  await control({ mode: "slow" });
  const before = sql(`select count(*) from ai_messages where role = 'assistant' and status = 'complete'`);
  await ask(page, "Give me the agency overview.");
  await page.getByRole("button", { name: "Stop" }).click({ timeout: 15000 });
  await toast(page, "Stopped");
  await page.getByRole("button", { name: "Send" }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(sql(`select count(*) from ai_messages where role = 'assistant' and status = 'complete'`), before);
});

await step("a conversation can be renamed and deleted", async () => {
  await control({ reset: true });
  await page.goto(`${BASE}/ai?c=${convId}`);
  await page.getByRole("button", { name: /^Options for / }).first().click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.locator("#conv-title").fill("Campaign check (renamed)");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("Campaign check (renamed)").first().waitFor();
  assert.equal(sql(`select title from ai_conversations where id = '${convId}'`), "Campaign check (renamed)");
  await page.getByRole("button", { name: "Options for Campaign check (renamed)" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete" }).last().click();
  await page.waitForURL((u) => !u.search.includes(convId));
  assert.equal(sql(`select count(*) from ai_messages where conversation_id = '${convId}'`), "0");
});

await step("the brief form drafts a campaign brief from project data", async () => {
  await control({ reset: true });
  await page.goto(`${BASE}/ai`);
  const option = await page.locator("#brief-project option").nth(1).getAttribute("value");
  await page.locator("#brief-project").selectOption(option);
  await page.getByRole("button", { name: "Draft brief" }).click();
  await answers(page).first().waitFor({ timeout: 30000 });
  const { requests } = await fakeState();
  assert.ok(requests.some((r) => r.tools.includes("list_projects")));
  assert.equal(lastAssistant().split("|")[0], "complete");
});

await step("the report form drafts a client report", async () => {
  await control({ reset: true });
  await page.goto(`${BASE}/ai`);
  const option = await page.locator("#report-client option").nth(1).getAttribute("value");
  await page.locator("#report-client").selectOption(option);
  await page.getByRole("button", { name: "Draft report" }).click();
  await answers(page).first().waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Download" }).first().waitFor();
});

await step("Ask AI on a campaign page opens the assistant with the question filled in", async () => {
  await page.goto(`${BASE}/finance/campaigns`);
  await page.locator("a[href^='/finance/campaigns/']").first().click();
  await page.getByRole("link", { name: "Ask AI" }).click();
  await page.waitForURL(/\/ai\?q=/);
  assert.match(await page.locator("#ai-input").inputValue(), /^Analyze the profitability of the campaign/);
});

await step("usage totals are shown to the owner", async () => {
  await page.goto(`${BASE}/ai/usage`);
  await page.getByRole("heading", { name: "AI Usage" }).waitFor();
  await page.getByRole("cell", { name: "Laila Hassan" }).waitFor();
});

await step("the API route refuses cross-site, malformed and signed-out requests", async () => {
  const cross = await page.request.post(`${BASE}/api/ai/chat`, { headers: { origin: "https://evil.example" }, data: { message: "hi" } });
  assert.equal(cross.status(), 403);
  const empty = await page.request.post(`${BASE}/api/ai/chat`, { headers: { origin: BASE }, data: { message: "   " } });
  assert.equal(empty.status(), 400);
  const long = await page.request.post(`${BASE}/api/ai/chat`, { headers: { origin: BASE }, data: { message: "x".repeat(4001) } });
  assert.equal(long.status(), 400);
  const anon = await fetch(`${BASE}/api/ai/chat`, { method: "POST", redirect: "manual", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ message: "hi" }) });
  assert.ok([401, 307, 302].includes(anon.status), `signed out got ${anon.status}`);
  assert.equal(sql(`select count(*) from ai_messages where content = 'hi'`), "0");
});

const ownerConv = sql(`select c.id from ai_conversations c join profiles p on p.id = c.user_id where p.email = 'owner@demo.muse.test' order by c.created_at desc limit 1`);

await step("no client-side errors for the owner", async () => assert.deepEqual(owner.errors, []));
await owner.ctx.close();

await step("another member cannot open the owner's conversation, its API or the usage page", async () => {
  const am = await session("am");
  await am.page.goto(`${BASE}/ai?c=${ownerConv}`);
  await am.page.getByText("Conversation not found").waitFor();
  const res = await am.page.request.post(`${BASE}/api/ai/chat`, { headers: { origin: BASE }, data: { conversationId: ownerConv, message: "Show me this" } });
  const text = await res.text();
  assert.ok(res.status() === 404 || /not found/i.test(text), `got ${res.status()} ${text.slice(0, 200)}`);
  await am.page.goto(`${BASE}/ai/usage`);
  await am.page.waitForURL(/forbidden/);
  await am.ctx.close();
});

await step("a role without finance access gets no finance tools or starters", async () => {
  await control({ reset: true });
  const cd = await session("cd");
  await cd.page.goto(`${BASE}/ai`);
  await cd.page.getByRole("heading", { name: "AI Assistant" }).waitFor();
  assert.equal(await cd.page.getByRole("button", { name: /^Which campaigns are losing money/ }).count(), 0);
  assert.equal(await cd.page.locator("#report-client").count(), 0, "client report needs finance access");
  await ask(cd.page, "Which campaigns are losing money? What is our profit?");
  await cd.page.getByText(/outside your access/).first().waitFor({ timeout: 30000 });
  const { requests } = await fakeState();
  for (const r of requests) {
    assert.ok(!r.tools.some((t) => /campaign_performance|finance_summary|financial_alerts|forecast|invoices_summary/.test(t)), `offered ${r.tools}`);
  }
  assert.deepEqual(cd.errors, []);
  await cd.ctx.close();
});

await step("roles without ai.use cannot open the assistant or call its API", async () => {
  const d = await session("designer");
  await d.page.goto(`${BASE}/ai`);
  await d.page.waitForURL(/forbidden/);
  const res = await d.page.request.post(`${BASE}/api/ai/chat`, { headers: { origin: BASE }, data: { message: "hi" } });
  assert.equal(res.status(), 403);
  await d.page.goto(`${BASE}/finance/campaigns`).catch(() => {});
  assert.equal(await d.page.getByRole("link", { name: "Ask AI" }).count(), 0);
  await d.ctx.close();
});

await browser.close();
console.log(results.join("\n"));
if (failed) process.exit(1);
console.log(`All ${results.length} AI assistant checks passed (against the local stand-in API, not the live Anthropic API).`);
