# AgencyOS Architecture

## Principles
1. **The database is the security boundary.** RLS policies plus integrity triggers. Server actions validate input and check permissions too, but never instead of RLS.
2. **One source of truth per concern.** Schema, policies and the role→permission matrix live in SQL migrations. Zod schemas are shared between client forms and server actions.
3. **Money is exact.** `NUMERIC` columns, aggregation in SQL, values sent to the browser as strings, arithmetic in `decimal.js`. Floats appear only at the final rendering step (bar heights, `Intl` formatting).
4. **Feature modules.** `src/features/<module>` owns its schemas, actions, queries and module-specific UI. `src/components` holds only cross-cutting UI.
5. **Honest UI.** Modules that aren't built yet say so. Integrations will never show "connected" without a real authorized connection.

## Request flow
```
Browser → proxy.ts (refresh Supabase session, redirect anonymous users)
        → (app)/layout.tsx → getAuthState()  [cached per request]
             user (auth.getUser) → memberships → active org (cookie aos_org)
             → my_permissions(org) RPC → PermissionSet
        → page: requireContext('perm') → queries via user-scoped Supabase client (RLS)
Mutations: client form (RHF + Zod) → server action → requirePermission() → Zod parse
           → Supabase (RLS + triggers) → revalidatePath → toast
```

## Data model (Phase 1)

| Area | Tables |
|---|---|
| Tenancy and identity | `organizations`, `profiles` (1:1 `auth.users`), `organization_members` (role, status, capacity, `client_id` for portal users), `platform_settings` |
| Authorization | `permissions`, `role_permissions`; functions `has_permission`, `is_org_staff`, `my_permissions`, `create_organization` |
| Audit | `audit_logs` (immutable diff), `activities` (feed); generic trigger `audit_row_change` |
| Operations | `clients`, `projects` (`kind` = project or campaign), `project_members`, `tasks`, `calendar_events`, `calendar_event_attendees` |
| Agency billing | `invoices`, `invoice_items`, `payments`, `invoice_counters` |
| Reference | `currencies` |
| Reporting | `dashboard_summary(org, from, to)`, which runs as SECURITY INVOKER so RLS applies |

Every organization-owned table has `organization_id uuid not null`, UUID primary keys, foreign keys, indexes on the common filters, and `created_at`/`updated_at`.

### Added in Phase 2 (operations, migration 0006)

| Area | Tables and functions |
|---|---|
| Team | `organization_members.availability` (available, busy, on leave, unavailable), `availability_note`, `available_from`; self-service policy `members_update_self` plus the `guard_member_self_update` trigger; `set_member_avatar()` and the `guard_profile_avatar` trigger |
| Project plan | `project_milestones`, `project_deliverables` (status, quantity, assignee; `delivered_at` stamped by trigger) |
| Collaboration | `comments` (exactly one of project or task; author-only edits of the body), `attachments` (exactly one of client, project or task; immutable; path checked against the record) |
| Storage | buckets `attachments` (private) and `brand-assets` (public read); policies on `storage.objects` reuse `has_permission` via the path's organization segment |
| Reporting | `client_financial_summary(client)`, `project_financial_summary(project)` (SECURITY INVOKER; money as text) |

Comment and attachment activity is gated by the permission of the record it belongs to (`tasks.read`, `projects.read` or `clients.read`), and task-level activity carries the task's project and client so it shows in their feeds.

### Added in Phase 3 (financial intelligence, migration 0007)

