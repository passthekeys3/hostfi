-- Connections are changed by the server only.
--
-- Run this AFTER the app version that saves Slack settings, Google and Slack disconnects, and new
-- bank connections through the server is live. On an older version those would stop working.
--
-- A signed-in user could edit their own integration_connections row directly. Its metadata holds
-- the Hospitable Connect customer id and similar account ids, which decide whose bookings the
-- service role imports, so an edited row could pull in another host's data. Browsers also had no
-- need to read the stored tokens.
--
-- After this, browsers can only read the columns the Integrations page shows, for their own rows.
-- The service role, migrations and the SQL editor are not affected.

drop policy if exists "Users can manage own integrations" on public.integration_connections;
drop policy if exists "Users can view own integrations" on public.integration_connections;
create policy "Users can view own integrations" on public.integration_connections
  for select using ((select auth.uid()) = user_id);

revoke all on public.integration_connections from anon, authenticated;
grant select (id, user_id, provider, metadata, active, status, connected_at, last_synced_at, created_at, updated_at)
  on public.integration_connections to authenticated;

-- Bank connections and their account links are only used by the server.
revoke all on public.plaid_items from anon, authenticated;
revoke all on public.plaid_account_mappings from anon, authenticated;
