-- Per tax year depreciation convention election. The mid-quarter test counts all
-- of a taxpayer's business property, which HostFi cannot see, so the host turns
-- it on for a year (default is half-year when no row exists). Applies to
-- 5/7/15-year property placed in service that year; see src/lib/depreciation.ts.

create table if not exists public.depreciation_conventions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tax_year int not null check (tax_year between 1900 and 2100),
  convention text not null check (convention in ('half_year', 'mid_quarter')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint depreciation_conventions_user_year_key unique (user_id, tax_year)
);

-- The unique (user_id, tax_year) index also serves lookups by user_id.

drop trigger if exists depreciation_conventions_updated_at on public.depreciation_conventions;
create trigger depreciation_conventions_updated_at
  before update on public.depreciation_conventions
  for each row execute function public.update_updated_at();

alter table public.depreciation_conventions enable row level security;

drop policy if exists "select_depreciation_conventions" on public.depreciation_conventions;
drop policy if exists "insert_depreciation_conventions" on public.depreciation_conventions;
drop policy if exists "update_depreciation_conventions" on public.depreciation_conventions;
drop policy if exists "delete_depreciation_conventions" on public.depreciation_conventions;

create policy "select_depreciation_conventions" on public.depreciation_conventions
  for select using (((select auth.uid()) = user_id));
create policy "insert_depreciation_conventions" on public.depreciation_conventions
  for insert with check (((select auth.uid()) = user_id));
create policy "update_depreciation_conventions" on public.depreciation_conventions
  for update using (((select auth.uid()) = user_id))
  with check (((select auth.uid()) = user_id));
create policy "delete_depreciation_conventions" on public.depreciation_conventions
  for delete using (((select auth.uid()) = user_id));
