import { describe, it, expect } from 'vitest';
import {
  buildMonthlyPnL,
  canUseReports,
  isEmptyPnL,
  isMonthlyPnLEnabled,
  monthRange,
  monthlyPnLCsv,
  parseReportMonth,
  previousMonth,
} from '../report-email';
import { monthlyPnLEmail } from '../email-templates';
import { buildPropertyPnL } from '../property-pnl';

const props = [
  { id: 'p1', name: 'Beach House' },
  { id: 'p2', name: 'Cabin' },
];

describe('parseReportMonth', () => {
  const now = new Date('2026-12-17T00:00:00Z');
  it('accepts YYYY-MM', () => {
    expect(parseReportMonth('2026-11', now)).toEqual({ year: 2026, month: 11 });
  });
  it('rejects malformed or out of range input', () => {
    for (const bad of ['2026-13', '2026-00', '26-11', '2026-1', '2026-11-01', '', null, undefined, 202611, '1999-01', '2099-01']) {
      expect(parseReportMonth(bad, now)).toBeNull();
    }
  });
});

describe('previousMonth / monthRange', () => {
  it('returns last month in UTC, across the year boundary', () => {
    expect(previousMonth(new Date('2027-01-01T13:00:00Z'))).toEqual({ year: 2026, month: 12 });
    expect(previousMonth(new Date('2026-12-01T13:00:00Z'))).toEqual({ year: 2026, month: 11 });
  });
  it('handles month lengths', () => {
    expect(monthRange(2028, 2)).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthRange(2026, 11)).toEqual({ start: '2026-11-01', end: '2026-11-30' });
  });
});

describe('buildMonthlyPnL', () => {
  const rows = {
    properties: props,
    revenue: [
      { property_id: 'p1', amount: 1000, payout_amount: 900, check_in: '2026-11-05', date: '2026-11-05' },
      { property_id: 'p1', amount: 500, check_in: null, date: '2026-11-20' },
      { property_id: 'p1', amount: 700, check_in: '2026-10-30', date: '2026-11-02' }, // checks in last month
      { property_id: 'p2', amount: 200, check_in: '2026-12-01', date: '2026-12-01' },
    ],
    expenses: [
      { property_id: 'p1', amount: 100, category: 'cleaning', date: '2026-11-06' },
      { property_id: 'p1', amount: 50, category: 'supplies', date: '2026-11-07' },
      { property_id: 'p1', amount: 3000, category: 'mortgage_interest', date: '2026-11-01' }, // tax-only
      { property_id: 'p2', amount: 80, category: 'utility', date: '2026-11-15' },
      { property_id: 'p2', amount: 999, category: 'utility', date: '2026-10-15' },
    ],
  };

  it('matches buildPropertyPnL, the same computation the Revenue page uses', () => {
    const pnl = buildMonthlyPnL(rows, 2026, 11);
    const direct = buildPropertyPnL(
      props,
      rows.revenue.map(r => ({ ...r, check_in: r.check_in ?? undefined })),
      rows.expenses,
      2026,
      11,
    );
    for (const row of pnl.properties) {
      expect(row).toEqual(direct.find(d => d.property.id === row.property.id));
    }
  });

  it('totals gross, fees, net, expenses and profit; excludes mortgage interest', () => {
    const pnl = buildMonthlyPnL(rows, 2026, 11);
    expect(pnl.label).toBe('November 2026');
    expect(pnl.totals).toEqual({ bookings: 2, gross: 1500, fees: 100, net: 1400, expenses: 230, profit: 1170 });
    expect(pnl.properties.map(p => p.property.name)).toEqual(['Beach House', 'Cabin']);
    expect(pnl.categories.map(c => [c.category, c.amount])).toEqual([['cleaning', 100], ['utility', 80], ['supplies', 50]]);
  });

  it('omits properties with no activity and reports empty months', () => {
    const pnl = buildMonthlyPnL(rows, 2026, 9);
    expect(pnl.properties).toEqual([]);
    expect(isEmptyPnL(pnl)).toBe(true);
  });

  it('coerces numeric strings from the database', () => {
    const pnl = buildMonthlyPnL(
      { properties: props, revenue: [{ property_id: 'p1', amount: '250.50' as unknown as number, date: '2026-11-03' }], expenses: [] },
      2026,
      11,
    );
    expect(pnl.totals.gross).toBe(250.5);
  });
});

describe('monthlyPnLCsv', () => {
  it('neutralizes formula characters in property names and includes totals', () => {
    const pnl = buildMonthlyPnL(
      {
        properties: [{ id: 'p1', name: '=HYPERLINK("http://evil")' }],
        revenue: [{ property_id: 'p1', amount: 100, date: '2026-11-03' }],
        expenses: [{ property_id: 'p1', amount: 40, category: 'cleaning', date: '2026-11-04' }],
      },
      2026,
      11,
    );
    const csv = monthlyPnLCsv(pnl);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain('"Total"');
    expect(csv).toContain('"60.00"');
    expect(csv).toContain('"Cleaning","40.00"');
  });
});

describe('opt-in and plan helpers', () => {
  it('monthly P&L is off unless explicitly true', () => {
    expect(isMonthlyPnLEnabled(null)).toBe(false);
    expect(isMonthlyPnLEnabled(undefined)).toBe(false);
    expect(isMonthlyPnLEnabled({})).toBe(false);
    expect(isMonthlyPnLEnabled({ email_monthly_pnl: false })).toBe(false);
    expect(isMonthlyPnLEnabled({ email_monthly_pnl: 'true' })).toBe(false);
    expect(isMonthlyPnLEnabled({ email_monthly_report: true })).toBe(false);
    expect(isMonthlyPnLEnabled({ email_monthly_pnl: true })).toBe(true);
  });
  it('uses the same plan as the Reports page (pro and up)', () => {
    expect(canUseReports('free')).toBe(false);
    expect(canUseReports(null)).toBe(false);
    expect(canUseReports('pro')).toBe(true);
    expect(canUseReports('business')).toBe(true);
  });
});

describe('monthlyPnLEmail escaping', () => {
  it('escapes property names, category labels and the user name', () => {
    const evil = '<script>alert(1)</script>"><img src=x onerror=alert(2)>';
    const pnl = buildMonthlyPnL(
      {
        properties: [{ id: 'p1', name: evil }],
        revenue: [{ property_id: 'p1', amount: 100, date: '2026-11-03' }],
        expenses: [{ property_id: 'p1', amount: 40, category: 'cleaning', date: '2026-11-04' }],
      },
      2026,
      11,
    );
    pnl.categories[0].label = evil;
    const email = monthlyPnLEmail('<b>Eve</b>', pnl, { csvAttached: true });
    expect(email.htmlBody).not.toContain('<script>');
    expect(email.htmlBody).not.toContain('<img src=x');
    expect(email.htmlBody).not.toContain('<b>Eve</b>');
    expect(email.htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.htmlBody).toContain('&lt;b&gt;Eve&lt;/b&gt;');
  });

  it('formats negative profit and mentions the attachment', () => {
    const pnl = buildMonthlyPnL(
      { properties: props, revenue: [], expenses: [{ property_id: 'p1', amount: 75, category: 'cleaning', date: '2026-11-04' }] },
      2026,
      11,
    );
    const email = monthlyPnLEmail('Sam Host', pnl, { csvAttached: true });
    expect(email.subject).toBe('November 2026 P&L: -$75.00 profit');
    expect(email.htmlBody).toContain('attached as a CSV');
    expect(monthlyPnLEmail('', pnl).htmlBody).toContain('See the full breakdown in HostFi');
  });
});
