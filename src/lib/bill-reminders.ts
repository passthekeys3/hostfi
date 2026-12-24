import type { SupabaseClient } from '@supabase/supabase-js';
import { sendAlertEmail, type SendAlertResult } from '@/lib/alerts/send';
import { sendSlackAlert } from '@/lib/integrations/slack-alerts';
import { CASH_EXCLUDED_IN_FILTER } from '@/lib/expense-categories';
import { daysBetweenDates } from '@/lib/utils';

/** Bills more than this many days late are left alone, so an old forgotten entry doesn't send forever. */
export const OVERDUE_REMINDER_DAYS = 30;
const LONGEST_NOTICE_DAYS = 7;

export type BillAlert = 'bill_due' | 'bill_overdue';
type Channel = 'email' | 'slack';

/** One bill as it appears in a reminder. `days` is days until due, or days late for an overdue bill. */
export interface ReminderBill {
  vendor: string;
  amount: number;
  property: string;
  dueDate: string;
  days: number;
}

/**
 * Which reminder a bill should have had by today, or null for none. The name is stored once sent,
 * so a missed run, or a bill added late, still gets its reminder on the next run.
 */
export function reminderStage(alert: BillAlert, dueDate: string, today: string, frequency?: string): string | null {
  const daysLeft = daysBetweenDates(today, dueDate);
  if (daysLeft === null) return null;

  if (alert === 'bill_due') {
    if (daysLeft < 0) return null;
    const notices = frequency === '7_days_before' ? [7] : frequency === '3_and_7_days_before' ? [3, 7] : [3];
    const notice = notices.find(days => daysLeft <= days);
    return notice === undefined ? null : `due_${notice}`;
  }

  const daysLate = -daysLeft;
  if (daysLate < 1 || daysLate > OVERDUE_REMINDER_DAYS) return null;
  if (frequency === 'daily') return `overdue_${daysLate - 1}`;
  if (frequency === 'every_3_days') return `overdue_${Math.floor((daysLate - 1) / 3)}`;
  return 'overdue_0';
}

export interface BillReminderSummary {
  /** Messages delivered (one can list several bills). */
  sent: number;
  /** Messages not sent because the host's settings changed or are incomplete. */
  skipped: number;
  /** Failures; the next run tries these again. */
  failed: number;
}

interface Host {
  email: Partial<Record<BillAlert, string | undefined>>;
  slack: Partial<Record<BillAlert, string | undefined>>;
}

interface BillRow {
  id: string;
  vendor: string | null;
  description: string | null;
  amount: number | string;
  due_date: string;
  properties: { name: string } | { name: string }[] | null;
}

const ALERTS: readonly BillAlert[] = ['bill_due', 'bill_overdue'];

