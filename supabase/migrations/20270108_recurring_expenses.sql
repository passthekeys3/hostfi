-- Lets HostFi add the next expense for a recurring one.
--
-- day_of_month keeps a bill due on the 31st on the last day of short months without drifting.
-- add_as_paid: true adds it on the day, already paid; false adds it early, unpaid with a due date.

alter table public.recurring_expenses
  add column if not exists day_of_month smallint check (day_of_month between 1 and 31),
  add column if not exists add_as_paid boolean not null default true;

-- Records one occurrence and moves the schedule on, together, so an expense can't be added twice
-- or skipped. Returns the expense id, or null when another run already did this date (or the host
-- paused or changed it). p_existing is an expense that already covers this payment, such as one
-- from the bank: it is linked instead of adding a second one.
create or replace function public.add_recurring_expense(
  p_rule uuid,
  p_date date,
  p_next date,
  p_existing uuid default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  r public.recurring_expenses;
  v_id uuid;
begin
  if p_next <= p_date then
    raise exception 'the next date must be after this one';
  end if;

  update public.recurring_expenses
     set next_due_date = p_next, last_generated_date = p_date
   where id = p_rule and is_active and next_due_date = p_date
  returning * into r;
  if not found then
    return null;
  end if;

  if not exists (select 1 from public.properties p where p.id = r.property_id and p.user_id = r.user_id) then
    raise exception 'the property does not belong to this host';
  end if;

  if p_existing is not null then
    update public.expenses
       set recurring_expense_id = r.id
     where id = p_existing and user_id = r.user_id and recurring_expense_id is null
    returning id into v_id;
    if found then
      return v_id;
    end if;
  end if;

  insert into public.expenses (
    user_id, property_id, category, description, vendor, amount, date, due_date,
    frequency, is_recurring, recurring_expense_id, source, status, notes
  ) values (
    r.user_id, r.property_id, r.category, r.description, r.vendor, r.amount, p_date,
    case when r.add_as_paid then null else p_date end,
    r.frequency, true, r.id, 'recurring_auto',
    case when r.add_as_paid then 'paid' else 'pending' end, r.notes
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.add_recurring_expense(uuid, date, date, uuid) from public, anon, authenticated;
grant execute on function public.add_recurring_expense(uuid, date, date, uuid) to service_role;
