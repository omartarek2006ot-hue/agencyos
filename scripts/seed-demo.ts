/**
 * =============================================================================
 *  AgencyOS — DEMO DATA SEED SCRIPT
 *  Creates a clearly-labelled demo dataset for the MUSE organization:
 *  demo users (one per role), clients, projects, tasks, calendar events,
 *  invoices and payments. Every demo user's email ends in @demo.muse.test.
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
      { organization_id: orgId, name: "Nile Cosmetics", industry: "Beauty", primary_contact_name: "Mariam Gad", email: "mariam@nilecosmetics.example", phone: "+20 100 000 0001", status: "active", account_manager_id: ids.am, services: ["Social media", "Photography"], start_date: d(subMonths(today, 10)), website: "https://nilecosmetics.example" },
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
      { organization_id: orgId, client_id: C["Atelier Noor"], kind: "project", name: "Identity & Lookbook", type: "branding", status: "planning", priority: "low", start_date: d(addDays(today, 5)), end_date: d(addDays(today, 50)), budget: "120000.00", currency: "EGP", owner_id: ids.cd },
    ], { defaultToNull: false }).select("id, name"),
    "projects",
  ) as { id: string; name: string }[];
  const P = Object.fromEntries(projects.map((p) => [p.name, p.id]));

  const t = (title: string, project: string, assignee: string, status: string, priority: string, due: number, hours: string) => ({
    organization_id: orgId, project_id: P[project], title, assignee_id: ids[assignee], status, priority,
    due_date: d(addDays(today, due)), estimated_hours: hours, created_by: ids.ops,
  });
  must(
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
    ], { defaultToNull: false }).select("id"),
    "tasks",
  );

  const at = (days: number, hour: number) => { const x = addDays(today, days); x.setHours(hour, 0, 0, 0); return x.toISOString(); };
  must(
    await admin.from("calendar_events").insert([
      { organization_id: orgId, title: "Weekly status — Nile Cosmetics", type: "meeting", starts_at: at(1, 11), ends_at: at(1, 12), client_id: C["Nile Cosmetics"], location: "Google Meet" },
      { organization_id: orgId, title: "Brand Refresh review", type: "client_approval", starts_at: at(4, 14), ends_at: at(4, 15), client_id: C["Cairo Roastery"], project_id: P["Brand Refresh"], location: "MUSE studio" },
      { organization_id: orgId, title: "Drone shoot — North Coast", type: "video_production", starts_at: at(3, 7), ends_at: at(3, 15), client_id: C["Sahel Living"], project_id: P["North Coast Villas Film"], location: "Hacienda Bay" },
      { organization_id: orgId, title: "Atelier Noor kick-off", type: "meeting", starts_at: at(5, 10), ends_at: at(5, 12), client_id: C["Atelier Noor"] },
      { organization_id: orgId, title: "Summer Glow go-live", type: "campaign_launch", starts_at: at(9, 9), all_day: true, client_id: C["Nile Cosmetics"], project_id: P["Summer Glow Launch"] },
    ], { defaultToNull: false }).select("id"),
    "events",
  );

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

  console.log("Demo data created. Sign in as owner@demo.muse.test (or ops@, am@, cd@, designer@, photo@, finance@) with DEMO_USER_PASSWORD.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
