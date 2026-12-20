/**
 * Route × role crawler (Playwright). Visits every application route as every
 * role and checks that access matches the database permission matrix
 * (role_permissions), and that no page produces runtime errors, failed
 * requests, server errors or horizontal overflow on desktop, tablet and mobile.
 *
 * Requires a running app seeded with `npm run seed:demo` and .env.local with
 * the service role key (used only to read the matrix and create fixture users).
 *   BASE_URL=http://localhost:3000 node tests/e2e/crawl.mjs
 */
import { createRequire } from "node:module";
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

config({ path: ".env.local" });
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR;
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

export const ROUTES = {
  "/dashboard": "dashboard.view",
  "/clients": "clients.read",
  "/projects": "projects.read",
  "/tasks": "tasks.read",
  "/team": "team.read",
  "/calendar": "calendar.read",
  "/studio/content": "creative.read",
  "/studio/production": "creative.read",
  "/studio/media": "creative.read",
  "/studio/approvals": "creative.read",
  "/finance": "finance.read",
  "/finance/clients": "finance.read",
  "/finance/campaigns": "finance.read",
  "/finance/ledger": "finance.read",
  "/finance/invoices": "invoices.read",
  "/finance/forecasting": "finance.read",
  "/finance/integrations": "finance.read",
  "/finance/alerts": "finance.read",
  "/finance/reports": "finance.read",
  "/ai": "ai.use",
  "/settings/general": null,
  "/settings/users": "users.manage",
  "/settings/integrations": "integrations.manage",
  "/settings/notifications": "dashboard.view",
  "/settings/audit": "audit.read",
  "/settings/profile": null,
};

// ---- Fixture users for the special states ----------------------------------
async function ensureUser(email, name) {
  const { data } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (data) return data.id;
  const res = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } });
  if (res.error) throw res.error;
  return res.data.user.id;
}
const { data: org } = await admin.from("organizations").select("id").eq("slug", "muse").single();
const { data: aClient } = await admin.from("clients").select("id").eq("organization_id", org.id).limit(1).single();
const portalId = await ensureUser("portal@demo.muse.test", "Portal Client");
await admin.from("organization_members").upsert({ organization_id: org.id, user_id: portalId, role: "client", client_id: aClient.id }, { onConflict: "organization_id,user_id" });
const suspendedId = await ensureUser("suspended@demo.muse.test", "Suspended Person");
await admin.from("organization_members").upsert({ organization_id: org.id, user_id: suspendedId, role: "designer", status: "suspended" }, { onConflict: "organization_id,user_id" });
await ensureUser("nobody@demo.muse.test", "No Org Yet");

// Detail pages and alternate views (not in navigation): resolved from the seeded data.
const one = async (q) => (await q.limit(1).single()).data;
const aProject = await one(admin.from("projects").select("id").eq("organization_id", org.id).eq("kind", "campaign"));
const aTask = await one(admin.from("tasks").select("id").eq("organization_id", org.id));
const anInvoice = await one(admin.from("invoices").select("id").eq("organization_id", org.id).neq("status", "draft"));
const aMember = await one(admin.from("organization_members").select("user_id").eq("organization_id", org.id).eq("role", "designer").eq("status", "active"));
export const DETAIL_ROUTES = {
  [`/clients/${aClient.id}`]: "clients.read",
  [`/clients/${aClient.id}?tab=projects`]: "clients.read",
  [`/clients/${aClient.id}?tab=files`]: "clients.read",
  [`/projects/${aProject.id}`]: "projects.read",
  [`/projects/${aProject.id}?tab=tasks`]: "projects.read",
  [`/projects/${aProject.id}?tab=deliverables`]: "projects.read",
  [`/projects/${aProject.id}?tab=discussion`]: "projects.read",
  [`/tasks/${aTask.id}`]: "tasks.read",
  "/tasks?view=board": "tasks.read",
  "/tasks?view=calendar": "tasks.read",
  [`/team/${aMember.user_id}`]: "team.read",
  "/calendar?view=week": "calendar.read",
  "/calendar?view=day": "calendar.read",
  [`/finance/campaigns/${aProject.id}`]: "finance.read",
  [`/finance/clients/${aClient.id}`]: "finance.read",
  [`/finance/invoices/${anInvoice.id}`]: "invoices.read",
  "/finance/ledger?tab=expenses": "finance.read",
  "/finance/integrations?tab=mapping": "finance.read",
  "/finance/integrations?tab=attribution": "finance.read",
  "/finance/integrations?tab=imports": "finance.read",
  "/finance/integrations?tab=history": "finance.read",
  "/finance/alerts?tab=resolved": "finance.read",
  "/finance/alerts?tab=rules": "finance.read",
  "/finance/forecasting?metric=ad_spend&method=average&horizon=12": "finance.read",
  "/finance/ledger?tab=rates": "finance.read",
  [`/finance/reports?scope=campaign&campaign=${aProject.id}`]: "finance.read",
  [`/finance/reports?scope=client&client=${aClient.id}`]: "finance.read",
  "/ai/usage": "users.manage",
  "/ai/usage?days=7": "users.manage",
  "/ai?q=How%20is%20the%20agency%20doing%3F": "ai.use",
  "/ai?c=00000000-0000-0000-0000-000000000000": "ai.use",
};
const ALL_ROUTES = { ...ROUTES, ...DETAIL_ROUTES };
const pathOf = (route) => route.split("?")[0];

