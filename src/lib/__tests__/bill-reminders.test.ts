import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SendAlertResult } from '../alerts/send';

type Send = (userId: string, alert: string, data: { bills: { vendor: string; days: number }[] }) => Promise<SendAlertResult>;
const email = vi.fn<Send>();
const slack = vi.fn<Send>();
vi.mock('@/lib/alerts/send', () => ({ sendAlertEmail: (...a: Parameters<Send>) => email(...a) }));
vi.mock('@/lib/integrations/slack-alerts', () => ({ sendSlackAlert: (...a: Parameters<Send>) => slack(...a) }));

import { reminderStage, sendBillReminders } from '../bill-reminders';
import { billDueEmail, billOverdueEmail } from '../email-templates/alerts';
import { buildBillReminderMessage } from '../integrations/slack';

const TODAY = '2026-12-28';
const inDays = (n: number) => new Date(Date.UTC(2026, 11, 28 + n)).toISOString().slice(0, 10);
type Row = Record<string, unknown>;

/** In-memory tables that apply the filters the job uses, and the unique key on bill_reminders. */
function fakeDb(tables: { alert_preferences?: Row[]; integration_connections?: Row[]; expenses?: Row[] }, claimError = false) {
  const reminders: Row[] = [];
  const client = {
    from(name: string) {
      const tests: ((r: Row) => boolean)[] = [];
      let write: (() => unknown) | null = null;
      const q: Record<string, unknown> = {};
      const add = (t: (r: Row) => boolean) => { tests.push(t); return q; };
      q.select = () => q;
      q.order = () => q;
      q.eq = (c: string, v: unknown) => add(r => r[c] === v);
      q.in = (c: string, v: unknown[]) => add(r => v.includes(r[c]));
      q.not = (c: string, _op: string, list: string) => add(r => !list.slice(1, -1).split(',').includes(String(r[c])));
      q.gte = (c: string, v: string) => add(r => String(r[c]) >= v && r[c] !== null);
      q.lte = (c: string, v: string) => add(r => String(r[c]) <= v && r[c] !== null);
      q.upsert = (rows: Row[]) => {
        write = () => {
          if (claimError) return { data: null, error: { message: 'relation does not exist' } };
          const key = (r: Row) => [r.expense_id, r.channel, r.due_date, r.stage].join();
          const fresh = rows.filter(r => !reminders.some(x => key(x) === key(r))).map(r => ({ id: key(r), ...r }));
          reminders.push(...fresh);
          return { data: fresh, error: null };
        };
        return q;
      };
      q.delete = () => {
        write = () => {
          for (const r of reminders.filter(x => tests.every(t => t(x)))) reminders.splice(reminders.indexOf(r), 1);
          return { error: null };
        };
        return q;
      };
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(write ? write() : { data: ((tables as Record<string, Row[]>)[name] ?? []).filter(r => tests.every(t => t(r))), error: null }).then(ok, bad);
      return q;
    },
  };
  return { db: client as unknown as SupabaseClient, reminders };
}

const prefs = (alert_types: Row, extra: Row = {}) => ({ user_id: 'u1', active: true, recipients: ['host@example.com'], alert_types, ...extra });
const both = { bill_due: { enabled: true, frequency: '3_days_before' }, bill_overdue: { enabled: true, frequency: 'immediately' } };
const slackRow = (notifications: Row, extra: Row = {}) => ({ user_id: 'u1', provider: 'slack', active: true, metadata: { alert_channel_id: 'C1', notifications, ...extra } });
const bill = (id: string, days: number | null, extra: Row = {}) => ({
  id, user_id: 'u1', vendor: id, description: null, amount: '120.50', status: 'pending', category: 'utility',
  due_date: days === null ? null : inDays(days), properties: { name: 'Lake House' }, ...extra,
});

beforeEach(() => {
  email.mockReset().mockResolvedValue({ sent: true, recipients: 1, successful: 1 });
  slack.mockReset().mockResolvedValue({ sent: true });
});

describe('reminderStage', () => {
  const due = (days: number, f?: string) => reminderStage('bill_due', inDays(days), TODAY, f);
  const late = (days: number, f?: string) => reminderStage('bill_overdue', inDays(-days), TODAY, f);

  it('follows the notice the host chose', () => {
    expect([4, 3, 0, -1].map(d => due(d))).toEqual([null, 'due_3', 'due_3', null]);
    expect([8, 7, 2].map(d => due(d, '7_days_before'))).toEqual([null, 'due_7', 'due_7']);
    expect([7, 4, 3, 1].map(d => due(d, '3_and_7_days_before'))).toEqual(['due_7', 'due_7', 'due_3', 'due_3']);
  });

  it('repeats overdue reminders only as often as chosen, and stops after 30 days', () => {
    expect([0, 1, 2, 30, 31].map(d => late(d))).toEqual([null, 'overdue_0', 'overdue_0', 'overdue_0', null]);
    expect([1, 2, 3].map(d => late(d, 'daily'))).toEqual(['overdue_0', 'overdue_1', 'overdue_2']);
    expect([1, 3, 4, 7].map(d => late(d, 'every_3_days'))).toEqual(['overdue_0', 'overdue_0', 'overdue_1', 'overdue_2']);
  });
});

