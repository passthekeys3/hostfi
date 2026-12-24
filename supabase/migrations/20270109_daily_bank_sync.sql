-- Lets the bank sync run by itself every day.
--
-- sync_started_at: set while a sync is running, so the daily job and a host's click can't import the
-- same transactions twice. A sync that crashed stops counting after 10 minutes.
-- left_out: recent deposits and transfers a sync didn't import, so the host can still see them when
-- nobody was watching the sync. Only the server reads or writes this table.

alter table public.plaid_items
  add column if not exists sync_started_at timestamptz,
  add column if not exists left_out jsonb not null default '[]'::jsonb;
