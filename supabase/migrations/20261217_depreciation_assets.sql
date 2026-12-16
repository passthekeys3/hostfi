-- Depreciation schedules: one row per depreciable asset (building, improvement,
-- furniture/appliances, land improvement). Yearly amounts are computed in the
-- app (src/lib/depreciation.ts), not stored.

create table if not exists public.depreciation_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  -- Expense this asset was created from. Deleting the expense keeps the asset.
  expense_id uuid null references public.expenses(id) on delete set null,
  name text not null,
  asset_class text not null
    check (asset_class in ('building', 'improvement', 'furniture_appliances', 'land_improvement')),
  cost_basis numeric(12,2) not null check (cost_basis >= 0),
  -- Buildings only: land is not depreciable. Depreciable basis = cost_basis - land_value.
  land_value numeric(12,2) not null default 0,
  placed_in_service date not null,
  recovery_years numeric(4,1) not null check (recovery_years in (5, 7, 15, 27.5, 39)),
  bonus boolean not null default false,
  disposed_on date null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint depreciation_assets_land_value_check
    check (land_value >= 0 and land_value <= cost_basis
           and (asset_class = 'building' or land_value = 0)),
  constraint depreciation_assets_bonus_check
    check (not bonus or recovery_years in (5, 7, 15)),
  constraint depreciation_assets_disposed_check
    check (disposed_on is null or disposed_on >= placed_in_service)
);

create index if not exists depreciation_assets_user_id_idx
  on public.depreciation_assets (user_id);
create index if not exists depreciation_assets_property_id_idx
  on public.depreciation_assets (property_id);
-- One expense links to at most one asset. This partial unique index also
-- serves as the expense_id foreign key index (only non-null values are looked up).
create unique index if not exists depreciation_assets_expense_id_key
  on public.depreciation_assets (expense_id)
  where expense_id is not null;

drop trigger if exists depreciation_assets_updated_at on public.depreciation_assets;
create trigger depreciation_assets_updated_at
  before update on public.depreciation_assets
  for each row execute function public.update_updated_at();

alter table public.depreciation_assets enable row level security;

-- Invoker rights: properties / expenses RLS already limits rows to the signed-in user.
create or replace function public.depreciation_assets_owns_property(property uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.properties
    where id = property and user_id = (select auth.uid())
  );
$$;

create or replace function public.depreciation_assets_owns_expense(expense uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select expense is null or exists (
    select 1 from public.expenses
    where id = expense and user_id = (select auth.uid())
  );
$$;

revoke all on function public.depreciation_assets_owns_property(uuid) from public;
revoke all on function public.depreciation_assets_owns_expense(uuid) from public;
grant execute on function public.depreciation_assets_owns_property(uuid) to authenticated;
grant execute on function public.depreciation_assets_owns_expense(uuid) to authenticated;

drop policy if exists "select_depreciation_assets" on public.depreciation_assets;
drop policy if exists "insert_depreciation_assets" on public.depreciation_assets;
drop policy if exists "update_depreciation_assets" on public.depreciation_assets;
drop policy if exists "delete_depreciation_assets" on public.depreciation_assets;

create policy "select_depreciation_assets" on public.depreciation_assets
  for select using (((select auth.uid()) = user_id));
create policy "insert_depreciation_assets" on public.depreciation_assets
  for insert with check (
    ((select auth.uid()) = user_id)
    and public.depreciation_assets_owns_property(property_id)
    and public.depreciation_assets_owns_expense(expense_id)
  );
create policy "update_depreciation_assets" on public.depreciation_assets
  for update using (((select auth.uid()) = user_id))
  with check (
    ((select auth.uid()) = user_id)
    and public.depreciation_assets_owns_property(property_id)
    and public.depreciation_assets_owns_expense(expense_id)
  );
create policy "delete_depreciation_assets" on public.depreciation_assets
  for delete using (((select auth.uid()) = user_id));
