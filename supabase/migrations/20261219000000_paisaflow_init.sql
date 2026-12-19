-- PaisaFlow (Single-User Personal Money Tracker) Supabase Schema
-- Follows Supabase Postgres & RLS best practices:
-- - Strict user_id isolation via (select auth.uid()) = user_id
-- - Explicit TO authenticated policies (no deprecated auth.role())
-- - Exact integer paise storage (bigint) for zero floating-point drift
-- - 30-day Trash Bin retention & idempotency key uniqueness

create extension if not exists pgcrypto;

-- 1. User profiles (extends auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  email text,
  contact_phone text not null default '',
  password_mode text not null default 'alphanumeric'
    check (password_mode in ('alphanumeric', 'numeric')),
  password_digit_length smallint
    check (password_digit_length is null or password_digit_length = 6),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- 2. Personal transactions (Income, Expenditure, To Collect, To Pay)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  type text not null check (type in ('income', 'expenditure', 'collect', 'pay')),
  name text not null,
  phone text not null default '',
  phone_key text not null default '',
  amount_paise bigint not null check (amount_paise > 0),
  remaining_paise bigint not null check (remaining_paise >= 0),
  payment_mode text not null check (payment_mode in ('UPI', 'Cash', 'Cheque')),
  category text not null default '',
  date date not null,
  time text not null default '',
  due_date date,
  status text not null check (status in ('pending', 'settled', 'completed')),
  remind_me boolean not null default false,
  note text not null default '',
  settlements jsonb not null default '[]'::jsonb,
  deleted_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.transactions enable row level security;

create policy "transactions_select_own"
  on public.transactions for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "transactions_insert_own"
  on public.transactions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "transactions_update_own"
  on public.transactions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "transactions_delete_own"
  on public.transactions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Indexes for 40-item pagination, filtering, idempotency, and 30-day Trash Bin
create unique index if not exists transactions_user_idempotency_uidx
  on public.transactions (user_id, idempotency_key);

create index if not exists transactions_active_date_idx
  on public.transactions (user_id, date desc, created_at desc, id desc)
  where deleted_at is null;

create index if not exists transactions_active_type_status_idx
  on public.transactions (user_id, type, status, date desc)
  where deleted_at is null;

create index if not exists transactions_active_phone_idx
  on public.transactions (user_id, phone_key)
  where deleted_at is null and phone_key <> '';

create index if not exists transactions_trash_idx
  on public.transactions (user_id, deleted_at desc, id desc)
  where deleted_at is not null;

-- 4. Updated-at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists transactions_set_updated_at on public.transactions;
create trigger transactions_set_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

-- 5. Auto-create profile row when a Supabase Auth user signs up
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, name, email, contact_phone, password_mode, password_digit_length)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(coalesce(new.email, ''), '@', 1)),
    new.email,
    coalesce(new.raw_user_meta_data ->> 'contact_phone', ''),
    case
      when new.raw_user_meta_data ->> 'password_mode' = 'numeric' then 'numeric'
      else 'alphanumeric'
    end,
    case
      when new.raw_user_meta_data ->> 'password_mode' = 'numeric' then 6
      else null
    end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- 6. Explicit Data API grants (RLS still enforces row-level ownership)
grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;

-- 7. Enable Supabase Realtime for sub-second cross-device sync
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'transactions'
  ) then
    alter publication supabase_realtime add table public.transactions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;