describe('sendBillReminders', () => {
  it('sends one email per alert listing every bill, and never repeats it', async () => {
    const { db } = fakeDb({ alert_preferences: [prefs(both)], expenses: [bill('Water', 3), bill('Gas', 1), bill('Power', -2)] });
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 2, skipped: 0, failed: 0 });
    expect(email.mock.calls.map(c => [c[1], c[2].bills.map(b => [b.vendor, b.days])])).toEqual([
      ['bill_due', [['Water', 3], ['Gas', 1]]],
      ['bill_overdue', [['Power', 2]]],
    ]);
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(email).toHaveBeenCalledTimes(2);
  });

  it('leaves out paid bills, bills with no due date, tax-only entries and other hosts', async () => {
    const { db } = fakeDb({
      alert_preferences: [prefs(both)],
      expenses: [bill('a', 2, { status: 'paid' }), bill('b', null), bill('c', 2, { category: 'mortgage_interest' }), bill('d', 2, { user_id: 'u2' })],
    });
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(email).not.toHaveBeenCalled();
  });

  it('sends nothing to hosts who turned reminders off or have no recipients', async () => {
    const off = { bill_due: { enabled: false }, bill_overdue: { enabled: false } };
    for (const row of [prefs(off), prefs(both, { active: false }), prefs(both, { recipients: [] })]) {
      await sendBillReminders(fakeDb({ alert_preferences: [row], expenses: [bill('a', 2)] }).db, TODAY);
    }
    const noChannel = slackRow({ bill_due: true }, { alert_channel_id: undefined });
    await sendBillReminders(fakeDb({ integration_connections: [noChannel, slackRow({ bill_due: false })], expenses: [bill('a', 2)] }).db, TODAY);
    expect(email).not.toHaveBeenCalled();
    expect(slack).not.toHaveBeenCalled();
  });

  it('tries again on the next run when a send fails', async () => {
    const { db, reminders } = fakeDb({ alert_preferences: [prefs(both)], expenses: [bill('a', 3)] });
    email.mockResolvedValueOnce({ sent: true, recipients: 1, successful: 0 });
    expect((await sendBillReminders(db, TODAY)).failed).toBe(1);
    expect(reminders).toEqual([]);
    email.mockRejectedValueOnce(new Error('network'));
    expect((await sendBillReminders(db, inDays(1))).failed).toBe(1);
    expect((await sendBillReminders(db, inDays(1))).sent).toBe(1);
  });

  it('sends nothing when the reminder cannot be recorded, so it cannot repeat every day', async () => {
    const { db } = fakeDb({ alert_preferences: [prefs(both)], expenses: [bill('a', 3)] }, true);
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(email).not.toHaveBeenCalled();
  });

  it('starts over when the due date moves', async () => {
    const expense = bill('a', 3);
    const { db } = fakeDb({ alert_preferences: [prefs(both)], expenses: [expense] });
    await sendBillReminders(db, TODAY);
    expense.due_date = inDays(2);
    expect((await sendBillReminders(db, TODAY)).sent).toBe(1);
  });

  it('sends to Slack on its own setting, separately from email', async () => {
    const { db } = fakeDb({
      alert_preferences: [prefs({ bill_due: { enabled: true } })],
      integration_connections: [slackRow({ bill_due: true, bill_overdue: true })],
      expenses: [bill('Water', 3), bill('Power', -1)],
    });
    slack.mockResolvedValueOnce({ sent: false, error: 'Slack send failed' });
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 2, skipped: 0, failed: 1 });
    expect(slack.mock.calls.map(c => c[1])).toEqual(['bill_due', 'bill_overdue']);
    expect(await sendBillReminders(db, TODAY)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(email).toHaveBeenCalledTimes(1);
  });
});

describe('reminder messages', () => {
  const one = { vendor: 'City <b>Water</b>', amount: 1234.5, property: 'Lake House', dueDate: '2026-12-31', days: 3 };

  it('words one bill and several bills correctly', () => {
    expect(billDueEmail({ bills: [{ ...one, vendor: 'City Water' }] }).subject).toBe('City Water bill for $1,234.50 is due in 3 days');
    expect(billDueEmail({ bills: [{ ...one, vendor: 'City Water', days: 0 }] }).subject).toBe('City Water bill for $1,234.50 is due today');
    expect(billOverdueEmail({ bills: [{ ...one, vendor: 'City Water', days: 1 }] }).subject).toBe('Overdue: City Water bill for $1,234.50');
    expect(billOverdueEmail({ bills: [one, one] }).subject).toBe('2 bills are overdue: $2,469.00 in total');
  });

  it('does not let text from a bill become HTML or a Slack mention', () => {
    expect(billDueEmail({ bills: [one] }).html).toContain('City &lt;b&gt;Water&lt;/b&gt;');
    const message = JSON.stringify(buildBillReminderMessage([{ ...one, vendor: '<!channel>' }], false));
    expect(message).toContain('&lt;!channel&gt;');
    expect(message).not.toContain('<!channel>');
  });

  it('keeps a long Slack list under the 3,000-character limit', () => {
    const { blocks } = buildBillReminderMessage(Array(40).fill({ ...one, vendor: 'v'.repeat(200), property: 'p'.repeat(200) }), true);
    const text = (blocks[1] as { text: { text: string } }).text.text;
    expect(text).toContain('and 25 more');
    expect(text.length).toBeLessThan(3000);
  });
});
