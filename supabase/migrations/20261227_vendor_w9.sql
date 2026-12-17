-- Vendor W-9 collection by file upload. A host sends a vendor a private link;
-- the vendor uploads a completed W-9 (PDF or image). HostFi stores the file in a
-- private bucket and marks the vendor "W-9 on file". No SSN or EIN is typed into
-- HostFi or stored in a column: the only tax data is the uploaded file itself.

create table if not exists public.vendor_w9_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Normalized the same way as src/lib/nec-1099.ts (trim, collapse spaces, lowercase).
  vendor_key text not null check (char_length(vendor_key) between 1 and 200),
  vendor_name text not null check (char_length(vendor_name) between 1 and 200),
  vendor_email text check (vendor_email is null or char_length(vendor_email) <= 254),
  -- SHA-256 hex of the random link token. The token itself is never stored.
  token_hash text not null unique,
  status text not null default 'requested'
    check (status in ('requested', 'received', 'cancelled')),
  file_path text,
  file_name text,
  requested_at timestamptz not null default now(),
  received_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_w9_requests_received_check
    check (status <> 'received' or (file_path is not null and received_at is not null))
);

create index if not exists vendor_w9_requests_user_vendor_idx
  on public.vendor_w9_requests (user_id, vendor_key);
-- At most one open request per vendor. Re-requesting cancels the previous one first.
create unique index if not exists vendor_w9_requests_one_open_key
  on public.vendor_w9_requests (user_id, vendor_key)
  where status = 'requested';

drop trigger if exists vendor_w9_requests_updated_at on public.vendor_w9_requests;
create trigger vendor_w9_requests_updated_at
  before update on public.vendor_w9_requests
  for each row execute function public.update_updated_at();

alter table public.vendor_w9_requests enable row level security;

-- Rows are created only by the API with the service role. There is deliberately no
-- owner insert policy: a signed-in user must not be able to write a row with an
-- arbitrary token_hash, status or file_path (a forged file_path could point the
-- download route at another user's file). The public vendor upload also uses the
-- service role, never the anon key.
-- Owners can read their rows, cancel an open request, and delete rows.
drop policy if exists "select_vendor_w9_requests" on public.vendor_w9_requests;
drop policy if exists "update_vendor_w9_requests" on public.vendor_w9_requests;
drop policy if exists "delete_vendor_w9_requests" on public.vendor_w9_requests;

create policy "select_vendor_w9_requests" on public.vendor_w9_requests
  for select using (((select auth.uid()) = user_id));
create policy "update_vendor_w9_requests" on public.vendor_w9_requests
  for update using (((select auth.uid()) = user_id) and status = 'requested')
  with check (((select auth.uid()) = user_id) and status = 'cancelled');
create policy "delete_vendor_w9_requests" on public.vendor_w9_requests
  for delete using (((select auth.uid()) = user_id));

-- Column-level hardening: signed-in users can only change status (to cancelled),
-- and the anon role gets nothing.
revoke all on public.vendor_w9_requests from anon, authenticated;
grant select, delete on public.vendor_w9_requests to authenticated;
grant update (status) on public.vendor_w9_requests to authenticated;

-- Private bucket for the uploaded forms. There are intentionally no policies on
-- storage.objects for anon or authenticated, so only the service role can read or
-- write. Owners download through GET /api/nec/w9-requests/[id]/file, which checks
-- ownership and returns a 60-second signed URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'w9-forms',
  'w9-forms',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
