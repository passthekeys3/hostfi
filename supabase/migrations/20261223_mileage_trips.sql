-- Mileage log: one row per business trip to or from a rental property. The
-- deduction (miles x IRS standard mileage rate) is computed in the app
-- (src/lib/mileage.ts), not stored. A trip with no property is kept but is not
-- deducted on any property.

create table if not exists public.mileage_trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Deleting the property keeps the trip, which then shows as unassigned.
  property_id uuid null references public.properties(id) on delete set null,
  trip_date date not null,
  purpose text not null,
  start_location text,
  end_location text,
  -- One-way miles. A round trip counts double (computed in the app).
  miles numeric(8,1) not null check (miles > 0 and miles <= 2000),
  round_trip boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mileage_trips_user_id_trip_date_idx
  on public.mileage_trips (user_id, trip_date);
-- Serves the property_id foreign key (only non-null values are looked up).
create index if not exists mileage_trips_property_id_idx
  on public.mileage_trips (property_id)
  where property_id is not null;

drop trigger if exists mileage_trips_updated_at on public.mileage_trips;
create trigger mileage_trips_updated_at
  before update on public.mileage_trips
  for each row execute function public.update_updated_at();

alter table public.mileage_trips enable row level security;

-- Invoker rights: properties RLS already limits rows to the signed-in user.
-- A null property is allowed (unassigned trip).
create or replace function public.mileage_trips_owns_property(property uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select property is null or exists (
    select 1 from public.properties
    where id = property and user_id = (select auth.uid())
  );
$$;

revoke all on function public.mileage_trips_owns_property(uuid) from public;
grant execute on function public.mileage_trips_owns_property(uuid) to authenticated;

drop policy if exists "select_mileage_trips" on public.mileage_trips;
drop policy if exists "insert_mileage_trips" on public.mileage_trips;
drop policy if exists "update_mileage_trips" on public.mileage_trips;
drop policy if exists "delete_mileage_trips" on public.mileage_trips;

create policy "select_mileage_trips" on public.mileage_trips
  for select using (((select auth.uid()) = user_id));
create policy "insert_mileage_trips" on public.mileage_trips
  for insert with check (
    ((select auth.uid()) = user_id)
    and public.mileage_trips_owns_property(property_id)
  );
create policy "update_mileage_trips" on public.mileage_trips
  for update using (((select auth.uid()) = user_id))
  with check (
    ((select auth.uid()) = user_id)
    and public.mileage_trips_owns_property(property_id)
  );
create policy "delete_mileage_trips" on public.mileage_trips
  for delete using (((select auth.uid()) = user_id));
