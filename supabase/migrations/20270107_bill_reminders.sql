-- A record of each bill reminder that was sent, so nobody gets the same one twice.
--
-- src/lib/bill-reminders.ts adds the row before it sends (the unique key lets only one run
-- win) and deletes it if the send fails, so the next daily run tries again. The due date is
-- part of the key: moving a bill's due date starts its reminders over.
--
-- Server only, like ai_usage_events: row level security is on with no policies.

create table if not exists public.bill_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  channel text not null check (channel in ('email', 'slack')),
  due_date date not null,
  -- due_7 or due_3 before the due date, overdue_0, overdue_1, ... after it
  stage text not null,
  created_at timestamptz not null default now(),
  unique (expense_id, channel, due_date, stage)
);

create index if not exists idx_bill_reminders_user on public.bill_reminders(user_id);

alter table public.bill_reminders enable row level security;
revoke all on table public.bill_reminders from anon, authenticated;
grant select, insert, delete on table public.bill_reminders to service_role;