const { data: matrix } = await admin.from("role_permissions").select("role, permission");
const perms = (role) => new Set(matrix.filter((m) => m.role === role).map((m) => m.permission));

const ROLES = [
  ["owner", "owner"], ["ops", "operations_manager"], ["am", "account_manager"], ["cd", "creative_director"],
  ["designer", "designer"], ["photo", "photographer"], ["finance", "finance_manager"],
];

const problems = [];
let checks = 0;
const browser = await chromium.launch();

async function newSession(who, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const log = [];
  page.on("pageerror", (e) => log.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" || (m.type() === "warning" && !/Download the React DevTools|\[Fast Refresh\]|\[HMR\]/.test(m.text()))) {
      log.push(`console.${m.type()}: ${m.text().slice(0, 200)}`);
    }
  });
  page.on("response", (r) => {
    if (r.status() >= 500) log.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText ?? "";
    if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(f)) log.push(`requestfailed ${r.url()} ${f}`);
  });
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForLoadState("networkidle");
  return { ctx, page, log };
}

async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

for (const [who, role] of ROLES) {
  const { ctx, page, log } = await newSession(who);
  const granted = perms(role);
  for (const [route, perm] of Object.entries(ALL_ROUTES)) {
    log.length = 0;
    const res = await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    const final = new URL(page.url()).pathname;
    const expectAllowed = perm === null || granted.has(perm);
    checks++;
    if (expectAllowed && final !== pathOf(route)) problems.push(`[${role}] ${route}: expected access, landed on ${final}`);
    if (!expectAllowed && final !== "/forbidden") problems.push(`[${role}] ${route}: expected /forbidden, got ${final} (HTTP ${res?.status()})`);
    if (expectAllowed) {
      const nav = await page.getByRole("navigation", { name: "Main" }).innerText().catch(() => "");
      if (!nav) problems.push(`[${role}] ${route}: app shell/navigation missing`);
      const h1 = await page.locator("h1").count();
      if (h1 !== 1) problems.push(`[${role}] ${route}: expected exactly one <h1>, found ${h1}`);
      const ox = await overflow(page);
      if (ox > 1) problems.push(`[${role}] ${route}: horizontal overflow ${ox}px at desktop`);
      if (SHOTS && who === "owner") await page.screenshot({ path: `${SHOTS}/desktop${route.replace(/[^\w]+/g, "_")}.png`, fullPage: true });
    }
    for (const l of log) problems.push(`[${role}] ${route}: ${l}`);
  }
  // Every visible nav link must point at a page the role can open.
  await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  for (const g of await page.getByRole("navigation", { name: "Main" }).getByRole("button").all()) {
    if ((await g.getAttribute("aria-expanded")) === "false") await g.click();
  }
  const hrefs = await page.getByRole("navigation", { name: "Main" }).locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  for (const h of hrefs) {
    checks++;
    const perm = ROUTES[h];
    if (perm === undefined) problems.push(`[${role}] nav link to unknown route ${h}`);
    else if (perm && !granted.has(perm)) problems.push(`[${role}] nav shows ${h} but role lacks ${perm}`);
  }
  for (const [route, perm] of Object.entries(ROUTES)) {
    if (perm && granted.has(perm) && !hrefs.includes(route) && !["/settings/profile"].includes(route)) {
      checks++;
      problems.push(`[${role}] can open ${route} but it is missing from navigation`);
    }
  }
  await ctx.close();
}

