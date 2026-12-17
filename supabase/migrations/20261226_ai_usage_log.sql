-- AI usage log: one row per Anthropic API call, written by the app with the
-- service role (src/lib/ai-usage.ts). It measures real usage and cost per user
-- and is the counter for the monthly Ask AI, AI categorization and email parse
-- limits (src/lib/ai-limits.ts).
--
-- Service role only: RLS is on with no policies, and anon/authenticated have no
-- grants, so users cannot read or rewrite their own counters.

create table if not exists public.ai_usage_events (
  id bigint generated always as identity primary key,
  -- Kept (set null) when the account is deleted so cost totals stay accurate.
  user_id uuid references auth.users(id) on delete set null,
  -- 'ask', 'categorize', 'receipt_scan', 'email_parse', 'bill_parse'
  feature text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric(10,6) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_events_user_id_created_at_idx
  on public.ai_usage_events (user_id, created_at);
create index if not exists ai_usage_events_feature_created_at_idx
  on public.ai_usage_events (feature, created_at);

alter table public.ai_usage_events enable row level security;
revoke all on table public.ai_usage_events from anon, authenticated;

-- Inbound bill emails over the Free monthly parse limit are stored without AI
-- parsing so the user can parse them later ("Parse now" in the inbox).
-- raw_text keeps the email body for that. It is only ever the user's own email.
alter table public.parsed_emails
  add column if not exists raw_text text;

alter table public.parsed_emails
  drop constraint if exists parsed_emails_status_check;
alter table public.parsed_emails
  add constraint parsed_emails_status_check
  check (status in ('needs_review', 'ready', 'approved', 'dismissed', 'unparsed'));
