import { describe, it, expect, vi } from 'vitest';
import { daysBetweenDates } from '@/lib/utils';
import { generateAlertsFromExpenses } from '@/hooks/useDashboardData';
import { removeUserStorageFolder } from '@/lib/storage-cleanup';
import type { Expense, Property, RecurringExpense } from '@/lib/data/data-provider';

describe('daysBetweenDates', () => {
  it('counts calendar days in either direction', () => {
    expect(daysBetweenDates('2026-12-18', '2026-12-19')).toBe(1);
    expect(daysBetweenDates('2026-12-19', '2026-12-18')).toBe(-1);
    expect(daysBetweenDates('2026-12-18', '2026-12-18')).toBe(0);
    expect(daysBetweenDates('2026-02-28', '2026-03-01')).toBe(1);
    expect(daysBetweenDates('2026-03-07', '2026-03-09')).toBe(2); // across US DST start
  });
  it('accepts timestamps by their date part and rejects bad input', () => {
    expect(daysBetweenDates('2026-12-18T23:00:00Z', '2026-12-20')).toBe(2);
    expect(daysBetweenDates(null, '2026-12-20')).toBeNull();
    expect(daysBetweenDates('nope', '2026-12-20')).toBeNull();
  });
});

describe('generateAlertsFromExpenses day counts', () => {
  const property = { id: 'p1', name: 'Cabin' } as Property;
  const bill = (due: string) =>
    ({ id: 'e1', property_id: 'p1', vendor: 'Power Co', category: 'utilities', amount: 50, date: '2026-12-01', due_date: due, status: 'pending' }) as unknown as Expense;
  // 9pm local time: the hour when UTC-based math used to slip a day in US time zones
  const evening = new Date(2026, 11, 18, 21, 0, 0);

  it('says a bill due tomorrow is due in 1 day, not today', () => {
    const [alert] = generateAlertsFromExpenses([bill('2026-12-19')], [property], [], evening);
    expect(alert.title).toContain('due in 1 day');
  });
  it('says a bill due today is due today', () => {
    const [alert] = generateAlertsFromExpenses([bill('2026-12-18')], [property], [], evening);
    expect(alert.title).toContain('due today');
  });
  it('counts overdue days by calendar date', () => {
    const [alert] = generateAlertsFromExpenses([bill('2026-12-15')], [property], [], evening);
    expect(alert.type).toBe('overdue');
    expect(alert.description + alert.title).toMatch(/\b3 days\b/);
  });
  it('flags a missing recurring bill only after the 3-day grace period', () => {
    const recurring = (next: string, is_active = true) =>
      ({ id: 'r1', property_id: 'p1', category: 'utilities', vendor: 'Water', frequency: 'monthly', is_active, next_due_date: next }) as unknown as RecurringExpense;
    expect(generateAlertsFromExpenses([], [property], [recurring('2026-12-15')], evening)).toHaveLength(0);
    const [alert] = generateAlertsFromExpenses([], [property], [recurring('2026-12-14')], evening);
    expect(alert.type).toBe('missing_bill');
    expect(alert.description).toContain('4 days overdue');
    expect(generateAlertsFromExpenses([], [property], [recurring('2026-12-14', false)], evening)).toHaveLength(0);
  });
});

describe('removeUserStorageFolder', () => {
  function fakeStorage(tree: Record<string, Array<{ name: string; id: string | null }>>) {
    const removed: string[][] = [];
    const client = {
      storage: {
        from: () => ({
          list: vi.fn(async (prefix: string) => ({ data: tree[prefix] ?? [], error: null })),
          remove: vi.fn(async (paths: string[]) => { removed.push(paths); return { data: [], error: null }; }),
        }),
      },
    };
    return { client, removed };
  }

  it('walks the user folder and removes every file', async () => {
    const { client, removed } = fakeStorage({
      u1: [{ name: 'exp1', id: null }, { name: 'loose.pdf', id: 'f0' }],
      'u1/exp1': [{ name: 'a.jpg', id: 'f1' }, { name: 'b.jpg', id: 'f2' }],
    });
    const count = await removeUserStorageFolder(client as never, 'receipts', 'u1');
    expect(count).toBe(3);
    expect(removed.flat().sort()).toEqual(['u1/exp1/a.jpg', 'u1/exp1/b.jpg', 'u1/loose.pdf']);
  });
  it('does nothing for an empty folder', async () => {
    const { client, removed } = fakeStorage({});
    expect(await removeUserStorageFolder(client as never, 'receipts', 'u1')).toBe(0);
    expect(removed).toHaveLength(0);
  });
  it('refuses a user id that could reach another folder', async () => {
    const { client } = fakeStorage({});
    await expect(removeUserStorageFolder(client as never, 'receipts', '../x')).rejects.toThrow();
    await expect(removeUserStorageFolder(client as never, 'receipts', '')).rejects.toThrow();
  });
});

