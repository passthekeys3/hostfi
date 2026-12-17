-- Permit and registration tracker: one row per city/county permit, license or
-- registration for a property, with its number, expiry and renewal details.
-- Status (expired / expiring soon / ok) is computed in the app
-- (src/lib/permits.ts), not stored. last_reminder_days records the reminder
-- threshold (60, 30, 7 or 0 days before expiry) last emailed by the daily
-- /api/permits/cron job so each threshold is sent once per expiry date.

create table if not exists public.property_permits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  jurisdiction text not null check (char_length(jurisdiction) between 1 and 120),
  -- 'STR permit', 'business license', 'TOT registration' or 'other' (enforced by the API).
  permit_type text not null check (char_length(permit_type) between 1 and 60),
  permit_number text check (permit_number is null or char_length(permit_number) <= 80),
  issued_on date,
  expires_on date,
  renewal_fee numeric(12,2) check (renewal_fee is null or renewal_fee >= 0),
  renewal_url text check (renewal_url is null or char_length(renewal_url) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  last_reminder_days int check (last_reminder_days is null or last_reminder_days in (60, 30, 7, 0)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint property_permits_dates_check
    check (issued_on is null or expires_on is null or expires_on >= issued_on)
);

create index if not exists property_permits_user_id_expires_on_idx
  on public.property_permits (user_id, expires_on);
create index if not exists property_permits_property_id_idx
  on public.property_permits (property_id);

drop trigger if exists property_permits_updated_at on public.property_permits;
create trigger property_permits_updated_at
  before update on public.property_permits
  for each row execute function public.update_updated_at();

alter table public.property_permits enable row level security;

drop policy if exists "select_property_permits" on public.property_permits;
drop policy if exists "insert_property_permits" on public.property_permits;
drop policy if exists "update_property_permits" on public.property_permits;
drop policy if exists "delete_property_permits" on public.property_permits;

create policy "select_property_permits" on public.property_permits
  for select using (((select auth.uid()) = user_id));
-- The property must also belong to the user, so a permit cannot be attached to someone else's property.
create policy "insert_property_permits" on public.property_permits
  for insert with check (
    ((select auth.uid()) = user_id)
    and exists (
      select 1 from public.properties p
      where p.id = property_id and p.user_id = (select auth.uid())
    )
  );
create policy "update_property_permits" on public.property_permits
  for update using (((select auth.uid()) = user_id))
  with check (
    ((select auth.uid()) = user_id)
    and exists (
      select 1 from public.properties p
      where p.id = property_id and p.user_id = (select auth.uid())
    )
  );
create policy "delete_property_permits" on public.property_permits
  for delete using (((select auth.uid()) = user_id));