| Area | Tables and functions |
|---|---|
| Rates | `currency_rates` (rate to base per currency and effective date), `resolve_exchange_rate(org, currency, date)`, `fin_require_rate`; the base currency locks once invoices or entries exist |
| Profiles and plans | `financial_profiles` (per-client billing defaults), `campaign_budgets` (one per campaign: approved budget and expected revenue and costs per bucket, with the rate frozen when saved) |
| Ledger | `financial_revenues` and `financial_expenses`: original currency plus a frozen rate, generated base-currency columns, and source, attribution and verification metadata. Amounts, dates, currency and links are immutable (`fin_entries_before_update`); entries can't be deleted, only voided with a reason. A unique partial index on `(org, client, lower(order_reference))` prevents duplicate sales. |
| Adjustments | `financial_adjustments` (correction or refund for exactly one entry; signed, with a reason; immutable). A trigger rolls them into the parent's totals under the `aos.internal_recalc` flag. |
| Platform data | `ad_performance_daily` (manual entries now, imports and API in Phase 5): impressions, reach, clicks, conversions, leads, reported spend, reported conversion value and ROAS. These are kept apart from recorded revenue and expenses. |
| Audit | `financial_audit_logs`: append-only, written by a SECURITY DEFINER trigger on every financial table |
| Storage | private bucket `receipts` (`{org}/expenses/{random}/{file}`) |
| Aggregates | `fin_revenue_rows`, `fin_expense_rows`, `finance_campaign_rollup`, `finance_monthly_trend`, `finance_expense_breakdown`, `finance_agency_summary`. All are SECURITY INVOKER, so RLS applies; money comes back as text; voided entries are excluded. |

The aggregates return totals; every ratio (ROI, ROAS, margin, CPM, CPC, CTR, CPA, CPL, conversion rate, AOV, CAC, variance %) is computed in `src/lib/finance/calc.ts` with decimal.js, returning `null` (shown as N/A) for a zero denominator. Totals across campaigns are recomputed from summed amounts, never averaged from per-campaign percentages. Reports (`src/features/finance/report.ts`) build one model that the preview, `PdfWriter` and the OOXML writer all render.

`financial_forecasts` is deferred to Phase 5 together with forecasting.

### Added in Phase 4 (creative studio and portal, migration 0008)

| Area | Tables and functions |
|---|---|
| Content | `content_items` (client, project, platform, type, publish time, caption, hashtags, creator, status, published URL). Triggers check that links belong to one client and organization and that the creator is staff; `approved` can only be set by the approval flow (`aos.approval_sync`). |
| Production | `production_jobs` (kind, stage, timed or all-day session, location, due date, deliverable, lead; client derived from the project) and `production_assignments` (crew with roles). |
| Media | `media_assets` (path `{org}/media/{client}/…`, MIME, size, dimensions, duration, normalised tags; file facts immutable) and the private `media` bucket. `can_write_media_object` / `can_read_media_object` back the Storage policies. |
| Approvals | `approval_requests`, `approval_rounds`, `approval_round_assets`, `approval_decisions`. Rows are written only by SECURITY DEFINER functions (`submit_approval`, `resubmit_approval`, `decide_approval`, `withdraw_approval`); history is immutable. `can_view_approval` / `can_view_media` decide what a portal client may read. |
| Portal | `portal_client_id`, `portal_summary`, `portal_invoices`, `portal_invoice`, `portal_content`, `portal_request_content`. They work only for the client role, compute overdue status from the organization's date, and return client-safe columns. |

### Planned for Phase 5 (advertising)
`ad_platform_connections` (tokens encrypted and server-only), `ad_accounts`, `ad_campaign_mappings` (one internal campaign to many external ones, mapped manually), and sync logs. Imports will write to the existing `ad_performance_daily`, which is unique per campaign, platform, date and external campaign ID, with `source = 'import' | 'api'`.

## Roles → permissions
Defined in `20261219000001_foundation.sql`. Summary:
- **Owner:** everything.
- **Operations Manager:** all operations including deletes, team management, read-only finance, audit.
- **Account Manager:** clients, projects, tasks, calendar, creative, read-only finance.
- **Creative Director:** projects, tasks, creative, approvals.
- **Designer / Photographer:** read clients and projects, work on tasks and creative.
- **Finance Manager:** finance and invoices (write), integrations, audit.
- **Client:** portal only (`portal.access`). Reads their own projects, deliverables, approvals sent to them, approved content and issued invoices through the portal functions; no internal tables.
