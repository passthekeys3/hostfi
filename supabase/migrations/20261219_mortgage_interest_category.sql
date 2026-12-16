-- Mortgage interest is a separate expense category from the full mortgage
-- payment. The payment is cash flow only; the interest (Form 1098) is what is
-- deducted on Schedule E line 12.
-- The new check is validated before the old ones are dropped. Existing rows all
-- use categories already in the list, so validation passes; if one does not,
-- the migration stops and the old check stays.

alter table public.expenses drop constraint if exists expenses_category_with_mortgage_interest;
alter table public.expenses
  add constraint expenses_category_with_mortgage_interest
  check (category in (
    'utility', 'cleaning', 'insurance', 'maintenance', 'mortgage', 'mortgage_interest', 'rent',
    'supplies', 'taxes', 'management', 'subscription', 'improvement', 'other'
  )) not valid;

alter table public.expenses validate constraint expenses_category_with_mortgage_interest;

alter table public.expenses drop constraint if exists expenses_category_with_rent;

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'expenses'
      and con.contype = 'c'
      and con.conname <> 'expenses_category_with_mortgage_interest'
      and pg_get_constraintdef(con.oid) ilike '%category%'
      and pg_get_constraintdef(con.oid) ilike '%utility%'
  loop
    execute format('alter table public.expenses drop constraint %I', constraint_name);
  end loop;
end $$;
