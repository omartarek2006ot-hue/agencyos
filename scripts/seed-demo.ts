/**
 * =============================================================================
 *  AgencyOS — DEMO DATA SEED SCRIPT
 *  Creates a clearly-labelled demo dataset for the MUSE organization:
 *  demo users (one per role), clients, projects (team, milestones,
 *  deliverables, discussion), tasks, calendar events, invoices and payments, and
 *  financial intelligence data (rates, budgets, revenue, expenses, adjustments, ad delivery), and the
 *  creative studio (content plan, productions, generated demo images, approvals) with a client portal user,
 *  and automations (sample imported conversions with ad touchpoints, attribution settings, evaluated alerts).
 *  No advertising platform connection is created: those need a real authorization.
 *  Every demo user's email ends in @demo.muse.test.
 *
 *  This is demonstration data ONLY. Do not run against a production project
 *  that holds real data.
 *
 *  Usage:  npm run seed:demo           (uses .env.local)
 *          npm run seed:demo -- --force (allow running when MUSE already has clients)
 * =============================================================================
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { addDays, format, subDays, subMonths } from "date-fns";
import { zonedToUtc } from "../src/lib/tz";
import { demoPng } from "./demo-png";

config({ path: ".env.local" });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const password = process.env.DEMO_USER_PASSWORD;
if (!url || !serviceKey || !anonKey || !password) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DEMO_USER_PASSWORD in .env.local");
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const d = (date: Date) => format(date, "yyyy-MM-dd");
const today = new Date();

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

const PEOPLE = [
  { key: "owner", name: "Laila Hassan", role: "owner", title: "Founder & Managing Director", dept: "Leadership" },
  { key: "ops", name: "Omar Fathy", role: "operations_manager", title: "Head of Operations", dept: "Operations" },
  { key: "am", name: "Nour El-Din", role: "account_manager", title: "Senior Account Manager", dept: "Client Services" },
  { key: "cd", name: "Yasmin Adel", role: "creative_director", title: "Creative Director", dept: "Creative" },
  { key: "designer", name: "Karim Mostafa", role: "designer", title: "Senior Designer", dept: "Creative" },
  { key: "photo", name: "Salma Ibrahim", role: "photographer", title: "Photographer & Videographer", dept: "Production", type: "freelancer" },
  { key: "finance", name: "Hany Samir", role: "finance_manager", title: "Finance Manager", dept: "Finance" },
] as const;

async function ensureUser(name: string, email: string): Promise<string> {
  const { data: existing } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) return existing.id;
  const res = await admin.auth.admin.createUser({ email, password: password!, email_confirm: true, user_metadata: { full_name: name } });
  if (res.error || !res.data.user) throw new Error(`create user ${email}: ${res.error?.message}`);
  return res.data.user.id;
}

async function main() {
  console.log("Seeding DEMO data for MUSE…");
  const ids: Record<string, string> = {};
  for (const p of PEOPLE) ids[p.key] = await ensureUser(p.name, `${p.key}@demo.muse.test`);

  // Organization: created through the real RPC as the owner (exercises the same path as onboarding).
  let { data: org } = await admin.from("organizations").select("id").eq("slug", "muse").maybeSingle();
  if (!org) {
    const ownerClient = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const signIn = await ownerClient.auth.signInWithPassword({ email: "owner@demo.muse.test", password: password! });
    if (signIn.error) throw new Error(`owner sign-in: ${signIn.error.message}`);
    const orgId = must(await ownerClient.rpc("create_organization", { p_name: "MUSE", p_slug: "muse", p_base_currency: "EGP", p_tagline: "Creating Influence" }), "create org");
    org = { id: orgId as string };
  }
  const orgId = org.id;

  const { count } = await admin.from("clients").select("id", { count: "exact", head: true }).eq("organization_id", orgId);
  if ((count ?? 0) > 0 && !process.argv.includes("--force")) {
    console.log(`MUSE already has ${count} clients — skipping data seed (use --force to add anyway).`);
    return;
  }

  for (const p of PEOPLE) {
    if (p.key === "owner") continue;
    await admin.from("organization_members").upsert(
      { organization_id: orgId, user_id: ids[p.key], role: p.role, job_title: p.title, department: p.dept, employment_type: "type" in p ? p.type : "employee" },
      { onConflict: "organization_id,user_id", ignoreDuplicates: true },
    );
  }
  await admin.from("organization_members").update({ job_title: PEOPLE[0].title, department: PEOPLE[0].dept }).eq("organization_id", orgId).eq("user_id", ids.owner);

  const clients = must(
    await admin.from("clients").insert([
      { organization_id: orgId, name: "Nile Cosmetics", industry: "Beauty", primary_contact_name: "Mariam Gad", email: "mariam@nilecosmetics.example", phone: "+20 100 000 0001", status: "active", account_manager_id: ids.am, services: ["Social media", "Photography"], start_date: d(subMonths(today, 10)), website: "https://nilecosmetics.example",
        address: "12 Demo Street, Zamalek\nCairo, Egypt", social_accounts: { instagram: "https://instagram.com/nilecosmetics.example", tiktok: "https://tiktok.com/@nilecosmetics.example" },
        contract_type: "retainer", contract_value: "540000.00", contract_currency: "EGP", contract_start_date: d(subMonths(today, 10)), contract_end_date: d(addDays(today, 45)),
        notes: "DEMO DATA. Prefers approvals over WhatsApp before 2pm. Quarterly business review in January." },
      { organization_id: orgId, name: "Cairo Roastery", industry: "Food & Beverage", primary_contact_name: "Tarek Nabil", email: "tarek@cairoroastery.example", status: "active", account_manager_id: ids.am, services: ["Branding", "Digital advertising"], start_date: d(subMonths(today, 6)) },
      { organization_id: orgId, name: "Sahel Living", industry: "Real Estate", primary_contact_name: "Dina Farouk", email: "dina@sahelliving.example", status: "active", account_manager_id: ids.ops, services: ["Videography", "Marketing strategy"], start_date: d(subMonths(today, 3)) },
      { organization_id: orgId, name: "Atelier Noor", industry: "Fashion", primary_contact_name: "Noor Said", status: "onboarding", account_manager_id: ids.am, services: ["Branding"], start_date: d(subDays(today, 10)) },
      { organization_id: orgId, name: "Delta Fitness", industry: "Health & Fitness", status: "paused", account_manager_id: ids.ops, services: ["Social media"] },
    ], { defaultToNull: false }).select("id, name"),
    "clients",
  ) as { id: string; name: string }[];
  const C = Object.fromEntries(clients.map((c) => [c.name, c.id]));

  const projects = must(
    await admin.from("projects").insert([
      { organization_id: orgId, client_id: C["Nile Cosmetics"], kind: "campaign", name: "Summer Glow Launch", type: "social_media_campaign", status: "active", priority: "high", start_date: d(subDays(today, 20)), end_date: d(addDays(today, 9)), budget: "350000.00", currency: "EGP", owner_id: ids.am },
      { organization_id: orgId, client_id: C["Nile Cosmetics"], kind: "project", name: "Product Photography — Q4 Range", type: "photography", status: "completed", priority: "medium", start_date: d(subDays(today, 60)), end_date: d(subDays(today, 18)), budget: "85000.00", currency: "EGP", owner_id: ids.cd },
      { organization_id: orgId, client_id: C["Cairo Roastery"], kind: "project", name: "Brand Refresh", type: "branding", status: "active", priority: "medium", start_date: d(subDays(today, 35)), end_date: d(addDays(today, 25)), budget: "180000.00", currency: "EGP", owner_id: ids.cd },
      { organization_id: orgId, client_id: C["Cairo Roastery"], kind: "campaign", name: "Ramadan Performance Ads", type: "digital_advertising", status: "planning", priority: "high", start_date: d(addDays(today, 30)), end_date: d(addDays(today, 75)), budget: "12000.00", currency: "USD", owner_id: ids.am },
      { organization_id: orgId, client_id: C["Sahel Living"], kind: "project", name: "North Coast Villas Film", type: "videography", status: "active", priority: "urgent", start_date: d(subDays(today, 7)), end_date: d(addDays(today, 6)), budget: "240000.00", currency: "EGP", owner_id: ids.ops },
      { organization_id: orgId, client_id: C["Nile Cosmetics"], kind: "campaign", name: "Winter Collection Teaser", type: "social_media_campaign", status: "completed", priority: "medium", start_date: d(subMonths(today, 5)), end_date: d(subMonths(today, 3)), budget: "180000.00", currency: "EGP", owner_id: ids.am },
      { organization_id: orgId, client_id: C["Sahel Living"], kind: "campaign", name: "Sahel Summer Bookings", type: "digital_advertising", status: "completed", priority: "high", start_date: d(subMonths(today, 7)), end_date: d(subMonths(today, 4)), budget: "220000.00", currency: "EGP", owner_id: ids.ops },
      { organization_id: orgId, client_id: C["Atelier Noor"], kind: "project", name: "Identity & Lookbook", type: "branding", status: "planning", priority: "low", start_date: d(addDays(today, 5)), end_date: d(addDays(today, 50)), budget: "120000.00", currency: "EGP", owner_id: ids.cd },
    ], { defaultToNull: false }).select("id, name"),
    "projects",
  ) as { id: string; name: string }[];
  const P = Object.fromEntries(projects.map((p) => [p.name, p.id]));

  const t = (title: string, project: string, assignee: string, status: string, priority: string, due: number, hours: string) => ({
    organization_id: orgId, project_id: P[project], title, assignee_id: ids[assignee], status, priority,
    due_date: d(addDays(today, due)), estimated_hours: hours, created_by: ids.ops,
  });
  const taskRows = must(
    await admin.from("tasks").insert([
      t("Finalize campaign moodboard", "Summer Glow Launch", "cd", "completed", "high", -12, "6"),
      t("Influencer shortlist & outreach", "Summer Glow Launch", "am", "in_progress", "high", 2, "8"),
      t("Design launch carousel (5 frames)", "Summer Glow Launch", "designer", "in_review", "high", 1, "10"),
      t("Edit teaser reel 15s / 30s", "Summer Glow Launch", "photo", "in_progress", "urgent", 0, "12"),
      t("Schedule launch week posts", "Summer Glow Launch", "am", "todo", "medium", 6, "3"),
      t("Logo exploration round 2", "Brand Refresh", "designer", "in_progress", "medium", 4, "14"),
      t("Packaging dieline mockups", "Brand Refresh", "designer", "todo", "medium", 12, "10"),
      t("Brand guidelines draft", "Brand Refresh", "cd", "blocked", "medium", -2, "16"),
      t("Location scout — Hacienda Bay", "North Coast Villas Film", "photo", "completed", "high", -5, "8"),
      t("Drone shoot day", "North Coast Villas Film", "photo", "todo", "urgent", 3, "10"),
      t("Storyboard sign-off", "North Coast Villas Film", "ops", "in_review", "high", -1, "2"),
      t("Media plan & audience research", "Ramadan Performance Ads", "am", "todo", "medium", 20, "6"),
      t("Kick-off workshop deck", "Identity & Lookbook", "cd", "todo", "low", 5, "4"),
    ], { defaultToNull: false }).select("id, title"),
    "tasks",
  ) as { id: string; title: string }[];
  const T = Object.fromEntries(taskRows.map((x) => [x.title, x.id]));
  await admin.from("tasks").update({ description: "Two cuts for Instagram Reels and TikTok. Use the approved moodboard palette; captions burned in (AR + EN)." }).eq("id", T["Edit teaser reel 15s / 30s"]);

  // Project teams, milestones, deliverables and discussion.
  const team: [string, string[]][] = [
    ["Summer Glow Launch", ["am", "cd", "designer", "photo"]],
    ["Brand Refresh", ["cd", "designer"]],
    ["North Coast Villas Film", ["ops", "photo"]],
    ["Ramadan Performance Ads", ["am"]],
    ["Identity & Lookbook", ["cd", "designer"]],
    ["Product Photography — Q4 Range", ["cd", "photo"]],
  ];
  must(await admin.from("project_members").insert(team.flatMap(([proj, people]) =>
    people.map((k) => ({ organization_id: orgId, project_id: P[proj], user_id: ids[k] })))).select("project_id"), "project members");
  must(await admin.from("project_milestones").insert([
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Creative concept approved", due_date: d(subDays(today, 10)), completed_at: subDays(today, 11).toISOString(), position: 1, created_by: ids.am },
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Influencer contracts signed", due_date: d(addDays(today, 3)), position: 2, created_by: ids.am },
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Campaign live", due_date: d(addDays(today, 9)), position: 3, created_by: ids.am },
    { organization_id: orgId, project_id: P["Brand Refresh"], title: "Logo direction chosen", due_date: d(addDays(today, 6)), position: 1, created_by: ids.cd },
    { organization_id: orgId, project_id: P["Brand Refresh"], title: "Guidelines delivered", due_date: d(addDays(today, 25)), position: 2, created_by: ids.cd },
  ]).select("id"), "milestones");
  must(await admin.from("project_deliverables").insert([
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Launch carousel", quantity: 5, due_date: d(addDays(today, 1)), status: "in_review", assignee_id: ids.designer, created_by: ids.am },
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Teaser reels (15s + 30s)", quantity: 2, due_date: d(today), status: "in_progress", assignee_id: ids.photo, created_by: ids.am },
    { organization_id: orgId, project_id: P["Summer Glow Launch"], title: "Influencer brief", quantity: 1, due_date: d(subDays(today, 4)), status: "delivered", assignee_id: ids.am, created_by: ids.am },
    { organization_id: orgId, project_id: P["Brand Refresh"], title: "Logo suite", quantity: 1, due_date: d(addDays(today, 6)), status: "in_progress", assignee_id: ids.designer, created_by: ids.cd },
    { organization_id: orgId, project_id: P["Brand Refresh"], title: "Packaging mockups", quantity: 3, due_date: d(addDays(today, 14)), status: "not_started", assignee_id: ids.designer, created_by: ids.cd },
  ]).select("id"), "deliverables");
  must(await admin.from("comments").insert([
    { organization_id: orgId, project_id: P["Summer Glow Launch"], author_id: ids.am, body: "Client confirmed the launch date. Influencer posts go out in two waves." },
    { organization_id: orgId, project_id: P["Summer Glow Launch"], author_id: ids.cd, body: "Carousel frames 3 and 5 need the new product shots — Salma, can you share selects by tomorrow?" },
    { organization_id: orgId, task_id: T["Edit teaser reel 15s / 30s"], author_id: ids.photo, body: "First cut uploaded to the shared drive. Music licence pending." },
  ]).select("id"), "comments");

  // Availability (the dashboard and team directory use it).
  await admin.from("organization_members").update({ availability: "busy", availability_note: "On location for the North Coast shoot", available_from: d(addDays(today, 4)) })
    .eq("organization_id", orgId).eq("user_id", ids.photo);

  // Wall-clock times in the organization's time zone (Cairo), whatever zone this script runs in.
  const at = (days: number, hour: number) => zonedToUtc(d(addDays(today, days)), `${String(hour).padStart(2, "0")}:00`, "Africa/Cairo").toISOString();
  const events = must(
    await admin.from("calendar_events").insert([
      { organization_id: orgId, title: "Weekly status — Nile Cosmetics", type: "meeting", starts_at: at(1, 13), ends_at: at(1, 14), client_id: C["Nile Cosmetics"], location: "Google Meet" },
      { organization_id: orgId, title: "Brand Refresh review", type: "client_approval", starts_at: at(4, 16), ends_at: at(4, 17), client_id: C["Cairo Roastery"], project_id: P["Brand Refresh"], location: "MUSE studio" },
      { organization_id: orgId, title: "Drone shoot — North Coast", type: "video_production", starts_at: at(3, 9), ends_at: at(3, 17), client_id: C["Sahel Living"], project_id: P["North Coast Villas Film"], location: "Hacienda Bay" },
      { organization_id: orgId, title: "Atelier Noor kick-off", type: "meeting", starts_at: at(5, 12), ends_at: at(5, 14), client_id: C["Atelier Noor"] },
      { organization_id: orgId, title: "Teaser reels go live", type: "content_publishing", starts_at: at(2, 18), client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"] },
      { organization_id: orgId, title: "Summer Glow go-live", type: "campaign_launch", starts_at: at(9, 0), all_day: true, client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"] },
    ], { defaultToNull: false }).select("id, title"),
    "events",
  ) as { id: string; title: string }[];
  const E = Object.fromEntries(events.map((x) => [x.title, x.id]));
  must(await admin.from("calendar_event_attendees").insert([
    ...["am", "cd"].map((k) => ({ organization_id: orgId, event_id: E["Weekly status — Nile Cosmetics"], user_id: ids[k] })),
    ...["cd", "designer"].map((k) => ({ organization_id: orgId, event_id: E["Brand Refresh review"], user_id: ids[k] })),
    ...["ops", "photo"].map((k) => ({ organization_id: orgId, event_id: E["Drone shoot — North Coast"], user_id: ids[k] })),
  ]).select("event_id"), "attendees");

  // Invoices: items are added while draft, then the invoice is issued; payments
  // are recorded afterwards. Totals are computed by the database.
  async function invoice(client: string, issued: Date, dueDays: number, items: { description: string; quantity: string; unit_price: string; tax_rate: string }[], payments: { amount: string; on: Date }[], currency = "EGP", rate = "1") {
    const inv = must(await admin.from("invoices").insert({ organization_id: orgId, client_id: C[client], currency, exchange_rate: rate, issue_date: d(issued), due_date: d(addDays(issued, dueDays)), created_by: ids.finance }).select("id").single(), "invoice") as { id: string };
    must(await admin.from("invoice_items").insert(items.map((it, i) => ({ ...it, organization_id: orgId, invoice_id: inv.id, position: i })), { defaultToNull: false }).select("id"), "items");
    must(await admin.from("invoices").update({ status: "sent" }).eq("id", inv.id).select("id"), "issue");
    for (const p of payments) {
      must(await admin.from("payments").insert({ organization_id: orgId, invoice_id: inv.id, client_id: C[client], amount: p.amount, currency, exchange_rate: rate, paid_at: d(p.on), method: "bank_transfer", created_by: ids.finance }).select("id"), "payment");
    }
  }
  const retainer = (amt: string) => [{ description: "Monthly social media retainer", quantity: "1", unit_price: amt, tax_rate: "14" }];
  for (let m = 5; m >= 1; m--) {
    const issued = subMonths(today, m);
    await invoice("Nile Cosmetics", issued, 14, retainer("45000.00"), [{ amount: "51300.00", on: addDays(issued, 10) }]);
  }
  await invoice("Nile Cosmetics", subDays(today, 8), 14, retainer("45000.00"), []);
  await invoice("Nile Cosmetics", subDays(today, 50), 30, [{ description: "Product photography — 2 shoot days", quantity: "2", unit_price: "18500.00", tax_rate: "14" }, { description: "Retouching (120 images)", quantity: "120", unit_price: "150.00", tax_rate: "14" }], [{ amount: "62700.00", on: subDays(today, 25) }]);
  await invoice("Cairo Roastery", subDays(today, 40), 21, [{ description: "Brand refresh — phase 1 (50%)", quantity: "1", unit_price: "90000.00", tax_rate: "14" }], [{ amount: "50000.00", on: subDays(today, 20) }]);
  await invoice("Sahel Living", subDays(today, 45), 30, [{ description: "Villa film — pre-production", quantity: "1", unit_price: "80000.00", tax_rate: "14" }], []);
  await invoice("Cairo Roastery", subDays(today, 15), 30, [{ description: "Ad creative production", quantity: "1", unit_price: "2500.00", tax_rate: "0" }], [{ amount: "1000.00", on: subDays(today, 5) }], "USD", "48.50000000");

  // Financial intelligence (Phase 3): rates, billing profiles, campaign plans,
  // the client's attributed revenue, campaign and internal expenses, an
  // appended refund/correction and platform-reported delivery data.
  must(await admin.from("currency_rates").insert([
    { organization_id: orgId, currency: "USD", rate_to_base: "48.50000000", effective_date: d(subMonths(today, 9)), source: "Central Bank of Egypt" },
    { organization_id: orgId, currency: "USD", rate_to_base: "50.10000000", effective_date: d(subMonths(today, 2)), source: "Central Bank of Egypt" },
    { organization_id: orgId, currency: "EUR", rate_to_base: "54.20000000", effective_date: d(subMonths(today, 9)), source: "Central Bank of Egypt" },
  ]).select("id"), "currency rates");
  must(await admin.from("financial_profiles").insert([
    { organization_id: orgId, client_id: C["Nile Cosmetics"], billing_currency: "EGP", payment_terms_days: 14, default_tax_rate: "14", billing_email: "accounts@nilecosmetics.example", tax_registration_number: "100-234-567" },
    { organization_id: orgId, client_id: C["Cairo Roastery"], billing_currency: "EGP", payment_terms_days: 21, default_tax_rate: "14" },
  ], { defaultToNull: false }).select("id"), "financial profiles");
  must(await admin.from("campaign_budgets").insert([
    { organization_id: orgId, campaign_id: P["Summer Glow Launch"], currency: "EGP", approved_budget: "350000.00", expected_revenue: "1100000.00", expected_ad_spend: "180000.00", expected_production: "70000.00", expected_influencer: "45000.00", expected_agency_fees: "45000.00", expected_other: "10000.00", notes: "Target 3.5× ROAS on Meta and TikTok." },
    { organization_id: orgId, campaign_id: P["Winter Collection Teaser"], currency: "EGP", approved_budget: "180000.00", expected_revenue: "520000.00", expected_ad_spend: "90000.00", expected_production: "40000.00", expected_influencer: "20000.00", expected_agency_fees: "30000.00" },
    { organization_id: orgId, campaign_id: P["Sahel Summer Bookings"], currency: "EGP", approved_budget: "220000.00", expected_revenue: "700000.00", expected_ad_spend: "150000.00", expected_production: "35000.00", expected_agency_fees: "35000.00" },
    { organization_id: orgId, campaign_id: P["Ramadan Performance Ads"], currency: "USD", approved_budget: "12000.00", expected_revenue: "42000.00", expected_ad_spend: "9000.00", expected_production: "1500.00", expected_agency_fees: "1500.00" },
  ], { defaultToNull: false }).select("id"), "campaign budgets");

  type Rev = { client: string; campaign?: string; on: Date; amount: string; refund?: string; currency?: string; source: string; attribution: string; platform?: string; ref?: string; orders?: number; newCustomers?: number; verified?: string; description: string };
  const revenue = (r: Rev) => ({
    organization_id: orgId, client_id: C[r.client], campaign_id: r.campaign ? P[r.campaign] : null, revenue_date: d(r.on), amount: r.amount,
    refund_amount: r.refund ?? "0", currency: r.currency ?? "EGP", source: r.source, attribution_status: r.attribution, ad_platform: r.platform ?? null,
    order_reference: r.ref ?? null, orders_count: r.orders ?? null, new_customers: r.newCustomers ?? null, verification_status: r.verified ?? "unverified",
    description: r.description, created_by: ids.finance,
  });
  const revenues = must(await admin.from("financial_revenues").insert([
    revenue({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 6), amount: "260000.00", source: "crm", attribution: "attributed", platform: "meta", ref: "SSB-CRM-01", orders: 4, newCustomers: 4, verified: "verified", description: "Chalet bookings — Meta lead ads" }),
    revenue({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 5), amount: "340000.00", source: "crm", attribution: "attributed", platform: "google", ref: "SSB-CRM-02", orders: 5, newCustomers: 5, verified: "verified", description: "Chalet bookings — Google search" }),
    revenue({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 4), amount: "185000.00", refund: "45000.00", source: "crm", attribution: "attributed", platform: "meta", ref: "SSB-CRM-03", orders: 3, newCustomers: 3, verified: "verified", description: "Late-season bookings (one cancellation)" }),
    revenue({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 4), amount: "210000.00", source: "ecommerce_store", attribution: "attributed", platform: "meta", ref: "NC-SHOP-W1", orders: 700, newCustomers: 260, verified: "verified", description: "Online store — Winter collection" }),
    revenue({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 3), amount: "165000.00", refund: "6500.00", source: "ecommerce_store", attribution: "attributed", platform: "tiktok", ref: "NC-SHOP-W2", orders: 540, newCustomers: 190, verified: "verified", description: "Online store — TikTok traffic" }),
    revenue({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 3), amount: "48000.00", source: "pos_system", attribution: "partially_attributed", ref: "NC-POS-W", orders: 210, verified: "unverified", description: "Retail counters (client estimate)" }),
    revenue({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 15), amount: "182500.00", source: "ecommerce_store", attribution: "attributed", platform: "meta", ref: "NC-SHOP-S1", orders: 610, newCustomers: 240, verified: "verified", description: "Online store — launch week" }),
    revenue({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 6), amount: "126750.50", refund: "3250.50", source: "ecommerce_store", attribution: "attributed", platform: "tiktok", ref: "NC-SHOP-S2", orders: 405, newCustomers: 170, verified: "unverified", description: "Online store — TikTok creators" }),
    revenue({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 3), amount: "41000.00", source: "client_reported", attribution: "unattributed", ref: "NC-RETAIL-S", orders: 150, verified: "disputed", description: "Retail uplift reported by client" }),
  ]).select("id, order_reference"), "revenues") as { id: string; order_reference: string }[];
  const R = Object.fromEntries(revenues.map((r) => [r.order_reference, r.id]));

  type Exp = { client?: string; campaign?: string; on: Date; category: string; amount: string; currency?: string; description: string; vendor?: string; paidBy?: string; status?: string; method?: string; platform?: string };
  const expense = (e: Exp) => ({
    organization_id: orgId, client_id: e.client ? C[e.client] : null, campaign_id: e.campaign ? P[e.campaign] : null, expense_date: d(e.on),
    category: e.category, amount: e.amount, currency: e.currency ?? "EGP", description: e.description, vendor: e.vendor ?? null,
    paid_by: e.paidBy ?? (e.client ? "client" : "agency"), payment_status: e.status ?? "paid", payment_method: e.method ?? "bank_transfer",
    ad_platform: e.platform ?? null, created_by: ids.finance,
  });
  const expenses = must(await admin.from("financial_expenses").insert([
    expense({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 6), category: "advertising", amount: "1400.00", currency: "USD", description: "Meta lead ads — June", vendor: "Meta Platforms", platform: "meta", method: "card" }),
    expense({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 5), category: "advertising", amount: "62000.00", description: "Google search campaign", vendor: "Google", platform: "google", method: "card" }),
    expense({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 6), category: "videography", amount: "38000.00", description: "Drone footage", vendor: "SkyFrame Studio", paidBy: "agency" }),
    expense({ client: "Sahel Living", campaign: "Sahel Summer Bookings", on: subMonths(today, 5), category: "agency_fees", amount: "35000.00", description: "Campaign management fee" }),
    expense({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 5), category: "photography", amount: "24000.00", description: "Teaser shoot", vendor: "MUSE Studio", paidBy: "agency" }),
    expense({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 4), category: "advertising", amount: "58000.00", description: "Meta ads — teaser", vendor: "Meta Platforms", platform: "meta", method: "card" }),
    expense({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 3), category: "advertising", amount: "41000.00", description: "TikTok ads — teaser", vendor: "TikTok", platform: "tiktok", method: "card" }),
    expense({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 4), category: "influencers", amount: "22000.00", description: "Beauty creators (3)", vendor: "Creators collective" }),
    expense({ client: "Nile Cosmetics", campaign: "Winter Collection Teaser", on: subMonths(today, 4), category: "agency_fees", amount: "30000.00", description: "Campaign management fee" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 19), category: "photography", amount: "37000.00", description: "Launch key visuals", vendor: "MUSE Studio", paidBy: "agency" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 17), category: "editing", amount: "12500.00", description: "Reels editing", vendor: "Freelance editor", paidBy: "agency", status: "unpaid", method: "instapay" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 14), category: "advertising", amount: "95500.00", description: "Meta ads — launch", vendor: "Meta Platforms", platform: "meta", method: "card" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 7), category: "advertising", amount: "1250.00", currency: "USD", description: "TikTok Spark ads", vendor: "TikTok", platform: "tiktok", method: "card" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 12), category: "influencers", amount: "48000.00", description: "Creator partnerships (4)", vendor: "Creators collective", status: "partially_paid" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 10), category: "agency_fees", amount: "45000.00", description: "Campaign management fee" }),
    expense({ client: "Nile Cosmetics", campaign: "Summer Glow Launch", on: subDays(today, 9), category: "transportation", amount: "3800.00", description: "Shoot transport", vendor: "Careem Business", paidBy: "agency" }),
    expense({ on: subMonths(today, 2), category: "other", amount: "9200.00", description: "Adobe & Figma subscriptions", vendor: "Adobe / Figma", method: "card" }),
    expense({ on: subMonths(today, 1), category: "other", amount: "9200.00", description: "Adobe & Figma subscriptions", vendor: "Adobe / Figma", method: "card" }),
    expense({ on: subDays(today, 4), category: "production", amount: "26000.00", description: "Studio lighting upgrade", vendor: "Cairo Pro Gear", status: "unpaid" }),
  ]).select("id, description"), "expenses") as { id: string; description: string }[];
  const EX = Object.fromEntries(expenses.map((e) => [e.description, e.id]));

  must(await admin.from("financial_adjustments").insert([
    { organization_id: orgId, revenue_id: R["NC-SHOP-S1"], kind: "refund", amount_delta: "4200.00", adjustment_date: d(subDays(today, 5)), reason: "Returned orders after launch week", created_by: ids.finance },
    { organization_id: orgId, expense_id: EX["Meta ads — launch"], kind: "correction", amount_delta: "-1500.00", adjustment_date: d(subDays(today, 2)), reason: "Meta billing credit for disapproved ad", created_by: ids.finance },
  ]).select("id"), "adjustments");
  must(await admin.from("financial_expenses").update({ voided_at: new Date().toISOString(), void_reason: "Entered twice" })
    .eq("id", EX["Shoot transport"]).select("id"), "void expense");

  const perf = (campaign: string, platform: string, on: Date, impressions: number, clicks: number, conversions: string, leads: number, spend: string, value: string | null, roas: string | null, currency = "EGP") => ({
    organization_id: orgId, campaign_id: P[campaign], platform, performance_date: d(on), impressions, clicks, conversions, leads,
    reported_spend: spend, reported_conversion_value: value, reported_roas: roas, currency, created_by: ids.finance,
  });
  must(await admin.from("ad_performance_daily").insert([
    perf("Summer Glow Launch", "meta", subDays(today, 14), 820000, 14800, "590", 0, "95500.00", "214000.00", "2.2408"),
    perf("Summer Glow Launch", "tiktok", subDays(today, 7), 1240000, 21500, "420", 0, "1250.00", "2950.00", "2.3600", "USD"),
    perf("Winter Collection Teaser", "meta", subMonths(today, 4), 560000, 9100, "690", 0, "58000.00", "236000.00", "4.0690"),
    perf("Winter Collection Teaser", "tiktok", subMonths(today, 3), 910000, 12600, "520", 0, "41000.00", "171000.00", "4.1707"),
    perf("Sahel Summer Bookings", "meta", subMonths(today, 6), 310000, 5200, "61", 240, "1400.00", null, null, "USD"),
    perf("Sahel Summer Bookings", "google", subMonths(today, 5), 95000, 6100, "48", 180, "62000.00", "410000.00", "6.6129"),
  ]).select("id"), "ad performance");


  // ---------------------------------------------------------------------------
  // Creative studio (Phase 4)
  // ---------------------------------------------------------------------------
  // Client portal user for Nile Cosmetics.
  ids.client = await ensureUser("Mariam Gad", "client@demo.muse.test");
  must(await admin.from("organization_members").upsert(
    { organization_id: orgId, user_id: ids.client, role: "client", client_id: C["Nile Cosmetics"], employment_type: "external", job_title: "Marketing Manager, Nile Cosmetics" },
    { onConflict: "organization_id,user_id" }).select("user_id"), "client member");

  const day = (n: number) => d(addDays(today, n));
  const content = must(await admin.from("content_items").insert([
    { title: "Summer Glow — launch post", platform: "instagram", content_type: "carousel", publish_date: day(2), publish_time: "18:00", status: "drafting", client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"], assignee_id: ids.designer,
      caption: "Your summer glow starts here ☀️ Meet the new Summer Glow range — light, dewy and made for long days. #SummerGlow #NileCosmetics" },
    { title: "Summer Glow — teaser reel", platform: "instagram", content_type: "reel", publish_date: day(3), publish_time: "19:30", status: "in_review", client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"], assignee_id: ids.photo,
      caption: "Something golden is coming… 3 days to go. #SummerGlow" },
    { title: "Summer Glow — TikTok trend", platform: "tiktok", content_type: "short", publish_date: day(5), publish_time: "20:00", status: "drafting", client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"], assignee_id: ids.photo },
    { title: "Behind the scenes — product shoot", platform: "instagram", content_type: "story", publish_date: day(1), status: "scheduled", client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"], assignee_id: ids.designer,
      caption: "A peek behind the lens at the Summer Glow shoot." },
    { title: "Glow routine in 3 steps", platform: "facebook", content_type: "video", publish_date: day(-3), publish_time: "17:00", status: "published", client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"], assignee_id: ids.photo,
      caption: "Three steps to a summer-ready glow.", published_url: "https://facebook.com/nilecosmetics.example/videos/1" },
    { title: "New logo reveal (teaser)", platform: "instagram", content_type: "post", publish_date: day(12), status: "idea", client_id: C["Cairo Roastery"], project_id: P["Brand Refresh"], assignee_id: ids.designer },
    { title: "Roast of the month — December", platform: "instagram", content_type: "carousel", publish_date: day(7), publish_time: "10:00", status: "changes_requested", client_id: C["Cairo Roastery"], assignee_id: ids.designer,
      caption: "This month's roast: Ethiopian Guji. Notes of peach and jasmine.", notes: "Client wants the price removed from frame 3." },
    { title: "Villa tour — LinkedIn cut", platform: "linkedin", content_type: "video", publish_date: day(8), status: "drafting", client_id: C["Sahel Living"], project_id: P["North Coast Villas Film"], assignee_id: ids.photo },
    { title: "Villa tour — YouTube premiere", platform: "youtube", content_type: "video", publish_date: day(10), publish_time: "21:00", status: "idea", client_id: C["Sahel Living"], project_id: P["North Coast Villas Film"], assignee_id: ids.photo },
    { title: "Holiday hours", platform: "instagram", content_type: "story", publish_date: day(-6), status: "published", client_id: C["Cairo Roastery"], assignee_id: ids.designer },
  ].map((c) => ({ organization_id: orgId, created_by: ids.am, ...c })), { defaultToNull: false }).select("id, title"), "content") as { id: string; title: string }[];
  const CI = Object.fromEntries(content.map((c) => [c.title, c.id]));

  const { data: deliverables } = await admin.from("project_deliverables").select("id, title").eq("organization_id", orgId);
  const DV = Object.fromEntries((deliverables ?? []).map((x) => [x.title, x.id]));
  const jobs = must(await admin.from("production_jobs").insert([
    { title: "Summer Glow product shoot", kind: "photography", stage: "editing", project_id: P["Summer Glow Launch"], client_id: C["Nile Cosmetics"], deliverable_id: DV["Launch carousel"],
      starts_at: at(-2, 10), ends_at: at(-2, 16), due_date: day(1), location: "MUSE studio, Zamalek", lead_id: ids.photo, notes: "Shot list: hero bottle on sand, model close-ups, flat lays (5 SKUs).\nBring the gold reflectors." },
    { title: "Teaser reels — edit", kind: "editing", stage: "review", project_id: P["Summer Glow Launch"], client_id: C["Nile Cosmetics"], deliverable_id: DV["Teaser reels (15s + 30s)"],
      due_date: day(0), lead_id: ids.photo },
    { title: "Drone shoot — North Coast", kind: "videography", stage: "pre_production", project_id: P["North Coast Villas Film"], client_id: C["Sahel Living"],
      starts_at: at(3, 9), ends_at: at(3, 17), due_date: day(6), location: "Hacienda Bay", lead_id: ids.ops, notes: "Drone permit approved. Golden hour slot 16:30–17:15." },
    { title: "Packaging mockups", kind: "design", stage: "planning", project_id: P["Brand Refresh"], client_id: C["Cairo Roastery"], deliverable_id: DV["Packaging mockups"],
      due_date: day(14), lead_id: ids.designer },
    { title: "Q4 range — studio session", kind: "photography", stage: "delivered", project_id: P["Product Photography — Q4 Range"], client_id: C["Nile Cosmetics"],
      starts_at: at(-30, 10), ends_at: at(-30, 15), due_date: d(subDays(today, 20)), location: "MUSE studio, Zamalek", lead_id: ids.photo },
  ].map((j) => ({ organization_id: orgId, created_by: ids.ops, ...j })), { defaultToNull: false }).select("id, title"), "production") as { id: string; title: string }[];
  const J = Object.fromEntries(jobs.map((j) => [j.title, j.id]));
  must(await admin.from("production_assignments").insert([
    { job_id: J["Summer Glow product shoot"], user_id: ids.cd, role_label: "Art direction" },
    { job_id: J["Summer Glow product shoot"], user_id: ids.designer, role_label: "Styling & retouch" },
    { job_id: J["Drone shoot — North Coast"], user_id: ids.photo, role_label: "Camera & drone" },
    { job_id: J["Drone shoot — North Coast"], user_id: ids.am, role_label: "Client liaison" },
  ].map((a) => ({ organization_id: orgId, ...a }))).select("job_id"), "crew");

  // Generated demo images in the private media bucket.
  type Rgb = [number, number, number];
  const images: { title: string; client: string; project?: string; tags: string[]; from: Rgb; to: Rgb }[] = [
    { title: "Carousel frame 1 — hero", client: "Nile Cosmetics", project: "Summer Glow Launch", tags: ["summer glow", "carousel", "hero"], from: [196, 148, 60], to: [92, 52, 28] },
    { title: "Carousel frame 2 — texture", client: "Nile Cosmetics", project: "Summer Glow Launch", tags: ["summer glow", "carousel"], from: [232, 190, 140], to: [150, 90, 60] },
    { title: "Carousel frame 3 — flat lay", client: "Nile Cosmetics", project: "Summer Glow Launch", tags: ["summer glow", "carousel"], from: [240, 214, 170], to: [170, 120, 70] },
    { title: "Teaser still — warm grade", client: "Nile Cosmetics", project: "Summer Glow Launch", tags: ["summer glow", "reel"], from: [210, 120, 60], to: [60, 30, 20] },
    { title: "Teaser still — cool grade", client: "Nile Cosmetics", project: "Summer Glow Launch", tags: ["summer glow", "reel"], from: [120, 150, 180], to: [30, 40, 60] },
    { title: "Q4 range — lipstick set", client: "Nile Cosmetics", project: "Product Photography — Q4 Range", tags: ["q4", "product"], from: [170, 40, 60], to: [60, 10, 20] },
    { title: "Logo direction A", client: "Cairo Roastery", project: "Brand Refresh", tags: ["logo", "branding"], from: [90, 60, 40], to: [30, 20, 15] },
    { title: "Logo direction B", client: "Cairo Roastery", project: "Brand Refresh", tags: ["logo", "branding"], from: [200, 170, 130], to: [90, 60, 40] },
    { title: "Villa exterior — dusk", client: "Sahel Living", project: "North Coast Villas Film", tags: ["villa", "exterior"], from: [60, 120, 170], to: [230, 160, 90] },
  ];
  const media: Record<string, string> = {};
  for (const [i, img] of images.entries()) {
    const png = demoPng(960, 720, img.from, img.to, i + 7);
    const file = `${img.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    const path = `${orgId}/media/${C[img.client]}/${crypto.randomUUID()}/${file}`;
    const up = await admin.storage.from("media").upload(path, png, { contentType: "image/png", upsert: false });
    if (up.error) throw new Error(`media upload: ${up.error.message}`);
    const row = must(await admin.from("media_assets").insert({
      organization_id: orgId, client_id: C[img.client], project_id: img.project ? P[img.project] : null, title: `${img.title} (demo)`, tags: img.tags,
      kind: "image", storage_path: path, file_name: file, mime_type: "image/png", size_bytes: png.length, width: 960, height: 720,
      uploaded_by: img.client === "Sahel Living" ? ids.photo : ids.designer, description: "DEMO DATA — generated placeholder image.",
    }).select("id").single(), "media") as { id: string };
    media[img.title] = row.id;
  }

  // Approvals go through the same database functions the app uses, as real users.
  const as = async (key: string) => {
    const c = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const r = await c.auth.signInWithPassword({ email: `${key}@demo.muse.test`, password: password! });
    if (r.error) throw new Error(`${key} sign-in: ${r.error.message}`);
    return c;
  };
  const designer = await as("designer");
  const photo = await as("photo");
  const cd = await as("cd");
  const client = await as("client");
  const submit = async (who: typeof designer, a: { project: string; title: string; description?: string; audience: "client" | "internal"; due?: number; deliverable?: string; content?: string; note?: string; assets: string[] }) =>
    must(await who.rpc("submit_approval", {
      p_project: P[a.project], p_title: a.title, p_description: a.description ?? null, p_audience: a.audience, p_due: a.due != null ? day(a.due) : null,
      p_deliverable: a.deliverable ? DV[a.deliverable] : null, p_content: a.content ? CI[a.content] : null, p_note: a.note ?? null,
      p_assets: a.assets.map((t) => media[t]),
    }), `submit ${a.title}`) as string;
  const decide = async (who: typeof designer, id: string, kind: string, comment?: string, internal = false) =>
    must(await who.rpc("decide_approval", { p_request: id, p_kind: kind, p_comment: comment ?? null, p_internal: internal }), `decide ${kind}`);

  const carousel = await submit(designer, {
    project: "Summer Glow Launch", title: "Launch carousel — final frames", audience: "client", due: 1, deliverable: "Launch carousel",
    description: "The three hero frames for the launch carousel. Copy goes on top in the final export.", note: "Final retouch, export at 1080 × 1350.",
    assets: ["Carousel frame 1 — hero", "Carousel frame 2 — texture", "Carousel frame 3 — flat lay"],
  });
  await decide(cd, carousel, "comment", "Frame 2 could take a touch more contrast before we send finals.", true);
  const teaser = await submit(photo, {
    project: "Summer Glow Launch", title: "Teaser reel — colour grade", audience: "client", due: 2, deliverable: "Teaser reels (15s + 30s)", content: "Summer Glow — teaser reel",
    description: "Pick the colour grade for the teaser reels.", note: "Two grades to compare.", assets: ["Teaser still — cool grade"],
  });
  await decide(client, teaser, "changes_requested", "Please go warmer — the cool grade doesn't match the Summer Glow packaging.");
  must(await photo.rpc("resubmit_approval", { p_request: teaser, p_note: "Warmer grade applied across both cuts.", p_assets: [media["Teaser still — warm grade"]] }), "resubmit");
  const launchPost = await submit(designer, {
    project: "Summer Glow Launch", title: "Launch post — caption & schedule", audience: "client", content: "Summer Glow — launch post", assets: [],
  });
  await decide(client, launchPost, "approved", "Looks great, go ahead!");
  const logos = await submit(designer, {
    project: "Brand Refresh", title: "Logo directions A/B", audience: "internal", due: 3, deliverable: "Logo suite",
    description: "Internal pass before we show Cairo Roastery.", assets: ["Logo direction A", "Logo direction B"],
  });
  await decide(cd, logos, "approved", "Direction A for the client presentation; keep B as the alternative.");

  // ---------------------------------------------------------------------------
  // Automations (Phase 5). No advertising platform is connected here: a real
  // connection needs a real authorization, so the demo never fakes one.
  // Conversions go through the same import function the app uses.
  // ---------------------------------------------------------------------------
  const finance = await as("finance");
  const cairo = (day: Date, hh: number, mm = 0) => { const x = new Date(day); x.setUTCHours(hh - 2, mm, 0, 0); return x.toISOString(); }; // Cairo wall time
  const conv = (client: string, ref: string, convertedAt: string, value: string, touches: { platform: string; campaign: string; at: string; interaction?: "click" | "view" }[]) =>
    touches.length
      ? touches.map((t) => ({ client_id: C[client], order_reference: ref, converted_at: convertedAt, value, currency: "EGP", platform: t.platform, campaign_id: P[t.campaign], touched_at: t.at, interaction: t.interaction ?? "click" }))
      : [{ client_id: C[client], order_reference: ref, converted_at: convertedAt, value, currency: "EGP" }];
  const s1 = subDays(today, 13), s2 = subDays(today, 11), s3 = subDays(today, 8), s4 = subDays(today, 5);
  must(await finance.rpc("commit_import", {
    p_org: orgId, p_kind: "conversions", p_file_name: "demo-store-orders-sample.csv",
    p_rows: [
      // A sample of individual store orders with the ad touches the client's analytics recorded.
      ...conv("Nile Cosmetics", "NC-ORD-1001", cairo(s1, 20, 15), "1450.00", [{ platform: "meta", campaign: "Summer Glow Launch", at: cairo(s1, 19, 40) }]),
      ...conv("Nile Cosmetics", "NC-ORD-1002", cairo(s2, 13, 5), "2380.00", [
        { platform: "meta", campaign: "Summer Glow Launch", at: cairo(subDays(s2, 4), 21, 0), interaction: "view" },
        { platform: "meta", campaign: "Summer Glow Launch", at: cairo(subDays(s2, 2), 18, 30) },
        { platform: "tiktok", campaign: "Summer Glow Launch", at: cairo(s2, 12, 50) },
      ]),
      ...conv("Nile Cosmetics", "NC-ORD-1003", cairo(s3, 22, 10), "980.00", [{ platform: "tiktok", campaign: "Summer Glow Launch", at: cairo(s3, 21, 55) }]),
      ...conv("Nile Cosmetics", "NC-ORD-1004", cairo(s3, 11, 0), "3120.00", [
        { platform: "tiktok", campaign: "Summer Glow Launch", at: cairo(subDays(s3, 3), 20, 0) },
        { platform: "meta", campaign: "Summer Glow Launch", at: cairo(subDays(s3, 1), 9, 15) },
      ]),
      ...conv("Nile Cosmetics", "NC-ORD-1005", cairo(s4, 16, 45), "760.00", []), // no ad touch: stays unattributed
      ...conv("Nile Cosmetics", "NC-ORD-1006", cairo(s4, 19, 20), "1890.00", [{ platform: "meta", campaign: "Summer Glow Launch", at: cairo(subDays(s4, 20), 19, 0) }]), // outside a 7-day window
    ],
  }), "demo conversions");
  must(await finance.from("attribution_settings").insert([
    { organization_id: orgId, client_id: null, model: "last_touch", click_window_days: 7, view_window_days: 1, position_first_pct: "40", position_last_pct: "40", notes: "Agency default (demo)." },
    { organization_id: orgId, client_id: C["Nile Cosmetics"], model: "position_based", click_window_days: 28, view_window_days: 1, position_first_pct: "40", position_last_pct: "40", notes: "Longer consideration for skincare purchases (demo)." },
  ]).select("id"), "attribution settings");
  must(await finance.rpc("evaluate_financial_alerts", { p_org: orgId }), "alerts");

  console.log("Demo data created. Sign in as owner@demo.muse.test (or ops@, am@, cd@, designer@, photo@, finance@, or client@ for the client portal) with DEMO_USER_PASSWORD.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
