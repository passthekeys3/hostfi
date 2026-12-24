import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAll } from '@/lib/fetch-all';
import { isSamePayment } from '@/lib/integrations/plaid-matching';
import { isInactiveProperty } from '@/lib/property-status';
import { addDays, nextFrom, nextOccurrence, UNPAID_LEAD_DAYS } from '@/lib/recurring';

export interface RecurringSummary {
  /** Expenses added. */
  added: number;
  /** Payments already in HostFi (from the bank, say), linked instead of added again. */
  linked: number;
  /** Recurring expenses that failed; the next run tries them again. */
  failed: number;
}

interface Rule {
  id: string;
  user_id: string;
  property_id: string;
  description: string;
  vendor: string | null;
  amount: number | string;
  frequency: string;
  next_due_date: string;
  day_of_month: number | null;
  add_as_paid: boolean;
  properties: { status: string | null } | { status: string | null }[] | null;
}

/** Safety limit for one recurring expense in one run. The rest follow the next day. */
const MAX_PER_RUN = 12;

/**
 * Adds every recurring expense that has come due by `today` (YYYY-MM-DD). Runs from the daily cron
 * with the service client. If runs were missed, the missed ones are added too. An inactive property
 * gets no new expenses: dates that pass are left out, so reactivating it doesn't add them in bulk.
 */
export async function addRecurringExpenses(supabase: SupabaseClient, today: string): Promise<RecurringSummary> {
  const summary: RecurringSummary = { added: 0, linked: 0, failed: 0 };
  const { rows } = await fetchAll<Rule>((from, to) => supabase
    .from('recurring_expenses')
    .select('id, user_id, property_id, description, vendor, amount, frequency, next_due_date, day_of_month, add_as_paid, properties(status)')
    .eq('is_active', true)
    .lte('next_due_date', addDays(today, UNPAID_LEAD_DAYS))
    .order('id')
    .range(from, to));

  for (const rule of rows) {
    const until = rule.add_as_paid ? today : addDays(today, UNPAID_LEAD_DAYS);
    try {
      if (isInactiveProperty(Array.isArray(rule.properties) ? rule.properties[0] : rule.properties)) {
        await skipPassedDates(supabase, rule, today);
        continue;
      }
      let date = rule.next_due_date;
      for (let i = 0; i < MAX_PER_RUN && date <= until; i++) {
        const next = nextOccurrence(date, rule.frequency, rule.day_of_month);
        if (!next) break;
        const existing = await findExisting(supabase, rule, date);
        const { data, error } = await supabase.rpc('add_recurring_expense', {
          p_rule: rule.id, p_date: date, p_next: next, p_existing: existing,
        });
        if (error) throw new Error(error.message);
        if (!data) break; // Paused or changed since it was read, or another run got here first.
        summary[data === existing ? 'linked' : 'added']++;
        date = next;
      }
    } catch (err) {
      console.error(`[recurring] Could not add recurring expense ${rule.id}:`, err instanceof Error ? err.message : err);
      summary.failed++;
    }
  }
  return summary;
}

async function skipPassedDates(supabase: SupabaseClient, rule: Rule, today: string): Promise<void> {
  if (rule.next_due_date >= today) return;
  const next = nextFrom(rule.next_due_date, rule.frequency, today, rule.day_of_month ?? undefined);
  if (!next) return;
  const { error } = await supabase
    .from('recurring_expenses')
    .update({ next_due_date: next })
    .eq('id', rule.id)
    .eq('next_due_date', rule.next_due_date);
  if (error) throw new Error(error.message);
}

/** An expense on the same property that already covers this payment, e.g. one the bank sync brought in early. */
async function findExisting(supabase: SupabaseClient, rule: Rule, date: string): Promise<string | null> {
  const days = rule.frequency === 'weekly' ? 3 : 10;
  const { data, error } = await supabase
    .from('expenses')
    .select('id, vendor, description, amount, date')
    .eq('user_id', rule.user_id)
    .eq('property_id', rule.property_id)
    .is('recurring_expense_id', null)
    .gte('date', addDays(date, -days))
    .lte('date', addDays(date, days));
  if (error) throw new Error(error.message);
  const payment = { name: rule.vendor || rule.description, amount: Number(rule.amount), date };
  const match = (data ?? []).find(expense =>
    isSamePayment(payment, { name: expense.vendor || expense.description || '', amount: Number(expense.amount), date: expense.date }));
  return match?.id ?? null;
}