import { normalizeReceivedAt } from '@/lib/inbound-date';

describe('normalizeReceivedAt', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  it('strips a trailing zone comment Postgres would reject', () => {
    expect(normalizeReceivedAt('Thu, 18 Dec 2026 10:00:00 -0800 (PST)', now)).toBe('2026-12-18T18:00:00.000Z');
  });
  it('keeps a plain RFC 2822 date', () => {
    expect(normalizeReceivedAt('Thu, 18 Dec 2026 10:00:00 +0000', now)).toBe('2026-12-18T10:00:00.000Z');
  });
  it('falls back to now for a missing or unreadable header', () => {
    expect(normalizeReceivedAt(undefined, now)).toBe(now.toISOString());
    expect(normalizeReceivedAt('not a date', now)).toBe(now.toISOString());
  });
});

import { matchPropertyByLabel } from '@/lib/property-match';
import { parseCsvDate, parseRevenueCSV } from '@/lib/revenue-csv-parser';
import type { Property as AppProperty } from '@/lib/types';

describe('matchPropertyByLabel', () => {
  const props = [
    { id: 'lake', name: 'Lake House', city: 'Austin' },
    { id: 'lake2', name: 'Lake House 2', city: 'Austin' },
    { id: 'cabin', name: 'Joshua Tree Cabin', city: 'Joshua Tree' },
    { id: 'loft', name: 'Downtown Loft', city: 'Denver' },
  ];
  it('matches exact names and prefers the longest contained name', () => {
    expect(matchPropertyByLabel('Lake House', props)).toBe('lake');
    expect(matchPropertyByLabel('Lake House 2 - Airbnb', props)).toBe('lake2');
    expect(matchPropertyByLabel('  downtown   loft ', props)).toBe('loft');
  });
  it('matches a shortened name or a unique city', () => {
    expect(matchPropertyByLabel('Cabin', props)).toBe('cabin');
    expect(matchPropertyByLabel('Denver', props)).toBe('loft');
  });
  it('returns null when the label is empty or ambiguous', () => {
    expect(matchPropertyByLabel('', props)).toBeNull();
    expect(matchPropertyByLabel(null, props)).toBeNull();
    expect(matchPropertyByLabel('Austin', props)).toBeNull(); // two properties there
    expect(matchPropertyByLabel('Beach Condo', props)).toBeNull();
  });
});

describe('revenue CSV parsing', () => {
  const props = [
    { id: 'a', name: 'Venice Beach Unit', city: 'Los Angeles' },
    { id: 'b', name: 'Joshua Tree Cabin', city: 'Joshua Tree' },
  ] as unknown as AppProperty[];

  it('reads US dates with 2- or 4-digit years and rejects unreadable ones', () => {
    expect(parseCsvDate('01/10/2026')).toBe('2026-01-10');
    expect(parseCsvDate('1/5/26')).toBe('2026-01-05');
    expect(parseCsvDate('2026-01-10T00:00:00')).toBe('2026-01-10');
    expect(parseCsvDate('')).toBe('');
    expect(parseCsvDate('Jan 10')).toBe('');
  });
  it('leaves rows without a listing unmatched instead of using the first property', () => {
    const csv = 'Start Date,End Date,Amount\n01/10/2026,01/14/2026,$500.00';
    const result = parseRevenueCSV(csv, props);
    expect(result.entries[0].property_id).toBe('');
    expect(result.unmatchedCount).toBe(1);
  });
  it('does not invent a check-in date for a row that has none', () => {
    const csv = 'Listing,Amount\nVenice Beach Unit,$500.00';
    const [entry] = parseRevenueCSV(csv, props).entries;
    expect(entry.property_id).toBe('a');
    expect(entry.check_in).toBe('');
    expect(entry.nights).toBe(1);
  });
});

