-- =============================================================================
-- Explicit API-role privileges
--
-- Migrations 0001-0010 were written for Supabase's classic setup, where every
-- table, sequence and function created in the public schema is automatically
-- granted to anon, authenticated and service_role, and access is then limited by
-- row-level security and by the targeted REVOKEs in those migrations. Newer
-- Supabase projects no longer grant these automatically, so on such a project
-- signed-in users could read nothing.
--
-- This migration grants exactly the privileges the test suite runs against
-- (generated from a database built with the classic defaults), so both kinds of
-- project end up the same. On a classic project every statement is a no-op.
-- Nothing here widens access beyond that tested state: each table still has
-- row-level security, and the REVOKEs made earlier are reflected below.
-- It also restores the classic defaults for objects created by later migrations.
-- =============================================================================

-- Tables and views
grant all on table public.activities to anon, authenticated, service_role;
grant all on table public.ad_accounts to anon, authenticated, service_role;
grant all on table public.ad_campaign_mappings to anon, authenticated, service_role;
grant all on table public.ad_external_campaigns to anon, authenticated, service_role;
grant all on table public.ad_oauth_states to service_role;
grant all on table public.ad_performance_daily to anon, authenticated, service_role;
grant all on table public.ad_platform_connections to anon, authenticated, service_role;
grant all on table public.ad_platform_tokens to service_role;
grant all on table public.ad_sync_logs to anon, authenticated, service_role;
grant all on table public.ad_sync_runs to anon, authenticated, service_role;
grant delete, references, select, trigger, truncate on table public.ai_conversations to anon, authenticated;
grant all on table public.ai_conversations to service_role;
grant delete, references, select, trigger, truncate on table public.ai_messages to anon, authenticated;
grant all on table public.ai_messages to service_role;
grant all on table public.alert_delivery_settings to anon, authenticated, service_role;
grant all on table public.approval_decisions to anon, authenticated, service_role;
grant all on table public.approval_requests to anon, authenticated, service_role;
grant all on table public.approval_round_assets to anon, authenticated, service_role;
grant all on table public.approval_rounds to anon, authenticated, service_role;
grant all on table public.attachments to anon, authenticated, service_role;
grant all on table public.attribution_settings to anon, authenticated, service_role;
grant all on table public.audit_logs to anon, authenticated, service_role;
grant all on table public.calendar_event_attendees to anon, authenticated, service_role;
grant all on table public.calendar_events to anon, authenticated, service_role;
grant all on table public.campaign_budgets to anon, authenticated, service_role;
grant all on table public.clients to anon, authenticated, service_role;
grant all on table public.comments to anon, authenticated, service_role;
grant all on table public.content_items to anon, authenticated, service_role;
grant all on table public.conversion_events to anon, authenticated, service_role;
grant all on table public.conversion_touchpoints to anon, authenticated, service_role;
grant all on table public.currencies to anon, authenticated, service_role;
grant all on table public.currency_rates to anon, authenticated, service_role;
grant all on table public.financial_adjustments to anon, authenticated, service_role;
grant all on table public.financial_alert_rules to anon, authenticated, service_role;
grant all on table public.financial_alerts to anon, authenticated, service_role;
grant all on table public.financial_audit_logs to anon, authenticated, service_role;
grant all on table public.financial_expenses to anon, authenticated, service_role;
grant all on table public.financial_forecast_lines to anon, authenticated, service_role;
grant all on table public.financial_forecasts to anon, authenticated, service_role;
grant all on table public.financial_profiles to anon, authenticated, service_role;
grant all on table public.financial_revenues to anon, authenticated, service_role;
grant all on table public.import_batches to anon, authenticated, service_role;
grant all on table public.invoice_counters to anon, authenticated, service_role;
grant all on table public.invoice_items to anon, authenticated, service_role;
grant all on table public.invoices to anon, authenticated, service_role;
grant all on table public.media_assets to anon, authenticated, service_role;
grant all on table public.notification_preferences to anon, authenticated, service_role;
grant all on table public.notifications to anon, authenticated, service_role;
grant all on table public.org_secrets to service_role;
grant all on table public.organization_members to anon, authenticated, service_role;
grant all on table public.organizations to anon, authenticated, service_role;
grant all on table public.payments to anon, authenticated, service_role;
grant all on table public.permissions to anon, authenticated, service_role;
grant all on table public.platform_settings to anon, authenticated, service_role;
grant all on table public.production_assignments to anon, authenticated, service_role;
grant all on table public.production_jobs to anon, authenticated, service_role;
grant all on table public.profiles to anon, authenticated, service_role;
grant all on table public.project_deliverables to anon, authenticated, service_role;
grant all on table public.project_members to anon, authenticated, service_role;
grant all on table public.project_milestones to anon, authenticated, service_role;
grant all on table public.projects to anon, authenticated, service_role;
grant all on table public.role_permissions to anon, authenticated, service_role;
grant all on table public.tasks to anon, authenticated, service_role;

