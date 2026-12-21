-- The waitlist page is gone, but this rule still let anyone on the internet add rows to the table.
-- Existing rows are kept. With no rule left, only the server can read or write it.
drop policy if exists insert_waitlist on public.waitlist;
