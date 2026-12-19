-- =============================================================================
-- AgencyOS — Migration 0003: Billing core (MUSE agency revenue)
-- Invoices, line items and payments. This is the agency's own billing to its
-- clients and is deliberately separate from campaign advertising revenue/spend
-- (Financial Intelligence, Phase 3). All money is NUMERIC; totals are computed
-- in the database so the client can never submit its own totals.
-- =============================================================================

create type public.invoice_status as enum ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled');
create type public.payment_method as enum ('bank_transfer', 'cash', 'card', 'cheque', 'instapay', 'wallet', 'other');

create table public.invoice_counters (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  last_number     integer not null default 0
);

create table public.invoices (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  client_id         uuid not null references public.clients(id) on delete restrict,
  project_id        uuid references public.projects(id) on delete set null,
  invoice_number    text not null,
  status            public.invoice_status not null default 'draft',
  issue_date        date not null default current_date,
  due_date          date not null,
  currency          char(3) not null references public.currencies(code),
  -- Rate converting 1 unit of `currency` into the organization's base currency,
  -- frozen at issue time so historical reports never change.
  exchange_rate     numeric(18,8) not null default 1 check (exchange_rate > 0),
  discount_amount   numeric(14,2) not null default 0 check (discount_amount >= 0),
  subtotal          numeric(14,2) not null default 0,
  tax_total         numeric(14,2) not null default 0,
  total             numeric(14,2) not null default 0,
  amount_paid       numeric(14,2) not null default 0,
  balance_due       numeric(14,2) generated always as (total - amount_paid) stored,
  total_base        numeric(16,2) generated always as (round(total * exchange_rate, 2)) stored,
  notes             text,
  terms             text,
  sent_at           timestamptz,
  cancelled_at      timestamptz,
  cancel_reason     text,
  created_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id, invoice_number),
  check (due_date >= issue_date)
);
create index invoices_org_status_idx on public.invoices(organization_id, status);
create index invoices_client_idx on public.invoices(client_id);
create index invoices_org_due_idx on public.invoices(organization_id, due_date);

create table public.invoice_items (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  invoice_id       uuid not null references public.invoices(id) on delete cascade,
  description      text not null check (length(trim(description)) between 1 and 500),
  quantity         numeric(12,3) not null default 1 check (quantity > 0),
  unit_price       numeric(14,2) not null check (unit_price >= 0),
  tax_rate         numeric(6,3) not null default 0 check (tax_rate between 0 and 100),
  line_subtotal    numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  line_tax         numeric(14,2) generated always as (round(round(quantity * unit_price, 2) * tax_rate / 100, 2)) stored,
  position         integer not null default 0,
  created_at       timestamptz not null default now()
);
create index invoice_items_invoice_idx on public.invoice_items(invoice_id);

create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  invoice_id       uuid not null references public.invoices(id) on delete restrict,
  client_id        uuid not null references public.clients(id) on delete restrict,
  amount           numeric(14,2) not null check (amount > 0),
  currency         char(3) not null references public.currencies(code),
  exchange_rate    numeric(18,8) not null default 1 check (exchange_rate > 0),
  amount_base      numeric(16,2) generated always as (round(amount * exchange_rate, 2)) stored,
  paid_at          date not null default current_date,
  method           public.payment_method not null default 'bank_transfer',
  reference        text,
  notes            text,
  -- Payments are never edited or deleted; they are voided with a reason.
  voided_at        timestamptz,
  void_reason      text,
  created_by       uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  check ((voided_at is null) = (void_reason is null))
);
create index payments_org_paid_idx on public.payments(organization_id, paid_at);
create index payments_invoice_idx on public.payments(invoice_id);

-- ---------------------------------------------------------------------------
-- Invoice numbering: INV-2026-0001 per organization
-- ---------------------------------------------------------------------------
create or replace function public.invoices_assign_number()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_next integer;
begin
  if new.invoice_number is null or new.invoice_number = '' then
    insert into public.invoice_counters (organization_id, last_number) values (new.organization_id, 1)
    on conflict (organization_id) do update set last_number = invoice_counters.last_number + 1
    returning last_number into v_next;
    new.invoice_number := 'INV-' || to_char(new.issue_date, 'YYYY') || '-' || lpad(v_next::text, 4, '0');
  end if;
  return new;
end $$;
create trigger invoices_assign_number before insert on public.invoices
  for each row execute function public.invoices_assign_number();

