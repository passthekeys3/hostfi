-- Stop users from changing their own plan or billing fields.
--
-- The update_profiles policy only checks that a user edits their own row, and
-- the anon and authenticated roles could update every column. A signed-in user
-- could therefore set plan = 'business' from the browser with the public key.
--
-- Plan, subscription and Stripe fields are written only by server routes that
-- use the service role (Stripe checkout, webhook, cancel, portal, sync), which
-- these grants do not affect. The browser only updates the columns granted below
-- (settings page and onboarding gate). Profiles are created by the
-- handle_new_user trigger (SECURITY DEFINER), so clients need no INSERT.

revoke insert, update on table public.profiles from anon, authenticated;

grant update (full_name, onboarding_completed, email_preferences, updated_at)
  on table public.profiles to authenticated;
