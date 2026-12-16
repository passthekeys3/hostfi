-- Material participation log for the short-term rental tax tracker: one row per
-- block of work on a property. Tests and totals are computed in the app
-- (src/lib/str-loophole.ts), not stored. This log is the host's contemporaneous
-- evidence of hours worked.

create table if not exists public.participation_hours (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  work_date date not null,
  person text not null check (person in ('self', 'spouse', 'other')),
  -- Required for 'other' (cleaner, co-host, manager); must be empty otherwise.
  worker_name text,
  hours numeric(5,2) not null check (hours > 0 and hours <= 24),
  category text not null
    check (category in (
      'guest_communication', 'cleaning_turnover', 'maintenance_repairs', 'listing_pricing',
      'restocking_supplies', 'bookkeeping', 'travel', 'other'
    )),
  description text check (description is null or length(description) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint participation_hours_worker_name_check
    check (
      (person = 'other' and worker_name is not null and length(btrim(worker_name)) > 0)
      or (person <> 'other' and worker_name is null)
    )
);

create index if not exists participation_hours_user_id_idx
  on public.participation_hours (user_id);
create index if not exists participation_hours_property_date_idx
  on public.participation_hours (property_id, work_date);

drop trigger if exists participation_hours_updated_at on public.participation_hours;
create trigger participation_hours_updated_at
  before update on public.participation_hours
  for each row execute function public.update_updated_at();

alter table public.participation_hours enable row level security;

-- Invoker rights: properties RLS already limits rows to the signed-in user.
create or replace function public.participation_hours_owns_property(property uuid)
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

revoke all on function public.participation_hours_owns_property(uuid) from public;
revoke all on function public.participation_hours_owns_property(uuid) from anon;
grant execute on function public.participation_hours_owns_property(uuid) to authenticated;

drop policy if exists "select_participation_hours" on public.participation_hours;
drop policy if exists "insert_participation_hours" on public.participation_hours;
drop policy if exists "update_participation_hours" on public.participation_hours;
drop policy if exists "delete_participation_hours" on public.participation_hours;

create policy "select_participation_hours" on public.participation_hours
  for select to authenticated using (((select auth.uid()) = user_id));
create policy "insert_participation_hours" on public.participation_hours
  for insert to authenticated with check (
    ((select auth.uid()) = user_id)
    and public.participation_hours_owns_property(property_id)
  );
create policy "update_participation_hours" on public.participation_hours
  for update to authenticated using (((select auth.uid()) = user_id))
  with check (
    ((select auth.uid()) = user_id)
    and public.participation_hours_owns_property(property_id)
  );
create policy "delete_participation_hours" on public.participation_hours
  for delete to authenticated using (((select auth.uid()) = user_id));