import { buildScheduleESummaries } from '@/lib/schedule-e';

describe('Schedule E with rents but no expenses', () => {
  it('keeps the property in the summaries so line 3 reaches the exports', () => {
    const result = buildScheduleESummaries({
      properties: [
        { id: 'p1', name: 'Cabin', property_type: 'str' },
        { id: 'p2', name: 'Idle Condo', property_type: 'str' },
      ] as never,
      expenses: [],
      assets: [],
      year: 2026,
      revenue: [{ property_id: 'p1', amount: 10000, payout_amount: 9000, check_in: '2026-05-01' }] as never,
    });
    expect(result.propertySummaries.map(s => s.property.id)).toEqual(['p1']);
    expect(result.propertySummaries[0].lineItems.find(l => l.line === 3)?.amount).toBe(9000);
    expect(result.emptyProperties.map(s => s.property.id)).toEqual(['p2']);
  });
});

import { relativeTimeLabel } from '@/lib/relative-time';

describe('relativeTimeLabel', () => {
  const now = new Date(2026, 11, 18, 21, 0, 0); // 9pm local
  it('labels date-only values by calendar day, including future due dates', () => {
    expect(relativeTimeLabel('2026-12-18', now)).toBe('Today');
    expect(relativeTimeLabel('2026-12-19', now)).toBe('Tomorrow');
    expect(relativeTimeLabel('2026-12-23', now)).toBe('In 5d');
    expect(relativeTimeLabel('2026-12-17', now)).toBe('Yesterday');
    expect(relativeTimeLabel('2026-12-10', now)).toBe('8d ago');
  });
  it('labels timestamps in hours or days ago', () => {
    expect(relativeTimeLabel(new Date(now.getTime() - 30 * 60_000).toISOString(), now)).toBe('Just now');
    expect(relativeTimeLabel(new Date(now.getTime() - 5 * 3_600_000).toISOString(), now)).toBe('5h ago');
    expect(relativeTimeLabel(new Date(now.getTime() - 50 * 3_600_000).toISOString(), now)).toBe('2d ago');
    expect(relativeTimeLabel('', now)).toBe('');
  });
});

import { toParsedBill } from '@/lib/email-parser';
import { jsonNumber } from '@/lib/claude-json';

describe('toParsedBill checks the model JSON', () => {
  it('drops unreadable dates, unknown categories and odd types', () => {
    const bill = toParsedBill({
      vendor_name: 42, amount: '$1,234.50', due_date: 'N/A', category_suggestion: 'utilities',
      account_number: '  ACCT-9  ', confidence: 7,
    }, true);
    expect(bill).toMatchObject({
      vendor_name: 'Unknown', amount: 1234.5, due_date: null, category_suggestion: 'other',
      account_number: 'ACCT-9', confidence: 1,
    });
  });
  it('keeps good values and rejects impossible dates', () => {
    expect(toParsedBill({ vendor_name: 'City Water', amount: 88.2, due_date: '2026-12-30', category_suggestion: 'utility' }, true))
      .toMatchObject({ vendor_name: 'City Water', amount: 88.2, due_date: '2026-12-30', category_suggestion: 'utility', confidence: 0.5 });
    expect(toParsedBill({ due_date: '2026-02-30' }, true).due_date).toBeNull();
  });
  it('reads numbers strictly', () => {
    expect(jsonNumber('')).toBeNull();
    expect(jsonNumber('abc')).toBeNull();
    expect(jsonNumber(Infinity)).toBeNull();
    expect(jsonNumber('42')).toBe(42);
  });
});

describe('displayBillStatus', () => {
  it('shows a pending bill past its due date as overdue', async () => {
    const { displayBillStatus } = await import('../utils');
    expect(displayBillStatus({ status: 'pending', due_date: '2026-12-01' }, '2026-12-19')).toBe('overdue');
    expect(displayBillStatus({ status: 'pending', due_date: '2026-12-19' }, '2026-12-19')).toBe('pending');
    expect(displayBillStatus({ status: 'pending', due_date: null }, '2026-12-19')).toBe('pending');
    expect(displayBillStatus({ status: 'paid', due_date: '2026-12-01' }, '2026-12-19')).toBe('paid');
    // Before today is known on the client, keep the stored status.
    expect(displayBillStatus({ status: 'pending', due_date: '2026-12-01' }, '')).toBe('pending');
  });
});
