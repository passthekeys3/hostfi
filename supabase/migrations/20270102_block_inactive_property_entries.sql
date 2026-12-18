-- New entries can't be added to an inactive property from a browser session.
--
-- An inactive property is not billed as an extra property, so a signed-in user shouldn't be able
-- to keep adding expenses, revenue, trips, assets, hours, permits or recurring expenses to it.
-- This trigger refuses an insert (or a move of an existing entry to another property) when the
-- target property is inactive, for the browser's anon and authenticated roles only.
--
-- Not affected: edits to an entry that stays on its property, deletes, the service role (the
-- app's own routes check this themselves, and PMS, bank and email imports record money that has
-- already moved), migrations and the SQL editor.
--
-- The function runs as the caller (not security definer), so current_user is the caller's role,
-- and it can only see properties the caller's row-level security lets them see. A property the
-- caller can't see isn't "inactive" as far as this rule is concerned; ownership is checked
-- elsewhere (row-level security and the app).
--
-- The error message starts with "hostfi_property_inactive" so the app can tell it apart
-- (src/lib/property-status.ts).

create or replace function public.guard_inactive_property_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if new.property_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.property_id is not distinct from old.property_id then
    return new;
  end if;
  if exists (
    select 1 from public.properties p
     where p.id = new.property_id and p.status = 'inactive'
  ) then
    raise exception 'hostfi_property_inactive: this property is inactive, so new entries can''t be added to it'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_inactive_property_entry() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'expenses', 'revenue', 'mileage_trips', 'depreciation_assets',
    'participation_hours', 'property_permits', 'recurring_expenses'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard_inactive_property', t);
    execute format(
      'create trigger %I before insert or update of property_id on public.%I '
      'for each row execute function public.guard_inactive_property_entry()',
      t || '_guard_inactive_property', t
    );
  end loop;
end;
$$;
