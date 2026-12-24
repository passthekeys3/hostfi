import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { nextFrom, nextOccurrence } from '../recurring';
import { addRecurringExpenses } from '../recurring-job';

describe('nextOccurrence', () => {
  const run = (date: string, frequency: string, day: number | null, times: number) => {
    const out: (string | null)[] = [];
    let d: string | null = date;
    for (let i = 0; i < times && d; i++) out.push((d = nextOccurrence(d, frequency, day)));
    return out;
  };
  it('steps each frequency, across a year end', () => {
    expect(nextOccurrence('2026-12-28', 'weekly')).toBe('2027-01-04');
    expect(nextOccurrence('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(nextOccurrence('2026-11-15', 'quarterly')).toBe('2027-02-15');
    expect(nextOccurrence('2026-09-15', 'semi-annual')).toBe('2027-03-15');
    expect(nextOccurrence('2026-12-15', 'annual')).toBe('2027-12-15');
  });
  it('keeps the 31st on the last day of short months without drifting', () => {
    expect(run('2026-12-31', 'monthly', 31, 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(run('2024-02-29', 'annual', 29, 4)).toEqual(['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });
  it('has no next date without a fixed schedule', () => {
    expect(nextOccurrence('2026-12-15', 'per-turnover')).toBeNull();
    expect(nextOccurrence('2026-12-15', 'one-time')).toBeNull();
  });
  it('starts from today when the first expense is old', () => {
    expect(nextFrom('2026-03-31', 'monthly', '2026-12-24')).toBe('2026-12-31');
    expect(nextFrom('2026-12-20', 'monthly', '2026-12-24')).toBe('2027-01-20');
    expect(nextFrom('2026-11-24', 'monthly', '2026-12-24')).toBe('2026-12-24');
  });
});

type Row = Record<string, unknown>;

/** In-memory tables with the filters the job uses, and what add_recurring_expense does in the database. */
function fakeDb(rules: Row[], expenses: Row[] = [], rpcError?: string) {
  const tables: Record<string, Row[]> = { recurring_expenses: rules, expenses };
  const rpc = vi.fn(async (_name: string, a: { p_rule: string; p_date: string; p_next: string; p_existing: string | null }) => {
    if (rpcError === a.p_rule) return { data: null, error: { message: 'boom' } };
    const rule = rules.find(r => r.id === a.p_rule && r.is_active && r.next_due_date === a.p_date);
    if (!rule) return { data: null, error: null };
    rule.next_due_date = a.p_next;
    const existing = expenses.find(e => e.id === a.p_existing);
    if (existing) { existing.recurring_expense_id = rule.id; return { data: existing.id, error: null }; }
    const id = `new-${expenses.length}`;
    expenses.push({ id, user_id: rule.user_id, property_id: rule.property_id, vendor: rule.vendor, description: rule.description, amount: rule.amount, date: a.p_date, recurring_expense_id: rule.id });
    return { data: id, error: null };
  });
  const client = {
    rpc,
    from(name: string) {
      const tests: ((r: Row) => boolean)[] = [];
      let patch: Row | null = null;
      const q: Record<string, unknown> = {};
      const add = (t: (r: Row) => boolean) => { tests.push(t); return q; };
      q.select = q.order = q.range = () => q;
      q.update = (values: Row) => { patch = values; return q; };
      q.eq = (c: string, v: unknown) => add(r => r[c] === v);
      q.is = (c: string, v: unknown) => add(r => (r[c] ?? null) === v);
      q.gte = (c: string, v: string) => add(r => String(r[c]) >= v);
      q.lte = (c: string, v: string) => add(r => String(r[c]) <= v);
      q.then = (ok: (v: unknown) => unknown) => {
        const hit = tables[name].filter(r => tests.every(t => t(r)));
        if (patch) hit.forEach(r => Object.assign(r, patch));
        return Promise.resolve({ data: hit.map(r => ({ ...r })), error: null }).then(ok);
      };
      return q;
    },
  };
  return { db: client as unknown as SupabaseClient, rules, expenses };
}

const TODAY = '2026-12-24';
const rule = (extra: Row = {}): Row => ({
  id: 'r1', user_id: 'u1', property_id: 'p1', description: 'Spectrum', vendor: 'Spectrum', amount: '80.00',
  frequency: 'monthly', next_due_date: TODAY, day_of_month: 24, add_as_paid: true, is_active: true,
  properties: { status: 'active' }, ...extra,
});
const bank = (extra: Row = {}): Row => ({
  id: 'bank1', user_id: 'u1', property_id: 'p1', vendor: 'Spectrum', description: null, amount: 80, date: '2026-12-22', recurring_expense_id: null, ...extra,
});

describe('addRecurringExpenses', () => {
  it('adds what is due once, however often it runs', async () => {
    const t = fakeDb([rule()]);
    expect(await addRecurringExpenses(t.db, TODAY)).toEqual({ added: 1, linked: 0, failed: 0 });
    expect(await addRecurringExpenses(t.db, TODAY)).toEqual({ added: 0, linked: 0, failed: 0 });
    expect(t.expenses).toHaveLength(1);
    expect(t.rules[0].next_due_date).toBe('2027-01-24');
  });

  it('catches up after missed runs', async () => {
    const t = fakeDb([rule({ next_due_date: '2026-12-10', frequency: 'weekly' })]);
    await addRecurringExpenses(t.db, TODAY);
    expect(t.expenses.map(e => e.date)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24']);
  });

  it('adds unpaid bills a week early, and paid ones not before the day', async () => {
    const t = fakeDb([
      rule({ id: 'unpaid', next_due_date: '2026-12-31', add_as_paid: false }),
      rule({ id: 'paid', next_due_date: '2026-12-25' }),
      rule({ id: 'later', next_due_date: '2027-01-01', add_as_paid: false }),
    ]);
    await addRecurringExpenses(t.db, TODAY);
    expect(t.expenses.map(e => e.recurring_expense_id)).toEqual(['unpaid']);
  });

  it('leaves paused ones alone', async () => {
    const t = fakeDb([rule({ is_active: false })]);
    await addRecurringExpenses(t.db, TODAY);
    expect(t.expenses).toHaveLength(0);
    expect(t.rules[0].next_due_date).toBe(TODAY);
  });

  it('adds nothing to an inactive property and does not save dates up for later', async () => {
    const t = fakeDb([rule({ next_due_date: '2026-09-24', properties: { status: 'inactive' } })]);
    await addRecurringExpenses(t.db, TODAY);
    expect(t.expenses).toHaveLength(0);
    expect(t.rules[0].next_due_date).toBe(TODAY);
  });

  it('links a payment the bank already brought in instead of adding a second one', async () => {
    const t = fakeDb([rule()], [bank()]);
    expect(await addRecurringExpenses(t.db, TODAY)).toEqual({ added: 0, linked: 1, failed: 0 });
    expect(t.expenses).toHaveLength(1);
    expect(t.expenses[0].recurring_expense_id).toBe('r1');
  });

  it.each([
    ['another vendor on the same day', { vendor: 'Ace Hardware', amount: 35, date: TODAY }],
    ['another property', { property_id: 'p2' }],
    ['last month', { date: '2026-11-24' }],
    ['a payment already linked', { recurring_expense_id: 'r0' }],
  ])('does not take %s for this one', async (_name, extra) => {
    const t = fakeDb([rule()], [bank(extra)]);
    expect((await addRecurringExpenses(t.db, TODAY)).added).toBe(1);
  });

  it('carries on when one fails', async () => {
    const t = fakeDb([rule({ id: 'bad' }), rule({ id: 'good' })], [], 'bad');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await addRecurringExpenses(t.db, TODAY)).toEqual({ added: 1, linked: 0, failed: 1 });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
