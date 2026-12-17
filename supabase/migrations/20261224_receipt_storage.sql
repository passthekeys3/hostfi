-- Receipt files. A private Storage bucket plus per-user access rules.
--
-- Expenses already have a nullable text column, expenses.receipt_url (never
-- written by the app so far: 0 production rows use it). It is reused to hold
-- the object path inside the bucket, so no new column is added:
--   {user_id}/{expense_id}/{timestamp}-{sanitized filename}
-- The app turns the path into a 60 second signed URL when someone opens it.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts',
  'receipts',
  false,
  10485760, -- 10 MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
on conflict (id) do nothing;

-- Each user can only touch objects whose first path segment is their own id.
drop policy if exists "select_own_receipts" on storage.objects;
drop policy if exists "insert_own_receipts" on storage.objects;
drop policy if exists "update_own_receipts" on storage.objects;
drop policy if exists "delete_own_receipts" on storage.objects;

create policy "select_own_receipts" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "insert_own_receipts" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "update_own_receipts" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "delete_own_receipts" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
