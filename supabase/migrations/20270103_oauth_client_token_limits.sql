-- Limits for tokens issued to third-party apps (the HostFi MCP connector and similar).
--
-- Supabase Auth's OAuth server issues access tokens with role "authenticated" plus a "client_id"
-- claim. OAuth scopes do not limit database access, so without this a connected app could call the
-- database API directly with the host's token: read PMS and bank credentials, or add, change and
-- delete the host's data. The connector is meant to be read-only and to see bookkeeping data only.
--
-- These are RESTRICTIVE policies, so they are ANDed with the existing owner policies:
--   1. A token with a client_id cannot insert, update or delete in any table in public.
--   2. It cannot read the tables that hold credentials, secrets or raw emails.
--   3. It cannot touch files in Storage.
-- A normal browser session has no client_id claim, so it is unaffected. So are the service role,
-- migrations and the SQL editor.
--
-- A table added later gets none of this automatically. Add it to the lists below (and re-run) when
-- you add a table that holds credentials, or any table with user data.

do $$
declare
  t text;
  no_client constant text := '((select auth.jwt() ->> ''client_id'') is null)';
begin
  -- 1. No writes from app tokens, in every table with row-level security.
  for t in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists %I on public.%I', t || '_no_app_token_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_app_token_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_app_token_delete', t);
    execute format(
      'create policy %I on public.%I as restrictive for insert to authenticated with check ' || no_client,
      t || '_no_app_token_insert', t);
    execute format(
      'create policy %I on public.%I as restrictive for update to authenticated using ' || no_client || ' with check ' || no_client,
      t || '_no_app_token_update', t);
    execute format(
      'create policy %I on public.%I as restrictive for delete to authenticated using ' || no_client,
      t || '_no_app_token_delete', t);
  end loop;

  -- 2. No reads of tables that hold credentials, secrets or raw email.
  foreach t in array array[
    'integration_connections', 'plaid_items', 'webhook_subscriptions',
    'vendor_w9_requests', 'inbound_emails'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_no_app_token_select', t);
    execute format(
      'create policy %I on public.%I as restrictive for select to authenticated using ' || no_client,
      t || '_no_app_token_select', t);
  end loop;
end;
$$;

-- 3. No Storage access (receipts, W-9 forms) from app tokens.
drop policy if exists no_app_token_storage on storage.objects;
create policy no_app_token_storage on storage.objects
  as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null)
  with check ((select auth.jwt() ->> 'client_id') is null);