-- ---------------------------------------------------------------------------
-- Totals & status maintenance
-- ---------------------------------------------------------------------------
create or replace function public.recalculate_invoice(p_invoice uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_sub numeric(14,2);
  v_tax numeric(14,2);
  v_paid numeric(14,2);
begin
  select coalesce(sum(line_subtotal), 0), coalesce(sum(line_tax), 0)
    into v_sub, v_tax from public.invoice_items where invoice_id = p_invoice;
  select coalesce(sum(amount), 0) into v_paid
    from public.payments where invoice_id = p_invoice and voided_at is null;

  perform set_config('aos.internal_recalc', 'on', true);
  update public.invoices i set
    subtotal    = v_sub,
    tax_total   = v_tax,
    total       = greatest(v_sub + v_tax - i.discount_amount, 0),
    amount_paid = v_paid,
    status = case
      when i.status in ('draft', 'cancelled') then i.status
      when v_paid >= greatest(v_sub + v_tax - i.discount_amount, 0) and v_paid > 0 then 'paid'
      when v_paid > 0 then 'partially_paid'
      when i.due_date < current_date then 'overdue'
      else 'sent'
    end::public.invoice_status
  where i.id = p_invoice;
  perform set_config('aos.internal_recalc', 'off', true);
end $$;

create or replace function public.invoice_items_after_change()
returns trigger language plpgsql as $$
begin
  perform public.recalculate_invoice(coalesce(new.invoice_id, old.invoice_id));
  return null;
end $$;
create trigger invoice_items_recalc after insert or update or delete on public.invoice_items
  for each row execute function public.invoice_items_after_change();

-- Line items may only change while the invoice is a draft.
create or replace function public.invoice_items_guard()
returns trigger language plpgsql as $$
declare
  v_status public.invoice_status;
begin
  select status into v_status from public.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if v_status is distinct from 'draft' then
    raise exception 'Line items can only be edited while the invoice is a draft' using errcode = '55000';
  end if;
  if tg_op <> 'DELETE' then
    if new.organization_id <> (select organization_id from public.invoices where id = new.invoice_id) then
      raise exception 'Invoice does not belong to this organization' using errcode = '23503';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger invoice_items_guard before insert or update or delete on public.invoice_items
  for each row execute function public.invoice_items_guard();

-- Issued invoices are locked: only status transitions, notes and cancellation.
create or replace function public.invoices_guard()
returns trigger language plpgsql as $$
begin
  if current_setting('aos.internal_recalc', true) = 'on' then
    return new;
  end if;
  -- Totals are always derived; never accept them from a client.
  new.subtotal := old.subtotal; new.tax_total := old.tax_total;
  new.total := old.total;       new.amount_paid := old.amount_paid;

  if old.status = 'cancelled' then
    raise exception 'Cancelled invoices cannot be modified' using errcode = '55000';
  end if;
  if old.status <> 'draft' then
    if new.client_id <> old.client_id or new.currency <> old.currency or new.exchange_rate <> old.exchange_rate
       or new.discount_amount <> old.discount_amount or new.issue_date <> old.issue_date
       or new.invoice_number <> old.invoice_number then
      raise exception 'Issued invoices cannot be edited; cancel and re-issue instead' using errcode = '55000';
    end if;
    if new.status = 'draft' then
      raise exception 'An issued invoice cannot return to draft' using errcode = '55000';
    end if;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if old.amount_paid > 0 then
      raise exception 'Void payments before cancelling an invoice' using errcode = '55000';
    end if;
    new.cancelled_at := now();
  end if;
  if new.status = 'sent' and old.status = 'draft' then
    new.sent_at := now();
  end if;
  -- partially_paid / paid are derived from payments only.
  if new.status in ('partially_paid', 'paid') and new.status <> old.status then
    raise exception 'Payment status is derived from recorded payments' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger invoices_guard before update on public.invoices
  for each row execute function public.invoices_guard();

create or replace function public.invoices_after_status()
returns trigger language plpgsql as $$
begin
  if new.status = 'sent' and old.status = 'draft' then
    perform public.recalculate_invoice(new.id);  -- may immediately become overdue
  end if;
  if new.discount_amount <> old.discount_amount then
    perform public.recalculate_invoice(new.id);
  end if;
  return null;
end $$;
create trigger invoices_after_status after update of status, discount_amount on public.invoices
  for each row when (pg_trigger_depth() < 2)
  execute function public.invoices_after_status();

create or replace function public.invoices_no_delete()
returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' then
    raise exception 'Only draft invoices can be deleted; cancel issued invoices instead' using errcode = '55000';
  end if;
  return old;
end $$;
create trigger invoices_no_delete before delete on public.invoices
  for each row execute function public.invoices_no_delete();

-- Payments: validate, then keep the invoice in sync.
create or replace function public.payments_before_insert()
returns trigger language plpgsql as $$
declare
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = new.invoice_id;
  if v_inv.organization_id <> new.organization_id then
    raise exception 'Invoice does not belong to this organization' using errcode = '23503';
  end if;
  if v_inv.status in ('draft', 'cancelled') then
    raise exception 'Payments can only be recorded against issued invoices' using errcode = '55000';
  end if;
  if new.currency <> v_inv.currency then
    raise exception 'Payment currency must match invoice currency (%)', v_inv.currency using errcode = '22023';
  end if;
  if new.amount > v_inv.balance_due then
    raise exception 'Payment exceeds the outstanding balance of %', v_inv.balance_due using errcode = '22023';
  end if;
  new.client_id := v_inv.client_id;
  return new;
end $$;
create trigger payments_before_insert before insert on public.payments
  for each row execute function public.payments_before_insert();

create or replace function public.payments_guard_update()
returns trigger language plpgsql as $$
begin
  if old.voided_at is not null then
    raise exception 'Voided payments are immutable' using errcode = '55000';
  end if;
  if (to_jsonb(new) - 'voided_at' - 'void_reason' - 'amount_base') <> (to_jsonb(old) - 'voided_at' - 'void_reason' - 'amount_base') then
    raise exception 'Payments cannot be edited; void and re-record instead' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger payments_guard_update before update on public.payments
  for each row execute function public.payments_guard_update();

create or replace function public.payments_no_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Payments cannot be deleted; void them instead' using errcode = '55000';
end $$;
create trigger payments_no_delete before delete on public.payments
  for each row execute function public.payments_no_delete();

create or replace function public.payments_after_change()
returns trigger language plpgsql as $$
begin
  perform public.recalculate_invoice(new.invoice_id);
  return null;
end $$;
create trigger payments_after_change after insert or update on public.payments
  for each row execute function public.payments_after_change();

create trigger invoices_same_org_client before insert or update of client_id, organization_id on public.invoices
  for each row execute function public.enforce_same_org('clients', 'client_id');
create trigger invoices_same_org_project before insert or update of project_id, organization_id on public.invoices
  for each row execute function public.enforce_same_org('projects', 'project_id');
create trigger invoices_updated_at before update on public.invoices
  for each row execute function public.set_updated_at();
create trigger invoices_audit after insert or update or delete on public.invoices
  for each row execute function public.audit_row_change('invoice', 'invoice_number');
create trigger payments_audit after insert or update on public.payments
  for each row execute function public.audit_row_change('payment', 'reference');

-- Daily job (pg_cron in production) / called on read to flip overdue invoices.
create or replace function public.refresh_overdue_invoices(org uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.is_org_staff(org) and auth.role() <> 'service_role' then
    return 0;
  end if;
  perform set_config('aos.internal_recalc', 'on', true);
  update public.invoices set status = 'overdue'
  where organization_id = org and status = 'sent' and due_date < current_date;
  get diagnostics v_count = row_count;
  perform set_config('aos.internal_recalc', 'off', true);
  return v_count;
end $$;
grant execute on function public.refresh_overdue_invoices(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.invoice_counters enable row level security;  -- no policies: trigger only
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payments enable row level security;

create policy invoices_select on public.invoices for select to authenticated
  using (public.has_permission(organization_id, 'invoices.read'));
create policy invoices_insert on public.invoices for insert to authenticated
  with check (public.has_permission(organization_id, 'invoices.write'));
create policy invoices_update on public.invoices for update to authenticated
  using (public.has_permission(organization_id, 'invoices.write'))
  with check (public.has_permission(organization_id, 'invoices.write'));
create policy invoices_delete on public.invoices for delete to authenticated
  using (public.has_permission(organization_id, 'invoices.write'));

create policy invoice_items_select on public.invoice_items for select to authenticated
  using (public.has_permission(organization_id, 'invoices.read'));
create policy invoice_items_write on public.invoice_items for all to authenticated
  using (public.has_permission(organization_id, 'invoices.write'))
  with check (public.has_permission(organization_id, 'invoices.write'));

create policy payments_select on public.payments for select to authenticated
  using (public.has_permission(organization_id, 'invoices.read'));
create policy payments_insert on public.payments for insert to authenticated
  with check (public.has_permission(organization_id, 'invoices.write'));
create policy payments_update on public.payments for update to authenticated
  using (public.has_permission(organization_id, 'invoices.write'))
  with check (public.has_permission(organization_id, 'invoices.write'));