// ---- Responsive pass (owner) -----------------------------------------------
for (const [label, viewport] of [["tablet", { width: 820, height: 1180 }], ["mobile", { width: 390, height: 844 }]]) {
  const { ctx, page, log } = await newSession("owner", viewport);
  for (const route of Object.keys(ALL_ROUTES)) {
    log.length = 0;
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    checks++;
    const ox = await overflow(page);
    if (ox > 1) problems.push(`[${label}] ${route}: horizontal overflow ${ox}px`);
    for (const l of log) problems.push(`[${label}] ${route}: ${l}`);
    if (SHOTS && (["/dashboard", "/settings/users", "/clients", "/projects", "/tasks", "/team", "/calendar"].includes(route) || route in DETAIL_ROUTES)) {
      await page.screenshot({ path: `${SHOTS}/${label}${route.replace(/[^\w]+/g, "_")}.png`, fullPage: true });
    }
  }
  await ctx.close();
}

// ---- Special account states --------------------------------------------------
for (const [who, expectPath, text] of [
  ["portal", "/portal", "client portal"],
  ["suspended", "/onboarding", "Your access is suspended"],
  ["nobody", "/onboarding", "Waiting for access"],
]) {
  const { ctx, page, log } = await newSession(who);
  for (const route of ["/dashboard", "/settings/users", "/finance/invoices", "/studio/approvals", "/studio/media"]) {
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    checks++;
    const final = new URL(page.url()).pathname;
    if (final !== expectPath) problems.push(`[${who}] ${route}: expected redirect to ${expectPath}, got ${final}`);
  }
  checks++;
  if (!(await page.getByText(text, { exact: false }).count())) problems.push(`[${who}] expected text "${text}"`);
  if (who === "portal") {
    for (const route of ["/portal", "/portal/approvals", "/portal/content", "/portal/invoices"]) {
      const r = await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
      checks++;
      if (!r || r.status() !== 200) problems.push(`[portal] ${route}: HTTP ${r?.status()}`);
      else if (new URL(page.url()).pathname !== route) problems.push(`[portal] ${route}: redirected to ${page.url()}`);
    }
  }
  for (const l of log) problems.push(`[${who}] ${l}`);
  await ctx.close();
}

// ---- Anonymous ---------------------------------------------------------------
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (const route of [...Object.keys(ALL_ROUTES), "/portal", "/portal/approvals", "/portal/invoices", "/onboarding", "/reset-password"]) {
    await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
    checks++;
    if (new URL(page.url()).pathname !== "/login") problems.push(`[anon] ${route} did not redirect to /login`);
  }
  for (const route of ["/login", "/signup", "/forgot-password", "/setup"]) {
    const r = await page.goto(`${BASE}${route}`);
    checks++;
    if ((r?.status() ?? 0) >= 400) problems.push(`[anon] ${route} returned ${r?.status()}`);
  }
  // Open-redirect attempts must land inside the app.
  for (const evil of ["//evil.example", "/\\evil.example", "https://evil.example"]) {
    await page.goto(`${BASE}/login?next=${encodeURIComponent(evil)}`);
    await page.getByLabel("Email").fill("owner@demo.muse.test");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForLoadState("networkidle");
    checks++;
    const u = new URL(page.url());
    if (u.origin !== new URL(BASE).origin) problems.push(`[anon] open redirect via next=${evil} → ${page.url()}`);
    await ctx.clearCookies();
  }
  await ctx.close();
}

await browser.close();
console.log(problems.length ? problems.join("\n") : "No problems found.");
console.log(`\n${checks} checks, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
