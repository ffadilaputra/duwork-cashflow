-- Cashflow Tracker: Supabase setup.
--
-- Paste this whole file into your project's SQL Editor and run it. Running it
-- again is safe: it never drops a table or changes a row.
--
-- Every table is private to the signed-in user. Dates are kept as text because
-- they are calendar dates with no time zone, exactly as the app stores them.

create table if not exists public."transactions" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "type" text not null,
  "amount" bigint not null,
  "category" text not null,
  "date" text not null,
  "note" text not null,
  "createdAt" text not null,
  "accountId" text not null,
  primary key (user_id, "id")
);

create table if not exists public."accounts" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "name" text not null,
  "ownerName" text not null,
  "icon" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create table if not exists public."transfers" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "fromAccountId" text not null,
  "toAccountId" text not null,
  "amount" bigint not null,
  "date" text not null,
  "note" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create table if not exists public."debts" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "name" text not null,
  "totalAmount" bigint not null,
  "instalmentCount" integer not null,
  "firstDueDate" text not null,
  "note" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create table if not exists public."debtInstalments" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "debtId" text not null,
  "number" integer not null,
  "amount" bigint,
  "dueDate" text,
  "paidDate" text,
  "transactionId" text,
  "createdAt" text not null,
  unique (user_id, "debtId", "number"),
  primary key (user_id, "id")
);

create table if not exists public."savings" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "name" text not null,
  "icon" text not null,
  "targetAmount" bigint not null,
  "note" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create table if not exists public."savingContributions" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "savingId" text not null,
  "amount" bigint not null,
  "date" text not null,
  "note" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create table if not exists public."allocations" (
  user_id uuid not null default auth.uid(),
  "id" text not null,
  "name" text not null,
  "icon" text not null,
  "amount" bigint not null,
  "cadence" text not null,
  "intervalDays" integer not null,
  "categories" jsonb not null,
  "startDate" text not null,
  "openingBalance" bigint not null,
  "note" text not null,
  "createdAt" text not null,
  primary key (user_id, "id")
);

create index if not exists transactions_account
  on public."transactions" (user_id, "accountId");

-- Access: signed-in users, own rows only -------------------------------------

alter table public."transactions" enable row level security;
revoke all on public."transactions" from anon;
grant select, insert, update, delete on public."transactions" to authenticated;
drop policy if exists "own rows" on public."transactions";
create policy "own rows" on public."transactions" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."accounts" enable row level security;
revoke all on public."accounts" from anon;
grant select, insert, update, delete on public."accounts" to authenticated;
drop policy if exists "own rows" on public."accounts";
create policy "own rows" on public."accounts" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."transfers" enable row level security;
revoke all on public."transfers" from anon;
grant select, insert, update, delete on public."transfers" to authenticated;
drop policy if exists "own rows" on public."transfers";
create policy "own rows" on public."transfers" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."debts" enable row level security;
revoke all on public."debts" from anon;
grant select, insert, update, delete on public."debts" to authenticated;
drop policy if exists "own rows" on public."debts";
create policy "own rows" on public."debts" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."debtInstalments" enable row level security;
revoke all on public."debtInstalments" from anon;
grant select, insert, update, delete on public."debtInstalments" to authenticated;
drop policy if exists "own rows" on public."debtInstalments";
create policy "own rows" on public."debtInstalments" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."savings" enable row level security;
revoke all on public."savings" from anon;
grant select, insert, update, delete on public."savings" to authenticated;
drop policy if exists "own rows" on public."savings";
create policy "own rows" on public."savings" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."savingContributions" enable row level security;
revoke all on public."savingContributions" from anon;
grant select, insert, update, delete on public."savingContributions" to authenticated;
drop policy if exists "own rows" on public."savingContributions";
create policy "own rows" on public."savingContributions" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public."allocations" enable row level security;
revoke all on public."allocations" from anon;
grant select, insert, update, delete on public."allocations" to authenticated;
drop policy if exists "own rows" on public."allocations";
create policy "own rows" on public."allocations" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Rules ----------------------------------------------------------------------

create or replace function public.cashflow_account_in_use() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public."transactions" t
    where t.user_id = old.user_id and t."accountId" = old."id"
  ) or exists (
    select 1 from public."transfers" t
    where t.user_id = old.user_id and old."id" in (t."fromAccountId", t."toAccountId")
  ) then
    raise exception 'Account still in use';
  end if;
  return old;
end $$;

create or replace function public.cashflow_debt_deleted() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public."debtInstalments" i where i.user_id = old.user_id and i."debtId" = old."id";
  return null;
end $$;

create or replace function public.cashflow_saving_deleted() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public."savingContributions" c where c.user_id = old.user_id and c."savingId" = old."id";
  return null;
end $$;

create or replace trigger accounts_in_use before delete on public."accounts"
  for each row execute function public.cashflow_account_in_use();
create or replace trigger debts_cascade after delete on public."debts"
  for each row execute function public.cashflow_debt_deleted();
create or replace trigger savings_cascade after delete on public."savings"
  for each row execute function public.cashflow_saving_deleted();

-- Load everything in one call. Reading the tables directly would stop at the
-- API's row limit and silently leave out the rest of a long history.