-- Sequences
grant all on sequence public.activities_id_seq to anon, authenticated, service_role;
grant all on sequence public.ad_sync_logs_id_seq to anon, authenticated, service_role;
grant all on sequence public.ai_messages_id_seq to anon, authenticated, service_role;
grant all on sequence public.audit_logs_id_seq to anon, authenticated, service_role;
grant all on sequence public.financial_audit_logs_id_seq to anon, authenticated, service_role;

-- Column privileges
grant update (title) on public.ai_conversations to authenticated;

-- Functions (execute)
grant execute on function public.acknowledge_financial_alert(uuid) to authenticated, service_role;
grant execute on function public.activities_fill_task_context() to anon, authenticated, service_role;
grant execute on function public.activities_set_permission() to anon, authenticated, service_role;
grant execute on function public.ad_accounts_before() to anon, authenticated, service_role;
grant execute on function public.ad_campaign_mappings_after_delete() to anon, authenticated, service_role;
grant execute on function public.ad_campaign_mappings_before() to anon, authenticated, service_role;
grant execute on function public.ad_performance_before() to anon, authenticated, service_role;
grant execute on function public.ad_performance_effective(uuid) to authenticated, service_role;
grant execute on function public.ai_messages_before() to service_role;
grant execute on function public.ai_messages_immutable() to anon, authenticated, service_role;
grant execute on function public.ai_usage_summary(uuid,timestamp with time zone,timestamp with time zone) to authenticated, service_role;
grant execute on function public.alert_rule_defaults() to anon, authenticated, service_role;
grant execute on function public.approval_attach_assets(approval_requests,uuid,uuid[]) to service_role;
grant execute on function public.approval_decisions_notify() to anon, authenticated, service_role;
grant execute on function public.approval_history_immutable() to anon, authenticated, service_role;
grant execute on function public.approval_requests_notify() to anon, authenticated, service_role;
grant execute on function public.approval_sync_links(approval_requests) to service_role;
grant execute on function public.attachment_permission(uuid,uuid,uuid,text) to anon, authenticated, service_role;
grant execute on function public.attachments_check_path() to anon, authenticated, service_role;
grant execute on function public.attachments_no_update() to anon, authenticated, service_role;
grant execute on function public.attribution_by_campaign(uuid,date,date,uuid,attribution_model,integer,integer,numeric,numeric) to authenticated, service_role;
grant execute on function public.attribution_settings_before() to anon, authenticated, service_role;
grant execute on function public.audit_row_change() to service_role;
grant execute on function public.campaign_budgets_before() to anon, authenticated, service_role;
grant execute on function public.can_read_media_object(text) to authenticated, service_role;
grant execute on function public.can_read_thread(uuid,uuid,uuid) to authenticated, service_role;
grant execute on function public.can_view_approval(uuid) to authenticated, service_role;
grant execute on function public.can_view_media(uuid) to authenticated, service_role;
grant execute on function public.can_write_brand_asset(text) to authenticated, service_role;
grant execute on function public.can_write_media_object(text) to authenticated, service_role;
grant execute on function public.client_financial_summary(uuid) to authenticated, service_role;
grant execute on function public.comments_guard_update() to anon, authenticated, service_role;
grant execute on function public.commit_import(uuid,import_kind,text,jsonb,text) to authenticated, service_role;
grant execute on function public.content_items_before_write() to anon, authenticated, service_role;
grant execute on function public.conversion_events_before() to anon, authenticated, service_role;
grant execute on function public.conversion_touchpoints_before() to anon, authenticated, service_role;
grant execute on function public.create_organization(text,text,character,text) to authenticated, service_role;
grant execute on function public.currency_rates_guard() to anon, authenticated, service_role;
grant execute on function public.current_member_role(uuid) to anon, authenticated, service_role;
grant execute on function public.dashboard_summary(uuid,date,date) to authenticated, service_role;
grant execute on function public.decide_approval(uuid,approval_decision_kind,text,boolean) to authenticated, service_role;
grant execute on function public.deliverables_before_write() to anon, authenticated, service_role;
grant execute on function public.enforce_same_org() to anon, authenticated, service_role;
grant execute on function public.evaluate_financial_alerts(uuid) to authenticated, service_role;
grant execute on function public.fin_check_campaign(uuid,uuid,uuid) to anon, authenticated, service_role;
grant execute on function public.fin_entries_before_insert() to anon, authenticated, service_role;
grant execute on function public.fin_entries_before_update() to anon, authenticated, service_role;
grant execute on function public.fin_entries_no_delete() to anon, authenticated, service_role;
grant execute on function public.fin_expense_rows(uuid,date,date,uuid,uuid,ad_platform,character) to authenticated, service_role;
grant execute on function public.fin_require_rate(uuid,character,date,numeric) to anon, authenticated, service_role;
grant execute on function public.fin_revenue_rows(uuid,date,date,uuid,uuid,ad_platform,character) to authenticated, service_role;
grant execute on function public.finance_agency_summary(uuid,date,date,uuid,character) to authenticated, service_role;
grant execute on function public.finance_campaign_rollup(uuid,date,date,uuid,uuid,ad_platform,character) to authenticated, service_role;
grant execute on function public.finance_expense_breakdown(uuid,date,date,uuid,uuid,ad_platform,character) to authenticated, service_role;
grant execute on function public.finance_monthly_trend(uuid,date,date,uuid,uuid,ad_platform,character) to authenticated, service_role;
grant execute on function public.financial_adjustments_apply() to anon, authenticated, service_role;
grant execute on function public.financial_adjustments_immutable() to anon, authenticated, service_role;
grant execute on function public.financial_alert_rules_before() to anon, authenticated, service_role;
grant execute on function public.financial_audit() to anon, authenticated, service_role;
grant execute on function public.financial_audit_immutable() to anon, authenticated, service_role;
grant execute on function public.financial_forecast_lines_guard() to anon, authenticated, service_role;
grant execute on function public.financial_forecasts_before() to anon, authenticated, service_role;
grant execute on function public.financial_revenues_link_conversions() to anon, authenticated, service_role;
grant execute on function public.guard_member_delete() to anon, authenticated, service_role;
grant execute on function public.guard_member_role_change() to anon, authenticated, service_role;
grant execute on function public.guard_member_self_update() to anon, authenticated, service_role;
grant execute on function public.guard_profile_avatar() to anon, authenticated, service_role;
grant execute on function public.handle_new_user() to service_role;
grant execute on function public.handle_user_email_change() to service_role;
grant execute on function public.has_permission(uuid,text) to anon, authenticated, service_role;
grant execute on function public.invoice_items_after_change() to anon, authenticated, service_role;
grant execute on function public.invoice_items_guard() to anon, authenticated, service_role;
grant execute on function public.invoices_after_status() to anon, authenticated, service_role;
grant execute on function public.invoices_assign_number() to anon, authenticated, service_role;
grant execute on function public.invoices_before_insert() to anon, authenticated, service_role;
grant execute on function public.invoices_guard() to anon, authenticated, service_role;
grant execute on function public.invoices_no_delete() to anon, authenticated, service_role;
grant execute on function public.invoices_status_transition() to anon, authenticated, service_role;
grant execute on function public.is_org_member(uuid) to anon, authenticated, service_role;
grant execute on function public.is_org_staff(uuid) to anon, authenticated, service_role;
grant execute on function public.is_staff_member(uuid,uuid) to authenticated, service_role;
grant execute on function public.mark_notifications_read(uuid,uuid[]) to authenticated, service_role;
grant execute on function public.media_assets_before_write() to anon, authenticated, service_role;
grant execute on function public.media_kind_for(text) to anon, authenticated, service_role;
grant execute on function public.members_sync_availability() to anon, authenticated, service_role;
grant execute on function public.members_with_permission(uuid,text) to service_role;
grant execute on function public.my_permissions(uuid) to anon, authenticated, service_role;
grant execute on function public.normalize_tags(text[]) to anon, authenticated, service_role;
grant execute on function public.notify(uuid,uuid,notification_kind,text,text,text,text) to service_role;
grant execute on function public.onboarding_status() to authenticated, service_role;
grant execute on function public.org_today(uuid) to authenticated, service_role;
grant execute on function public.organizations_lock_base_currency() to anon, authenticated, service_role;
grant execute on function public.organizations_seed_alert_rules() to anon, authenticated, service_role;
grant execute on function public.payments_after_change() to anon, authenticated, service_role;
grant execute on function public.payments_before_insert() to anon, authenticated, service_role;
grant execute on function public.payments_guard_update() to anon, authenticated, service_role;
grant execute on function public.payments_insert_defaults() to anon, authenticated, service_role;
grant execute on function public.payments_no_delete() to anon, authenticated, service_role;
grant execute on function public.payments_notify() to anon, authenticated, service_role;
grant execute on function public.platform_reported_by_campaign(uuid,date,date,uuid,uuid) to authenticated, service_role;
grant execute on function public.portal_client_id(uuid) to authenticated, service_role;
grant execute on function public.portal_content(uuid,date,date) to authenticated, service_role;
grant execute on function public.portal_invoice(uuid,uuid) to authenticated, service_role;
grant execute on function public.portal_invoices(uuid) to authenticated, service_role;
grant execute on function public.portal_request_content(uuid) to authenticated, service_role;
grant execute on function public.portal_summary(uuid) to authenticated, service_role;
grant execute on function public.prevent_org_change() to anon, authenticated, service_role;
grant execute on function public.production_assignments_before_write() to anon, authenticated, service_role;
grant execute on function public.production_jobs_before_write() to anon, authenticated, service_role;
grant execute on function public.profiles_protect_email() to anon, authenticated, service_role;
grant execute on function public.project_financial_summary(uuid) to authenticated, service_role;
grant execute on function public.projects_track_completion() to anon, authenticated, service_role;
grant execute on function public.protect_last_owner() to anon, authenticated, service_role;
grant execute on function public.recalculate_invoice(uuid) to service_role;
grant execute on function public.refresh_overdue_invoices(uuid) to authenticated, service_role;
grant execute on function public.resolve_exchange_rate(uuid,character,date) to authenticated, service_role;
grant execute on function public.resubmit_approval(uuid,text,uuid[]) to authenticated, service_role;
grant execute on function public.run_scheduled_notifications(uuid) to service_role;
grant execute on function public.save_forecast(uuid,jsonb,jsonb) to authenticated, service_role;
grant execute on function public.seed_alert_rules(uuid) to service_role;
grant execute on function public.set_member_avatar(uuid,uuid,text) to authenticated, service_role;
grant execute on function public.set_updated_at() to anon, authenticated, service_role;
grant execute on function public.shares_org_with(uuid) to anon, authenticated, service_role;
grant execute on function public.studio_check_links(uuid,uuid,uuid) to authenticated, service_role;
grant execute on function public.submit_approval(uuid,text,text,approval_audience,date,uuid,uuid,text,uuid[]) to authenticated, service_role;
grant execute on function public.tasks_before_write() to anon, authenticated, service_role;
grant execute on function public.tasks_notify_assignee() to anon, authenticated, service_role;
grant execute on function public.try_uuid(text) to anon, authenticated, service_role;
grant execute on function public.withdraw_approval(uuid) to authenticated, service_role;

-- Later migrations: the classic Supabase defaults, applied to objects created by
-- the role that runs migrations.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
