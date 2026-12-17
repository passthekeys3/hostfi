-- Property status changes go through the server.
--
-- Inactive properties are not billed as extra properties, so switching a property between
-- active and inactive changes the Stripe extra-property charge. The app does that in
-- PATCH /api/properties (src/lib/property-billing.ts, setPropertyStatusWithBilling), which
-- updates billing with the service role. Signed-in users can still edit their properties'
-- other fields directly under RLS, but this trigger refuses a status change made with the
-- browser's anon or authenticated role, so a property can't be reactivated without being billed.
--
-- The service role, migrations and the SQL editor are not affected.

create or replace function public.guard_property_status_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and current_user in ('anon', 'authenticated') then
    raise exception 'hostfi_property_status: change a property''s status in the app so billing is updated'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_property_status_change() from public, anon, authenticated;

drop trigger if exists properties_guard_status_change on public.properties;
create trigger properties_guard_status_change
  before update of status on public.properties
  for each row execute function public.guard_property_status_change();
