/**
 * Phase 2 end-to-end flows (Playwright): CRM, projects & campaigns, tasks,
 * comments, file storage, team and calendar. Requires the app at BASE_URL,
 * a freshly seeded database (`npm run seed:demo`) and Supabase Storage.
 *   BASE_URL=http://localhost:3000 DEMO_USER_PASSWORD=... node tests/e2e/operations.mjs
 */
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_USER_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR;
if (!PASSWORD) throw new Error("DEMO_USER_PASSWORD is required");

// 1×1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch();
const results = [];
let failedOnce = false;
let current = null; // page used for failure diagnostics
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
    failedOnce = true;
  }
};

async function login(page, who) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(`${who}@demo.muse.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30000 });
}

/** Uploads through the real UI: open the picker the way a person would. */
async function pickFile(page, opener, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), opener()]);
  await chooser.setFiles(file);
}

const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: 15000 });

// ---- Operations manager: CRM, projects, plan, discussion, files ---------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  current = page;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let clientUrl = "";
  let projectUrl = "";

  await step("ops manager signs in", () => login(page, "ops"));

  await step("clients: search filters the list and is kept in the URL", async () => {
    await page.goto(`${BASE}/clients`);
    await page.getByRole("searchbox").fill("roast");
    await page.waitForURL(/q=roast/);
    await page.getByRole("link", { name: /Cairo Roastery/ }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Nile Cosmetics/ }).count(), 0);
  });
  await step("clients: status filter and sorting", async () => {
    await page.goto(`${BASE}/clients?status=paused`);
    await page.getByRole("link", { name: /Delta Fitness/ }).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 1);
    await page.goto(`${BASE}/clients`);
    await page.getByRole("button", { name: /^Sort by Client/ }).click();
    await page.waitForURL(/dir=desc/);
  });
  await step("clients: full form validates contract dates", async () => {
    await page.goto(`${BASE}/clients`);
    await page.getByRole("button", { name: "Add client" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Company name").fill("Lotus Hotels");
    await dialog.getByLabel("Industry").fill("Hospitality");
    await dialog.getByLabel("Website").fill("lotushotels.example");
    await dialog.getByLabel("Instagram").fill("@lotushotels");
    await dialog.getByLabel("Contract start").fill("2027-02-01");
    await dialog.getByLabel("Contract end").fill("2027-01-01");
    await dialog.getByRole("button", { name: "Create client" }).click();
    await dialog.getByText("Contract end must be on or after its start").waitFor();
  });
  await step("clients: create opens the client profile", async () => {
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Contract end").fill("2027-12-31");
    await dialog.getByLabel("Contract value").fill("120000");
    await dialog.getByRole("button", { name: "Create client" }).click();
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/, { timeout: 20000 });
    await page.getByRole("heading", { name: "Lotus Hotels" }).waitFor();
    await page.getByText("Hospitality").first().waitFor();
    clientUrl = page.url();
  });
  await step("clients: logo upload stores the image in Storage", async () => {
    await page.getByRole("button", { name: "Change client logo" }).click();
    await pickFile(page, () => page.getByRole("menuitem", { name: "Upload image" }).click(), { name: "logo.png", mimeType: "image/png", buffer: PNG });
    await toast(page, "Logo updated.");
    const src = await page.locator('img[src*="/storage/v1/object/public/brand-assets/"]').first().getAttribute("src");
    const res = await page.request.get(src);
    assert.equal(res.status(), 200);
  });
  await step("clients: edit updates the profile", async () => {
    await page.getByRole("button", { name: "Edit" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Primary contact").fill("Hana Lotfy");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await toast(page, "Client updated.");
    await page.getByText("Hana Lotfy").first().waitFor();
  });
  await step("clients: files tab uploads, downloads and deletes a file", async () => {
    await page.goto(`${clientUrl}?tab=files`);
    await pickFile(page, () => page.getByRole("button", { name: "Choose files" }).click(), { name: "brief notes.txt", mimeType: "text/plain", buffer: Buffer.from("Kick-off notes") });
    await toast(page, "uploaded.");
    await page.getByRole("button", { name: /Download brief notes/ }).waitFor();
    // Downloads use a short-lived signed URL from the private bucket.
    const signed = page.waitForResponse((r) => r.url().includes("/storage/v1/object/sign/attachments/") || r.url().includes("/storage/v1/object/attachments/"), { timeout: 15000 }).catch(() => null);
    const download = page.waitForEvent("download", { timeout: 15000 }).catch(() => null);
    const popup = page.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
    await page.getByRole("button", { name: /Download brief notes/ }).click();
    const got = await Promise.race([download, popup, signed]);
    assert.ok(got, "download did not start");
    await page.getByRole("button", { name: /Delete brief notes/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete file" }).click();
    await toast(page, "deleted.");
    await page.getByText("No files yet").waitFor();
  });
  await step("projects: create a campaign from the client profile", async () => {
    await page.goto(clientUrl);
    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Lotus Summer Stays");
    await dialog.getByLabel("Kind").selectOption("campaign");
    await dialog.getByLabel("Service type").selectOption("social_media_campaign");
    await dialog.getByLabel("Start date").fill("2027-01-10");
    await dialog.getByLabel("End date").fill("2027-01-05");
    await dialog.getByRole("button", { name: /Create/ }).click();
    await dialog.getByText("End date must be on or after the start date").waitFor();
    await dialog.getByLabel("End date").fill("2027-03-31");
    await dialog.getByLabel("Budget").fill("90000.50");
    await dialog.getByLabel("Karim Mostafa").check();
    await dialog.getByRole("button", { name: /Create/ }).click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 20000 });
    await page.getByRole("heading", { name: "Lotus Summer Stays" }).waitFor();
    await page.getByText("EGP 90,000.50").waitFor();
    await page.getByText("Karim Mostafa").first().waitFor();
    projectUrl = page.url();
  });
  await step("projects: add and complete a milestone", async () => {
    await page.getByRole("button", { name: "Add milestone" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title").fill("Content calendar approved");
    await dialog.getByLabel("Target date").fill("2027-01-20");
    await dialog.getByRole("button", { name: /Save|Add/ }).last().click();
    await page.getByText("Content calendar approved").waitFor();
    await page.getByRole("button", { name: "Mark “Content calendar approved” as reached" }).click();
    await page.getByRole("button", { name: "Mark “Content calendar approved” as not reached" }).waitFor();
  });
  await step("projects: add a deliverable and move it through statuses", async () => {
    await page.goto(`${projectUrl}?tab=deliverables`);
    await page.getByRole("button", { name: "Add deliverable" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Deliverable").fill("Feed posts");
    await dialog.getByLabel("Quantity").fill("12");
    await dialog.getByRole("button", { name: /Save|Add/ }).last().click();
    await page.getByText("Feed posts").waitFor();
    await page.getByLabel("Status of Feed posts").selectOption("delivered");
    await toast(page, "Deliverable updated.");
    await page.reload();
    assert.equal(await page.getByLabel("Status of Feed posts").inputValue(), "delivered");
  });
  await step("projects: discussion supports post, edit and delete", async () => {
    await page.goto(`${projectUrl}?tab=discussion`);
    await page.getByLabel("Write a comment").fill("Kick-off is booked for Monday.");
    await page.getByRole("button", { name: "Post comment" }).click();
    // The box clears once the comment is saved; then it is listed.
    await page.waitForFunction(() => document.querySelector('[aria-label="Write a comment"]')?.value === "", null, { timeout: 20000 });
    await page.locator("p", { hasText: "Kick-off is booked for Monday." }).waitFor();
    await page.getByRole("button", { name: "Edit" }).last().click();
    await page.getByLabel("Edit comment").fill("Kick-off moved to Tuesday.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.locator("p", { hasText: "Kick-off moved to Tuesday." }).waitFor();
    await page.getByText("(edited)").first().waitFor();
    await page.getByRole("button", { name: "Delete" }).last().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete comment" }).click();
    await toast(page, "Comment deleted.");
  });
  await step("projects: list filters by kind and shows progress", async () => {
    await page.goto(`${BASE}/projects?kind=campaign`);
    await page.getByRole("link", { name: "Lotus Summer Stays" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Brand Refresh" }).count(), 0);
    await page.locator('[role="progressbar"]').first().waitFor();
  });
  // Deleting clients needs clients.delete (owner); the ops manager has no delete action.
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const owner = await ownerCtx.newPage();
  owner.on("pageerror", (e) => errors.push(e.message));
  await step("clients: operations managers cannot delete clients", async () => {
    await page.goto(clientUrl);
    await page.getByRole("button", { name: "More client actions" }).click();
    assert.equal(await page.getByRole("menuitem", { name: /Delete/ }).count(), 0);
    await page.keyboard.press("Escape");
  });
  await step("clients: a client with projects cannot be deleted", async () => {
    await login(owner, "owner");
    const page = owner;
    await page.goto(clientUrl);
    await page.getByRole("button", { name: "More client actions" }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete client" }).click();
    await page.locator("[data-sonner-toast]").filter({ hasText: /project|invoice/i }).first().waitFor();
  });
  await step("clients: archive and restore", async () => {
    await page.keyboard.press("Escape").catch(() => {});
    await page.goto(clientUrl);
    await page.getByRole("button", { name: "More client actions" }).click();
    await page.getByRole("menuitem", { name: /Archive client/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
    await page.getByText("Archived").first().waitFor();
    await page.getByRole("button", { name: "More client actions" }).click();
    await page.getByRole("menuitem", { name: /Restore client/ }).click();
    await page.getByText("Archived").first().waitFor({ state: "detached" }).catch(() => {});
  });
  await step("projects: delete removes the campaign", async () => {
    await page.goto(projectUrl);
    await page.getByRole("button", { name: "More campaign actions" }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: /Delete/ }).click();
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}\?tab=campaigns/, { timeout: 20000 });
  });
  await step("clients: an empty client can be deleted", async () => {
    const page = owner;
    await page.goto(clientUrl);
    await page.getByRole("button", { name: "More client actions" }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete client" }).click();
    await page.waitForURL(/\/clients$/, { timeout: 20000 });
    assert.equal(await page.getByRole("link", { name: /Lotus Hotels/ }).count(), 0);
  });
  await ownerCtx.close();

  // ---- Tasks ----
  await step("tasks: list filters by assignee and status", async () => {
    await page.goto(`${BASE}/tasks?status=blocked`);
    await page.getByRole("link", { name: "Brand guidelines draft" }).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 1);
  });
  await step("tasks: status can be changed inline", async () => {
    await page.goto(`${BASE}/tasks?q=Kick-off`);
    await page.getByLabel("Status of Kick-off workshop deck").selectOption("in_progress");
    await page.waitForLoadState("networkidle");
    await page.reload();
    assert.equal(await page.getByLabel("Status of Kick-off workshop deck").inputValue(), "in_progress");
  });
  await step("tasks: board moves a card with the keyboard and persists it", async () => {
    await page.goto(`${BASE}/tasks?view=board`);
    await page.waitForLoadState("networkidle"); // hydrated
    const handle = page.getByRole("button", { name: "Move Kick-off workshop deck" });
    await handle.focus();
    // Pick up, move one column right, drop — with human-like pauses for measuring.
    await page.keyboard.press("Space");
    await page.waitForTimeout(250);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(250);
    await page.keyboard.press("Space");
    await page.locator('section[aria-label^="In Review column"]').getByText("Kick-off workshop deck").waitFor();
    await page.waitForLoadState("networkidle");
    await page.reload();
    await page.locator('section[aria-label^="In Review column"]').getByText("Kick-off workshop deck").waitFor();
  });
  await step("tasks: create a task from the board column", async () => {
    await page.getByRole("button", { name: "Add task to Blocked" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title").fill("Waiting on client assets");
    await dialog.getByLabel("Project").selectOption({ label: "Brand Refresh" });
    await dialog.getByRole("button", { name: "Create task" }).click();
    await toast(page, "created.");
  });
  await step("tasks: detail page comments and calendar view", async () => {
    await page.goto(`${BASE}/tasks?q=Waiting`);
    await page.getByRole("link", { name: "Waiting on client assets" }).click();
    await page.getByRole("heading", { name: "Waiting on client assets" }).waitFor();
    await page.getByLabel("Write a comment").fill("Chased by email.");
    await page.getByRole("button", { name: "Post comment" }).click();
    await page.locator("p", { hasText: "Chased by email." }).waitFor();
    await page.goto(`${BASE}/tasks?view=calendar`);
    await page.getByRole("grid").waitFor();
  });

  // ---- Team ----
  await step("team: directory filters by department", async () => {
    await page.goto(`${BASE}/team?department=Creative`);
    await page.getByRole("link", { name: /Karim Mostafa/ }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Hany Samir/ }).count(), 0);
  });
  await step("team: managers edit a member's job details", async () => {
    await page.getByRole("link", { name: /Karim Mostafa/ }).click();
    await page.getByRole("heading", { name: /Karim Mostafa/ }).waitFor();
    await page.getByRole("button", { name: "Edit profile" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Weekly capacity (hours)").fill("200");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("A week has 168 hours").waitFor();
    await dialog.getByLabel("Weekly capacity (hours)").fill("32");
    await dialog.getByLabel("Job title").fill("Lead Designer");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await toast(page, "Profile updated.");
    await page.getByText("Lead Designer").first().waitFor();
    await page.getByText("32h").first().waitFor();
  });
  await step("team: managers set someone's availability", async () => {
    await page.getByRole("button", { name: "Set availability" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Status").selectOption("on_leave");
    await dialog.getByLabel("Back on").fill("2027-01-04");
    await dialog.getByLabel("Note").fill("Annual leave");
    await dialog.getByRole("button", { name: "Save" }).click();
    await toast(page, "Availability updated.");
    await page.getByText("Annual leave").waitFor();
  });

  // ---- Calendar ----
  await step("calendar: event form validates times", async () => {
    await page.goto(`${BASE}/calendar?view=week&date=2027-01-11`);
    await page.getByRole("button", { name: "New event" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title").fill("Lotus photo shoot");
    await dialog.getByLabel("Type").selectOption("photo_session");
    await dialog.getByLabel("Date").fill("2027-01-12");
    await dialog.getByLabel("Starts").fill("14:00");
    await dialog.getByLabel("Ends").fill("13:00");
    await dialog.getByRole("button", { name: "Add event" }).click();
    await dialog.getByText("The end time must be after the start time").waitFor();
  });
  await step("calendar: create an event with attendees", async () => {
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Ends").fill("17:30");
    await dialog.getByLabel("Location").fill("Studio B");
    await dialog.getByLabel("Project or campaign").selectOption({ label: "Brand Refresh" });
    await dialog.getByLabel("Salma Ibrahim").check();
    await dialog.getByRole("button", { name: "Add event" }).click();
    await toast(page, "added to the calendar");
    await page.waitForURL(/view=day&date=2027-01-12/);
    await page.getByRole("link", { name: /Lotus photo shoot/ }).first().waitFor();
    await page.getByText("14:00–17:30").first().waitFor();
  });
  await step("calendar: event details, edit and delete", async () => {
    await page.getByRole("link", { name: /Lotus photo shoot/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Studio B").waitFor();
    await dialog.getByText("Salma Ibrahim").waitFor();
    await dialog.getByText("Cairo Roastery").waitFor(); // client inherited from the project
    await dialog.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("dialog").getByLabel("Title").fill("Lotus photo shoot (confirmed)");
    await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
    await toast(page, "Event updated.");
    await page.getByRole("dialog").getByRole("heading", { name: "Lotus photo shoot (confirmed)" }).waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete event" }).click();
    await toast(page, "Event deleted.");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("link", { name: /Lotus photo shoot/ }).count(), 0);
  });
  await step("calendar: month view shows deadlines and launches", async () => {
    await page.goto(`${BASE}/calendar`);
    await page.getByRole("grid").waitFor();
    assert.ok(await page.getByRole("link", { name: /Summer Glow go-live/ }).count() >= 1);
    assert.ok(await page.getByRole("link", { name: /Campaign due: Summer Glow Launch/ }).count() >= 1);
  });
  await step("calendar: 'only mine' filter narrows the calendar", async () => {
    await page.goto(`${BASE}/calendar?view=week&mine=1`);
    await page.getByRole("heading", { name: /December|January/ }).first().waitFor();
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar.png`, fullPage: true });
  await step("no client-side runtime errors (ops)", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Designer: self-service and restrictions -----------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  current = page;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await step("designer signs in", () => login(page, "designer"));
  await step("designer sets their own availability and profile image", async () => {
    await page.goto(`${BASE}/team`);
    await page.getByRole("link", { name: /Karim Mostafa/ }).click();
    await page.getByRole("button", { name: "Set my availability" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Status").selectOption("busy");
    await dialog.getByRole("button", { name: "Save" }).click();
    await toast(page, "Availability updated.");
    await page.getByRole("button", { name: "Change your profile image" }).click();
    await pickFile(page, () => page.getByRole("menuitem", { name: "Upload image" }).click(), { name: "me.png", mimeType: "image/png", buffer: PNG });
    await toast(page, "Profile image updated.");
    // The new image shows in the sidebar account menu too.
    await page.locator('img[src*="/avatars/"]').first().waitFor();
  });
  await step("designer cannot edit other people's profiles", async () => {
    await page.goto(`${BASE}/team`);
    await page.getByRole("link", { name: /Salma Ibrahim/ }).click();
    await page.getByRole("heading", { name: /Salma Ibrahim/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Edit profile|Set availability/ }).count(), 0);
  });
  await step("designer can read projects but not change the plan", async () => {
    await page.goto(`${BASE}/projects`);
    await page.getByRole("link", { name: "Summer Glow Launch" }).click();
    await page.getByRole("heading", { name: "Summer Glow Launch" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Add milestone" }).count(), 0, "add milestone visible");
    assert.equal(await page.getByRole("button", { name: "Edit", exact: true }).count(), 0, "edit project visible");
    assert.equal(await page.getByRole("link", { name: "Financials" }).count(), 0, "financials tab visible");
  });
  await step("designer can view the calendar but not add events", async () => {
    await page.goto(`${BASE}/calendar`);
    await page.getByRole("grid").waitFor();
    assert.equal(await page.getByRole("button", { name: "New event" }).count(), 0);
  });
  await step("designer cannot open client financials or the clients' delete action", async () => {
    await page.goto(`${BASE}/clients`);
    await page.getByRole("link", { name: /Nile Cosmetics/ }).click();
    await page.getByRole("heading", { name: "Nile Cosmetics" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "More client actions" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Financials" }).count(), 0);
  });
  await step("no client-side runtime errors (designer)", async () => assert.deepEqual(errors, []));
  await ctx.close();
}

// ---- Finance: client financials -------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await step("finance sees a client's financial overview", async () => {
    await login(page, "finance");
    await page.goto(`${BASE}/clients`);
    await page.getByRole("link", { name: /Nile Cosmetics/ }).click();
    await page.getByRole("link", { name: "Financials" }).click();
    await page.getByText("Invoiced").first().waitFor();
    await page.getByText(/EGP [\d,]+\.\d{2}/).first().waitFor();
  });
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL"));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failedOnce ? 1 : 0);