create or replace function public.cashflow_snapshot() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'transactions', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."transactions" r),
    'accounts', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."accounts" r),
    'transfers', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."transfers" r),
    'debts', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."debts" r),
    'debtInstalments', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."debtInstalments" r),
    'savings', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."savings" r),
    'savingContributions', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."savingContributions" r),
    'allocations', (select coalesce(jsonb_agg(to_jsonb(r) - 'user_id'), '[]') from public."allocations" r)
  );
$$;

-- Restore a backup: adds rows that are not there yet, all or nothing. Returns
-- how many were added to each table.

create or replace function public.cashflow_import(data jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  added jsonb := '{}';
  n integer;
begin
  insert into public."transactions" ("id", "type", "amount", "category", "date", "note", "createdAt", "accountId")
  select "id", "type", "amount", "category", "date", "note", "createdAt", "accountId" from jsonb_to_recordset(data -> 'transactions') as x("id" text, "type" text, "amount" bigint, "category" text, "date" text, "note" text, "createdAt" text, "accountId" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('transactions', n);

  insert into public."accounts" ("id", "name", "ownerName", "icon", "createdAt")
  select "id", "name", "ownerName", "icon", "createdAt" from jsonb_to_recordset(data -> 'accounts') as x("id" text, "name" text, "ownerName" text, "icon" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('accounts', n);

  insert into public."transfers" ("id", "fromAccountId", "toAccountId", "amount", "date", "note", "createdAt")
  select "id", "fromAccountId", "toAccountId", "amount", "date", "note", "createdAt" from jsonb_to_recordset(data -> 'transfers') as x("id" text, "fromAccountId" text, "toAccountId" text, "amount" bigint, "date" text, "note" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('transfers', n);

  insert into public."debts" ("id", "name", "totalAmount", "instalmentCount", "firstDueDate", "note", "createdAt")
  select "id", "name", "totalAmount", "instalmentCount", "firstDueDate", "note", "createdAt" from jsonb_to_recordset(data -> 'debts') as x("id" text, "name" text, "totalAmount" bigint, "instalmentCount" integer, "firstDueDate" text, "note" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('debts', n);

  insert into public."debtInstalments" ("id", "debtId", "number", "amount", "dueDate", "paidDate", "transactionId", "createdAt")
  select "id", "debtId", "number", "amount", "dueDate", "paidDate", "transactionId", "createdAt" from jsonb_to_recordset(data -> 'debtInstalments') as x("id" text, "debtId" text, "number" integer, "amount" bigint, "dueDate" text, "paidDate" text, "transactionId" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('debtInstalments', n);

  insert into public."savings" ("id", "name", "icon", "targetAmount", "note", "createdAt")
  select "id", "name", "icon", "targetAmount", "note", "createdAt" from jsonb_to_recordset(data -> 'savings') as x("id" text, "name" text, "icon" text, "targetAmount" bigint, "note" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('savings', n);

  insert into public."savingContributions" ("id", "savingId", "amount", "date", "note", "createdAt")
  select "id", "savingId", "amount", "date", "note", "createdAt" from jsonb_to_recordset(data -> 'savingContributions') as x("id" text, "savingId" text, "amount" bigint, "date" text, "note" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('savingContributions', n);

  insert into public."allocations" ("id", "name", "icon", "amount", "cadence", "intervalDays", "categories", "startDate", "openingBalance", "note", "createdAt")
  select "id", "name", "icon", "amount", "cadence", "intervalDays", "categories", "startDate", "openingBalance", "note", "createdAt" from jsonb_to_recordset(data -> 'allocations') as x("id" text, "name" text, "icon" text, "amount" bigint, "cadence" text, "intervalDays" integer, "categories" jsonb, "startDate" text, "openingBalance" bigint, "note" text, "createdAt" text)
  on conflict do nothing;
  get diagnostics n = row_count;
  added := added || jsonb_build_object('allocations', n);

  return added;
end $$;

revoke execute on function public.cashflow_snapshot() from public, anon;
revoke execute on function public.cashflow_import(jsonb) from public, anon;
grant execute on function public.cashflow_snapshot() to authenticated;
grant execute on function public.cashflow_import(jsonb) to authenticated;

-- Public report links ---------------------------------------------------------
--
-- Holds a copy of a report's totals, never the transactions. Visitors cannot
-- read the table, so links cannot be listed; the function answers only to
-- someone who already has a report's id.

create table if not exists public."sharedReports" (
  user_id uuid not null default auth.uid(),
  "period" text not null,
  "id" uuid not null unique default gen_random_uuid(),
  "data" jsonb not null,
  primary key (user_id, "period")
);

alter table public."sharedReports" enable row level security;
revoke all on public."sharedReports" from anon;
grant select, insert, update, delete on public."sharedReports" to authenticated;
drop policy if exists "own rows" on public."sharedReports";
create policy "own rows" on public."sharedReports" for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.cashflow_shared_report(report_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select r."data" from public."sharedReports" r where r."id" = report_id;
$$;

revoke execute on function public.cashflow_shared_report(uuid) from public;
grant execute on function public.cashflow_shared_report(uuid) to anon, authenticated;

-- Make the API notice the new tables and functions straight away.
notify pgrst, 'reload schema';