/** Everyone who turned on a bill reminder, with the frequency they chose for each channel. */
async function loadHosts(supabase: SupabaseClient): Promise<Map<string, Host>> {
  const hosts = new Map<string, Host>();
  const hostFor = (userId: string) => {
    const host = hosts.get(userId) ?? { email: {}, slack: {} };
    hosts.set(userId, host);
    return host;
  };

  const prefs = await supabase.from('alert_preferences').select('user_id, recipients, alert_types').eq('active', true);
  if (prefs.error) throw new Error(`Could not load alert settings: ${prefs.error.message}`);
  for (const row of prefs.data ?? []) {
    if (!row.recipients?.length) continue;
    for (const alert of ALERTS) {
      const setting = row.alert_types?.[alert];
      if (setting?.enabled === true) hostFor(row.user_id).email[alert] = setting.frequency ?? 'default';
    }
  }

  const slack = await supabase.from('integration_connections').select('user_id, metadata').eq('provider', 'slack').eq('active', true);
  if (slack.error) throw new Error(`Could not load Slack settings: ${slack.error.message}`);
  for (const row of slack.data ?? []) {
    if (!row.metadata?.alert_channel_id) continue;
    for (const alert of ALERTS) {
      // Slack has no frequency choice: 3 days before, and once when the due date has passed.
      if (row.metadata.notifications?.[alert] === true) hostFor(row.user_id).slack[alert] = 'default';
    }
  }
  return hosts;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Sends the bill due and overdue reminders for `today` (YYYY-MM-DD) by email and Slack.
 * Runs from the daily cron with the service client. Each host gets at most one message per
 * alert and channel, listing every bill it covers.
 */
export async function sendBillReminders(supabase: SupabaseClient, today: string): Promise<BillReminderSummary> {
  const summary: BillReminderSummary = { sent: 0, skipped: 0, failed: 0 };

  for (const [userId, host] of await loadHosts(supabase)) {
    const { data, error } = await supabase
      .from('expenses')
      .select('id, vendor, description, amount, due_date, properties(name)')
      .eq('user_id', userId)
      .in('status', ['pending', 'overdue'])
      .not('category', 'in', CASH_EXCLUDED_IN_FILTER)
      .gte('due_date', shiftDate(today, -OVERDUE_REMINDER_DAYS))
      .lte('due_date', shiftDate(today, LONGEST_NOTICE_DAYS))
      .order('due_date');
    if (error) {
      console.error('[bill-reminders] Could not load bills:', error.message);
      summary.failed++;
      continue;
    }

    for (const channel of ['email', 'slack'] as const) {
      for (const alert of ALERTS) {
        const frequency = host[channel][alert];
        if (!frequency) continue;
        const outcome = await sendOne(supabase, { userId, channel, alert, frequency, today, bills: (data ?? []) as unknown as BillRow[] });
        if (outcome) summary[outcome]++;
      }
    }
  }
  return summary;
}

async function sendOne(
  supabase: SupabaseClient,
  job: { userId: string; channel: Channel; alert: BillAlert; frequency: string; today: string; bills: BillRow[] }
): Promise<keyof BillReminderSummary | null> {
  const { userId, channel, alert, today } = job;
  const claims = job.bills.flatMap(bill => {
    const stage = reminderStage(alert, bill.due_date, today, job.frequency);
    return stage ? [{ user_id: userId, expense_id: bill.id, channel, due_date: bill.due_date, stage }] : [];
  });
  if (claims.length === 0) return null;

  // Only rows that did not exist come back, so a reminder that already went out is left out here.
  const claimed = await supabase
    .from('bill_reminders')
    .upsert(claims, { onConflict: 'expense_id,channel,due_date,stage', ignoreDuplicates: true })
    .select('id, expense_id');
  if (claimed.error) {
    console.error('[bill-reminders] Could not record reminders, so none were sent:', claimed.error.message);
    return 'failed';
  }
  if (!claimed.data?.length) return null;

  const wanted = new Set(claimed.data.map(row => row.expense_id));
  const bills: ReminderBill[] = job.bills.filter(bill => wanted.has(bill.id)).map(bill => ({
    vendor: bill.vendor || bill.description || 'Bill',
    amount: Number(bill.amount),
    property: (Array.isArray(bill.properties) ? bill.properties[0] : bill.properties)?.name ?? 'your property',
    dueDate: bill.due_date,
    days: Math.abs(daysBetweenDates(today, bill.due_date) ?? 0),
  }));

  let result: SendAlertResult;
  try {
    result = await (channel === 'email' ? sendAlertEmail : sendSlackAlert)(userId, alert, { bills });
  } catch (err) {
    result = { sent: false, error: err instanceof Error ? err.message : 'Send failed' };
  }
  if (result.sent && result.successful !== 0) return 'sent';

  if (result.error) console.error(`[bill-reminders] ${channel} send failed:`, result.error);
  const release = await supabase.from('bill_reminders').delete().in('id', claimed.data.map(row => row.id));
  if (release.error) console.error('[bill-reminders] Could not release reminders for a retry:', release.error.message);
  return result.reason ? 'skipped' : 'failed';
}
