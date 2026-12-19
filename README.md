# AgencyOS

**Everything your agency needs. One workspace.**

AgencyOS is an agency management system: clients, projects and campaigns, tasks, team, creative production, approvals, billing and campaign financial intelligence in one place. The first deployment is for **MUSE — Creating Influence**. The architecture is multi-tenant, so more organizations can be added later without a rebuild.

> **Build status: Phase 4 (Creative Studio and client portal) complete.** Modules for later phases appear in the navigation with a clear "Scheduled · Phase N" page. None of them pretend to work. See [Roadmap](#roadmap).

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn/ui-pattern components on Radix primitives, Lucide icons, Recharts |
| Forms | React Hook Form and Zod. The same schemas validate on the client and again in server actions. |
| Backend | Supabase: PostgreSQL, Auth, Row Level Security, Storage (client logos, profile images, file attachments) |
| Money | PostgreSQL `NUMERIC` and `decimal.js`. JavaScript floats are never used for money arithmetic. |
| Tests | Vitest (unit), SQL test suite (RLS, integrity, Storage policies), Playwright (end-to-end flows and a route × role crawler) |

## Quick start

### 1. Requirements
- Node.js 20.9+ (22 recommended)
- A Supabase project, **or** the [Supabase CLI](https://supabase.com/docs/guides/cli) with Docker for a local stack

### 2. Install
```bash
npm install
cp .env.example .env.local
```

### 3. Database

**Option A: hosted Supabase project**
1. Create a project at supabase.com.
2. Apply the migrations in `supabase/migrations/` in filename order. Either paste each one into the SQL editor, or run:
   ```bash
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
3. Copy the Project URL, the anon key and the service role key (Project Settings → API) into `.env.local`.
   The Phase 2 migration creates the two Storage buckets and their policies (see [File storage](#file-storage)); no manual bucket setup is needed.
4. Under Authentication → URL Configuration, set the Site URL to your app URL and add `<app-url>/auth/callback` to the redirect URLs.

**Option B: local Supabase (Docker)**
```bash
npx supabase init        # once; keeps the existing supabase/migrations folder
npx supabase start       # prints the local URL, anon key and service_role key
npx supabase db reset    # applies all migrations
```
Put the printed values into `.env.local` (`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`).

### 4. Run
```bash
npm run dev
```
Open http://localhost:3000.
- **Real setup:** set `ALLOW_PUBLIC_SIGNUP=true`, sign up, and create the MUSE organization on the onboarding screen. You become its owner. Then set `ALLOW_PUBLIC_SIGNUP=false` and add everyone else from **Settings → Users & Permissions**. Only the first organization can be self-created; see [Multi-tenancy](#multi-tenancy).
- **After bootstrap, also turn off sign-ups in Supabase** (Dashboard → Authentication → Sign In / Providers → *Allow new users to sign up*). `ALLOW_PUBLIC_SIGNUP` only hides the `/signup` page; the Supabase Auth API accepts sign-ups directly unless they are disabled there. Accounts created that way get no organization and see "Waiting for access", but there is no reason to allow them.
- **Password reset:** add `<NEXT_PUBLIC_APP_URL>/auth/callback` to Authentication → URL Configuration → Redirect URLs, and configure SMTP for production. Users reset passwords from **Forgot your password?** on the login page, and change them under **My profile** (the current password is required).
- **Demo data:** set `DEMO_USER_PASSWORD` and run `npm run seed:demo`. This creates MUSE with one demo user per role (`owner@demo.muse.test`, `ops@`, `am@`, `cd@`, `designer@`, `photo@`, `finance@`, and `client@` — a client-portal user for Nile Cosmetics) plus sample clients (with contract and social details), projects and campaigns with teams, milestones, deliverables and discussion, tasks, calendar events with attendees, availability, invoices and payments, plus Phase 3 finance data: exchange rates, billing profiles, campaign plans, revenue (with a refund and a correction), expenses (one voided), and platform-reported delivery figures, plus Phase 4 studio data: a content plan, productions with crew, generated sample images in the `media` bucket, and approval requests in several states (pending, changes requested then resubmitted, approved by the client, internal). **Use it on development projects only.**

If the Supabase variables are missing, the app shows a `/setup` page explaining what to configure.

## Environment variables

Documented in [`.env.example`](.env.example).

| Variable | Exposure | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | Supabase API URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Anon key. Safe to expose because all access goes through RLS. |
| `NEXT_PUBLIC_APP_URL` | public | Used for auth email redirects |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | Creating users in Users & Permissions, and the seed script |
| `ALLOW_PUBLIC_SIGNUP` | server | Enables `/signup` (bootstrap only) |
| `DEMO_USER_PASSWORD` | seed script | Password for demo users |

The service role key is imported only in `src/lib/supabase/admin.ts`, which is marked `server-only`. It is used only after an explicit permission check.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (money, financial formulas and N/A handling, date ranges, permissions, navigation filtering, the Excel writer) |
| `npm run test:db` | RLS, integrity and security-regression tests (`supabase/tests/*.test.sql`). Needs `DATABASE_URL` pointing at a migrated database, e.g. `postgresql://postgres:postgres@127.0.0.1:54322/postgres` for the local CLI stack. Runs in a transaction and rolls back. |
| `npm run test:e2e` | Playwright smoke test against a running, freshly demo-seeded app (`BASE_URL`, `DEMO_USER_PASSWORD`). It creates and removes records, so re-seed before running it again. |
| `npm run test:e2e:ops` | Phase 2 flows: client CRUD, logo upload, files (upload, signed download, delete), projects with milestones, deliverables and discussion, task list/board/calendar (including keyboard drag), team profiles and availability, calendar events, and per-role restrictions. Needs Storage. Re-seed first. |
| `npm run test:e2e:finance` | Phase 3 flows: revenue (validation, duplicate order references, refunds, history, voids), expenses with corrections, exchange rates, campaign plans and platform figures, invoices (draft → issue → partial payment, overpayment refused, PDF), billing profiles, report previews and PDF/Excel exports, read-only finance for operations managers, and no finance access for designers or signed-out users. Re-seed first. |
| `npm run test:e2e:creative` | Phase 4 flows: content planning on the calendar, productions with crew and stages, media upload (validation, preview, tags, filters), approval submission, internal notes, the client requesting changes in the portal, revision rounds, approval and its sync to content, portal invoices and PDF, and per-role restrictions. Needs Storage. Re-seed first. |
| `node tests/e2e/crawl.mjs` | Opens every route (and client, project, task and team detail pages and alternate views) as every role, plus suspended, portal and no-organization users. It checks access against the database permission matrix, the navigation, layout overflow at desktop, tablet and mobile widths, console errors and open redirects. Needs `SUPABASE_SERVICE_ROLE_KEY` to create its fixture users. |
| `npm run seed:demo` | Demo data (see above) |

## Security model

- **Row Level Security on every table.** Every organization-owned row has an `organization_id`. Policies call `has_permission(org, 'module.action')`, which joins the caller's active membership to the `role_permissions` matrix. The UI hides what a role can't do, but the database is the enforcement point.
- **Roles:** Owner/Admin, Operations Manager, Account Manager, Creative Director, Designer/Editor, Photographer/Videographer, Finance Manager, Client. The full matrix is visible in **Users & Permissions**.
- **Guards in the database:**
  - Only `users.manage` can change roles or status.
  - Only owners can grant, change or remove the owner role.
  - The last active owner can't be demoted or removed.
  - A membership's user and organization can never change.
  - Records can't be moved between organizations.
  - Cross-tenant references are rejected by `enforce_same_org` triggers.
  - Profile emails mirror `auth.users` and can't be edited directly.
  - Internal functions such as `recalculate_invoice` are not callable through the API.
- **Team self-service:** members may change only their own availability (status, note, return date); job details and capacity need `team.manage`, and roles or access need `users.manage`. Profile images must be files uploaded to the organization's own folder; arbitrary image URLs are rejected.
- **Comments:** anyone who can read a project or task can discuss it. Comments are posted as yourself only, only the author can edit (the thread can't be changed), and authors or people with the module's delete permission can remove them.
- **Activity feed is permission-filtered:** each activity carries the permission needed to see it, so a designer never sees invoice or payment events.
- **Time zones:** dashboard ranges, "today", overdue checks and all displayed times use the organization's time zone (default `Africa/Cairo`).
- **HTTP hardening:** `next.config.ts` sends `X-Frame-Options: DENY`, `frame-ancestors 'none'`, HSTS, `nosniff`, a strict referrer policy and a permissions policy. Post-login redirects accept same-site paths only.
- **Audit trail:** a trigger writes every insert, update and delete on core tables to `audit_logs` (old and new row, changed fields, actor). The app can't edit or delete audit rows. A human-readable `activities` feed powers the dashboard.
- **Financial integrity:**
  - Invoice totals are computed in the database. Client-submitted totals and statuses are ignored; new invoices always start as drafts, and only valid status transitions are accepted.
  - Issued invoices are locked; cancel and re-issue instead.
  - Payments can't be edited or deleted, only voided with a reason.
  - Overpayments and currency mismatches are rejected.
  - Exchange rates are frozen on each document.
  - Dashboard money figures travel as strings to preserve `NUMERIC` precision.
- **Agency billing vs campaign money:** Invoices and payments are MUSE's own revenue. Campaign revenue (the client's sales) and campaign costs live in a separate ledger, and every screen and report shows the two in separate sections. They are never added together.
- **The financial ledger is append-only in effect:**
  - Amounts, dates, currencies and client or campaign links on revenue and expense entries can't be edited. Only descriptive fields can change, such as verification, attribution, vendor and payment status.
  - Changes go through immutable adjustments (corrections, refunds) or a void with a reason. Entries can't be deleted.
  - Every change to financial tables is written to the append-only `financial_audit_logs`, which needs `finance.read` and `audit.read` to view.
- **No double counting:**
  - An order reference can be recorded only once per client, enforced by a unique index.
  - Platform-reported conversion values and ROAS are stored apart from recorded sales and never summed as revenue.
  - Every revenue entry carries its source, attribution and verification status.
- **Money:** all amounts are `NUMERIC` in the database, travel as strings, and are calculated with `decimal.js` (`src/lib/finance/calc.ts`). Ratios whose denominator is zero show **N/A**. Each entry freezes the exchange rate in force on its date. An entry in a currency with no rate on or before that date is refused, so no rate is ever guessed.

## File storage

Two Supabase Storage buckets are created by migration `0006`:

| Bucket | Visibility | Contents | Who can write |
|---|---|---|---|
| `attachments` | **private** (25 MB per file) | Files on clients, projects and tasks, stored as `{org}/{clients\|projects\|tasks}/{record}/…` | Users with the module's `write` permission. Reading needs the module's `read` permission. Downloads use 60-second signed URLs. |
| `brand-assets` | **public read** (2 MB, PNG/JPEG/WebP/GIF) | Client logos `{org}/logos/{client}/…` and profile images `{org}/avatars/{user}/…` | Logos: `clients.write`. Profile images: the person themselves, or `team.manage`. |

| `media` | **private** (200 MB per file; images, MP4/MOV/WebM/MPEG video, WAV, PDF) | Media library files `{org}/media/{client}/…` (migration `0008`) | `creative.write`. Staff read with `creative.read`; a portal client can only open files that were sent to them for approval. Previews and downloads use signed URLs. |

The bucket limit is an upper bound: Supabase also has a project-wide upload limit (50 MB by default, set under Storage settings), and the smaller of the two applies. Raise the project limit if the team uploads large video files.

Logos and profile images are public because `<img>` tags can't send auth headers. File names are random UUIDs, so they can't be guessed, but don't upload anything confidential as a logo or avatar. Attachment rows are immutable, their paths are checked against their record, and deleting a client, project or task also removes its files from Storage.

## Modules (Phase 4 — Creative Studio and client portal)

Navigation: **Creative Studio**. Pages need `creative.read` (owner, operations, account managers, creative director, designers, photographers); changes need `creative.write`. Approving or rejecting on the agency's side needs `approvals.review` (owner, operations, account managers, creative director). Finance has no studio access.

- **Content Planner:** monthly calendar and list of posts per client and project, with platform, content type, publish date and time, caption, hashtags, creator, status and published link. Content can't be marked approved by hand; that only happens through an approval.
- **Production Manager:** photo shoots, video shoots and other jobs with schedule (timed or all-day), location, editing stage (planning → shooting → editing → review → delivered), due date, linked deliverable, lead and crew with roles. Delivery is time-stamped.
- **Media Library:** upload images and video (type and size checked in the browser and in the database), organised by client and project, with tags, search, filters by type, client and project, previews, file details and signed downloads. File facts are immutable, and files in an open review can't be deleted.
- **Approvals:** submit files and/or a content item for internal or client review. Each round keeps its files; comments, internal notes (never shown to clients), change requests and rejections (both need an explanation), approvals and withdrawals form an immutable history. Nobody can approve their own submission. Decisions recorded by staff on a client's behalf are marked as such. An approval moves the linked content item and deliverable to approved.
- **Client portal** (`/portal`, client role only): the client's projects and deliverables, approvals waiting for them (with files and decision buttons), approved and scheduled content, and issued invoices with PDF download. Portal data comes from dedicated functions that return only client-safe columns, so internal notes, budgets and other clients' data never reach it.
- **Calendar:** a "Creative studio" layer shows publishing dates, shoots and approval due dates.

## Modules (Phase 3 — Financial Intelligence)

Navigation: **Financial Intelligence**. Pages need `finance.read`; invoices need `invoices.read`. Writing needs `finance.write` or `invoices.write`. Operations and account managers can read finance; creative roles can't see it.

- **Financial Overview** (`/finance`):
  - Filters: date range, client, campaign, advertising platform and currency.
  - *Campaign results*: net revenue, verified share, ad spend, campaign costs, profit and margin, ROI, ROAS.
  - *MUSE agency finances*: invoiced, collected and collection rate, outstanding, overdue, costs MUSE carried, agency profit.
  - Monthly trends, expenses by category, whole-campaign *plan vs actual*, a campaign comparison table, and alerts: overdue invoices, unpaid expenses, over-budget, loss-making and below-plan campaigns, unverified revenue.
  - The platform filter shows a notice that totals are partial.
- **Client Financials** (`/finance/clients`, `/finance/clients/:id`):
  - Per-client campaign results next to MUSE billing.
  - The client dashboard adds a trend, its campaigns, entries not linked to any campaign, recent payments, and the client's **billing profile** (default currency, payment terms, tax rate, tax registration, billing email and address), which new invoices pick up.
- **Campaign Financials** (`/finance/campaigns`, `/finance/campaigns/:id`):
  - The **plan**: approved budget and expected revenue, ad spend, production, influencer, agency-fee and other costs.
  - Expected vs actual with variance and variance %, budget used and remaining, AOV, orders, new customers, cost per new customer, verified revenue, and costs by category.
  - Platform-reported delivery figures (impressions, clicks, CTR, conversions, CPM, CPC, CPA, CPL), entered by hand per day and platform. These are labelled as unverified.
  - Running campaigns are never flagged "below plan", because their numbers are not final yet.
- **Revenue & Expenses** (`/finance/ledger`):
  - Revenue entries: source, attribution, verification, platform, order reference, orders and new customers.
  - Expenses in the 10 spec categories, borne by the client or by MUSE (client-less entries are MUSE internal costs), with payment status and method and an optional private receipt (PDF/PNG/JPEG/WebP, 10 MB, `receipts` bucket, 60-second signed downloads).
  - Corrections, refunds, voids and a per-entry history.
  - Exchange rates (`Currency rates` tab). The base currency locks once financial records exist.
- **Invoices & Payments** (`/finance/invoices`):
  - Drafts with line items, live totals and profile defaults; issue (which locks the invoice), cancel with a reason, delete drafts.
  - Partial payments, with overpayments refused. Payments are voided with a reason, never edited.
  - Each invoice downloads as a **PDF** (`/finance/invoices/:id/pdf`).
- **Financial Reports** (`/finance/reports`):
  - Agency-wide, client or campaign reports for any date range.
  - One report model feeds the on-screen preview, the **PDF** and the **Excel** file (`/finance/reports/export`), so they always agree.
  - Excel files carry real numeric cells written from exact decimals, with a summary sheet and one sheet per table.
- **Not in Phase 3 (scheduled for Phase 5):** forecasting, advertising-platform connections (Meta, Google, TikTok), automatic imports, attribution models and automated alert delivery. Their pages say so. The PDF fonts are the PDF standard set, so Arabic text in names or descriptions prints as "?" in PDFs; Excel files keep it intact.

## Modules (Phase 2)

- **Clients (CRM):** searchable, filterable, sortable list. Each client has a profile with tabs: overview (contact, address, website, social accounts, account manager, services, contract, internal notes), projects, campaigns, financials (`invoices.read`: invoiced, collected, outstanding and overdue in the base currency, plus project budgets), files and activity history. Clients with projects or invoices can be archived but not deleted.
- **Projects & Campaigns:** every service type in the spec (social media campaigns, branding, photography, videography, digital advertising, marketing strategy, graphic design, custom). Status, priority, dates, budget (exact decimal), lead and assigned team, milestones, deliverables with their own status, tasks, files, discussion, financials and activity.
- **Tasks:** list (search, filters, sorting, paging), Kanban board (drag with mouse, touch or keyboard: arrow keys move one column), and month calendar by deadline. Each task has a detail page with comments and attachments.
- **Team:** directory with department, role, availability and employment filters; open tasks, overdue tasks and a 7-day workload against weekly capacity. Profiles show contact details, active projects and assigned tasks.
- **Calendar:** month, week and day views of meetings, shoots, video production, launches, publishing, client approvals and other events, plus task deadlines, project deadlines and campaign launch dates. Events can link to a client or project and have attendees. All times are entered and shown in the organization's time zone.

## Multi-tenancy

The data model supports any number of organizations, and a user can belong to several (there is an org switcher in the user menu). For the MUSE-only deployment, `platform_settings.allow_multi_org = false`. Only the first organization can be self-created. Later signups must be added by an administrator. To open the platform to more agencies:
```sql
update public.platform_settings set allow_multi_org = true;
```

## Project structure

```
src/
  app/
    (auth)/            login, signup, onboarding
    (app)/             authenticated shell: dashboard, settings, module routes
    auth/callback/     email-link code exchange
    portal/            external client portal
  components/
    ui/                design-system primitives (button, dialog, table, …)
    layout/            sidebar, app shell, navigation config
    shared/            page header, stat card, empty/error states, badges
  features/<module>/   schemas (Zod), server actions, queries and module UI
  lib/
    auth/              session context, permissions
    supabase/          browser, server, admin and proxy clients
    money.ts           decimal-safe money helpers
    finance/calc.ts    financial formulas (ROI, ROAS, CPM, variance, …) with N/A for zero denominators
    pdf/, xlsx/        PDF (pdf-lib) and Excel (hand-written OOXML via fflate) writers
  proxy.ts             session refresh and route protection (Next 16 "proxy", formerly middleware)
supabase/
  migrations/          SQL migrations (source of truth for schema, RLS and triggers)
  tests/               SQL RLS and integrity tests
scripts/seed-demo.ts   DEMO data seed
tests/unit, tests/e2e
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Setup, schema, auth, RBAC and RLS, design system, sidebar, dashboard, Users & Permissions, General settings, Audit logs | ✅ Done |
| 2. Operations | Clients (CRM), Projects & Campaigns, Tasks (list, Kanban, calendar), Team, Calendar, file storage | ✅ Done |
| 3. Financial Intelligence | Financial tables, revenue and expense entry, budgets, calculation engine, client and campaign dashboards, invoices UI, reports (PDF/Excel) | ✅ Done |
| 4. Creative Studio | Content planner, production, media library, approvals, client portal | ✅ Done |
| 5. Automations | Meta, Google Ads and TikTok integrations, sync, attribution, alerts, forecasting | Next |
| 6. AI | Assistant grounded in authorized AgencyOS data | Planned |

## Notes
- The shadcn/ui CLI wasn't used. The components in `src/components/ui` follow shadcn's pattern (Radix, `cva`, `cn`) and are owned in-repo.
- Next.js 16's `cacheComponents` is off. Every page is per-user and permission-filtered, so pages render dynamically.
- To generate typed Supabase clients later: `npx supabase gen types typescript --local > src/types/database.ts`.
