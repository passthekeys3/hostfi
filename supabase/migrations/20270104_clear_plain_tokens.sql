-- Clear old plain-text tokens. Run this AFTER the app version that stops writing them is live
-- (src/lib/crypto.ts, tokenColumns).
--
-- Google, Slack, OwnerRez and Hospitable tokens used to be saved twice: encrypted in `credentials`,
-- and as plain text in access_token / refresh_token. The app reads `credentials`, so the plain
-- copies are only a risk. Rows whose `credentials` are not encrypted are left alone, because the
-- plain copy may be the only one; those hosts get encrypted tokens when they reconnect.
--
-- Safe to run more than once. It can't be undone, but nothing the app reads is removed.

-- Encrypted credentials are a JSON string; plain ones are a JSON object.
update public.integration_connections
   set access_token = 'encrypted', refresh_token = null
 where jsonb_typeof(credentials) = 'string'
   and provider in ('google_sheets', 'google_drive', 'slack', 'ownerrez', 'hospitable')
   and (access_token is distinct from 'encrypted' or refresh_token is not null);

-- Bank tokens: the app reads plaid_items, so drop the second copy when that one exists.
update public.integration_connections c
   set access_token = 'stored_in_plaid_items'
 where c.provider = 'plaid'
   and c.access_token is distinct from 'stored_in_plaid_items'
   and exists (
     select 1 from public.plaid_items i
      where i.user_id = c.user_id
        and i.item_id = c.metadata ->> 'item_id'
   );

-- To check afterwards (counts only, no tokens): connections that still hold a plain copy.
--   select provider, count(*) from public.integration_connections
--    where access_token is not null
--      and access_token not in ('encrypted', 'stored_in_plaid_items')
--      and jsonb_typeof(credentials) is distinct from 'string'
--    group by provider;
