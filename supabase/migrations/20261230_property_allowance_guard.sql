-- Enforce the plan's property allowance in the database.
--
-- The app checks the allowance before inserting (src/lib/property-billing.ts and the PMS
-- syncs), but that is count-then-insert: two requests at the same moment could both pass.
-- This trigger takes a per-user advisory lock for the rest of the transaction, counts the
-- user's properties and refuses the insert when the allowance is used up. Concurrent inserts
-- for the same user wait for each other, so the count is always current.
--
-- The numbers must match src/lib/feature-gates.ts (PROPERTY_LIMITS) and
-- src/lib/extra-properties.ts (MAX_PROPERTIES_CEILING, propertyAllowance);
-- src/lib/__tests__/property-allowance-guard.test.ts checks that they do.
--   free 3, pro 10, business 25 included properties;
--   a paid plan with a live Stripe subscription (active, trialing, past_due) may go up to 250,
--   billed per extra property; without one it is capped at the included count.
--
-- The error message starts with "hostfi_property_limit" so the app can tell it apart.

create or replace function public.enforce_property_allowance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_subscription_id text;
  v_status text;
  v_max integer;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('hostfi_properties:' || new.user_id::text, 0));

  select plan, stripe_subscription_id, subscription_status
    into v_plan, v_subscription_id, v_status
    from public.profiles
   where id = new.user_id;

  v_max := case coalesce(v_plan, 'free')
             when 'pro' then 10
             when 'business' then 25
             else 3
           end;
  if coalesce(v_plan, 'free') in ('pro', 'business')
     and v_subscription_id is not null
     and v_status in ('active', 'trialing', 'past_due') then
    v_max := greatest(v_max, 250);
  end if;

  select count(*) into v_count from public.properties where user_id = new.user_id;
  if v_count >= v_max then
    raise exception 'hostfi_property_limit: this plan allows % properties', v_max
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_property_allowance() from public, anon, authenticated;

drop trigger if exists properties_enforce_allowance on public.properties;
create trigger properties_enforce_allowance
  before insert on public.properties
  for each row execute function public.enforce_property_allowance();
