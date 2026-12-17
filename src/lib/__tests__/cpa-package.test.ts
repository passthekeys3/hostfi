import { describe, it, expect } from 'vitest';
import { RECEIPT_REQUIRED_AMOUNT, buildCpaPackage, ledgerReceiptCell, ledgerScheduleELine, needsReceipt, type CpaPackageInput } from '../cpa-package';
import { reconciliationCsv, reconcilePlatforms } from '../payout-reconciliation';
import type { DepreciationAsset, Expense, MileageTrip, ParticipationEntry, Property } from '../types';

const prop = (id: string, name: string, type: Property['property_type'] = 'str'): Property => ({
  id, user_id: 'u', name, address_line1: '1 Main', city: 'Austin', state: 'TX', zip: '78701',
  property_type: type, bedrooms: 1, bathrooms: 1, created_at: '', updated_at: '',
});

const exp = (over: Partial<Expense>): Expense => ({
  id: 'e1', user_id: 'u', property_id: 'p1', category: 'cleaning', description: 'Turnover', vendor: 'Sparkle LLC', amount: 100,
  date: '2025-03-01', frequency: 'one-time', is_recurring: false, recurring_expense_id: null, source: 'manual',
  status: 'paid', payment_method: null, notes: null, receipt_url: null, utility_account_id: null,
  billing_period_start: null, billing_period_end: null, due_date: null, raw_email_id: null, confidence_score: null,
  created_at: '', updated_at: '', paid_at: null, ...over,
});

const asset = (over: Partial<DepreciationAsset> = {}): DepreciationAsset => ({
  id: 'a1', user_id: 'u', property_id: 'p1', expense_id: null, name: 'Sofa', asset_class: 'furniture_appliances',
  cost_basis: 10000, land_value: 0, placed_in_service: '2025-01-15', recovery_years: 5, bonus: false,
  disposed_on: null, notes: null, created_at: '', updated_at: '', ...over,
});

const hours = (over: Partial<ParticipationEntry> = {}): ParticipationEntry => ({
  id: 'h1', user_id: 'u', property_id: 'p1', work_date: '2025-04-01', person: 'self', worker_name: null, hours: 5,
  category: 'cleaning_turnover', description: null, created_at: '', updated_at: '', ...over,
});

const empty: CpaPackageInput = {
  year: 2025,
  generatedAt: new Date('2026-12-16T12:00:00Z'),
  properties: [prop('p1', 'Beach house')],
  expenses: [],
  revenue: [],
  assets: [],
  participation: [],
  reconciliations: {},
  vendorProfiles: [],
  occupancyRates: [],
  occupancyRemittances: [],
};

const F = 'hostfi-cpa-package-2025';
const paths = (input: CpaPackageInput) => buildCpaPackage(input).files.map(f => f.path);
const file = (input: CpaPackageInput, path: string) => buildCpaPackage(input).files.find(f => f.path === `${F}/${path}`)?.content ?? '';

const stay = { property_id: 'p1', platform: 'airbnb', amount: 700, payout_amount: 680, platform_fee: 20, check_in: '2025-06-01', check_out: '2025-06-05', nights: 4, date: '2025-06-01', guest_name: 'Ann', confirmation_code: 'HM123' };

const full: CpaPackageInput = {
  ...empty,
  expenses: [
    exp({ id: 'c1', amount: 120, vendor: 'Sparkle LLC' }),
    exp({ id: 'm1', category: 'mortgage', amount: 1500, vendor: 'Bank', receipt_url: null }),
    exp({ id: 'i1', category: 'improvement', amount: 5000, description: 'New floors' }),
    exp({ id: 'i2', category: 'improvement', amount: 4000, description: 'Deck' }),
    exp({ id: 'old', amount: 999, date: '2024-12-31' }),
  ],
  revenue: [stay],
  assets: [asset(), asset({ id: 'a2', name: 'Floors', expense_id: 'i1', asset_class: 'improvement', recovery_years: 27.5, cost_basis: 5000 })],
  participation: [hours()],
  reconciliations: { airbnb: { form1099kGross: 900, occupancyTax: 0, adjustments: 0 } },
};

describe('buildCpaPackage files', () => {
  it('puts everything under the year folder', () => {
    const result = buildCpaPackage(full);
    expect(result.folder).toBe(F);
    expect(result.zipName).toBe(`${F}.zip`);
    expect(result.files.every(f => f.path.startsWith(`${F}/`))).toBe(true);
  });

  it('includes the expected files when data exists', () => {
    const p = paths(full);
    for (const rel of [
      'README.txt', 'summary.html',
      'schedule-e/schedule-e-2025.csv', 'schedule-e/schedule-e-2025.html', 'schedule-e/schedule-e-2025.txf',
      'depreciation/depreciation-2025.csv', 'depreciation/form-4562-worksheet-2025.html',
      '1099-k/1099-k-reconciliation-2025.csv', '1099-nec/1099-nec-2025.csv', 'occupancy-tax/occupancy-tax-2025.csv',
      'str-tracker/participation-hours-2025.csv', 'str-tracker/str-status-2025.csv',
      'ledgers/expenses-2025.csv', 'ledgers/revenue-2025.csv',
    ]) expect(p).toContain(`${F}/${rel}`);
  });

  it('omits sections with no data and says so', () => {
    const result = buildCpaPackage(empty);
    expect(result.files.map(f => f.path).sort()).toEqual([`${F}/README.txt`, `${F}/summary.html`]);
    expect(result.sections.every(s => s.status === 'no_data' && s.files.length === 0)).toBe(true);
    expect(result.files[0].content).toContain('No data for 2025');
  });

  it('omits only the sections that lack data', () => {
    const p = paths({ ...empty, expenses: [exp({})] });
    expect(p).toContain(`${F}/ledgers/expenses-2025.csv`);
    expect(p).not.toContain(`${F}/ledgers/revenue-2025.csv`);
    expect(p).not.toContain(`${F}/1099-k/1099-k-reconciliation-2025.csv`);
    expect(p).not.toContain(`${F}/depreciation/depreciation-2025.csv`);
  });

  it('keeps rents-only properties on Schedule E', () => {
    const p = paths({ ...empty, revenue: [stay] });
    expect(p).toContain(`${F}/schedule-e/schedule-e-2025.csv`);
  });
});

describe('open items', () => {
  const result = buildCpaPackage(full);
  const ids = result.openItems.map(i => i.id);

  it('lists the README open items', () => {
    const readme = result.files.find(f => f.path.endsWith('README.txt'))!.content;
    expect(result.openItems.length).toBeGreaterThan(0);
    for (const item of result.openItems) expect(readme).toContain(item.message);
  });

  it('flags improvements that need an asset', () => {
    expect(ids).toContain('needs-asset');
  });

  it('flags mortgage payments with no mortgage interest', () => {
    expect(ids).toContain('mortgage-interest-p1');
    const none = buildCpaPackage({ ...full, expenses: [...full.expenses, exp({ id: 'mi', category: 'mortgage_interest', amount: 800 })] });
    expect(none.openItems.map(i => i.id)).not.toContain('mortgage-interest-p1');
  });

  it('flags a 1099-K that differs from bookings', () => {
    expect(ids).toContain('1099k-airbnb');
    expect(result.sections.find(s => s.id === '1099-k')?.status).toBe('open_items');
  });

  it('flags missing receipts with count and total, excluding mortgage and old expenses', () => {
    const item = result.openItems.find(i => i.id === 'missing-receipts')!;
    // 120 cleaning, 5000 and 4000 improvements. The mortgage payment and 2024 expense are excluded.
    expect(item.message).toContain('3 expenses');
    expect(item.message).toContain('$9,120.00');
  });

  it('flags NEC vendors at the threshold with no W-9, not ones with a W-9', () => {
    const big = { ...full, expenses: [exp({ id: 'n1', vendor: 'Handy Co', amount: 700 })] };
    expect(buildCpaPackage(big).openItems.some(i => i.id === 'nec-no-w9' && i.message.includes('Handy Co'))).toBe(true);
    const ok = { ...big, vendorProfiles: [{ vendorKey: 'handy co', w9OnFile: true, tinLast4: null }] };
    expect(buildCpaPackage(ok).openItems.some(i => i.id === 'nec-no-w9')).toBe(false);
  });

  it('flags occupancy periods with no rate and unremitted collected tax', () => {
    const noRate = buildCpaPackage(full);
    expect(noRate.openItems.some(i => i.id === 'occupancy-rate-p1')).toBe(true);
    const withRate = buildCpaPackage({
      ...full,
      occupancyRates: [{ propertyId: 'p1', jurisdiction: 'Austin', ratePercent: 11 }],
      occupancyRemittances: [{ propertyId: 'p1', periodStart: '2025-04-01', cadence: 'quarterly', collectedByPlatform: 50, remittedByPlatform: 0, remittedByHost: 0 }],
    });
    expect(withRate.openItems.some(i => i.id === 'occupancy-rate-p1')).toBe(false);
    expect(withRate.openItems.some(i => i.id === 'occupancy-unremitted')).toBe(true);
  });

  it('flags STR properties with no bookings with nights, and short stays with no hours', () => {
    const unknown = buildCpaPackage({ ...empty, expenses: [exp({})] });
    expect(unknown.openItems.some(i => i.id === 'str-unknown-p1')).toBe(true);
    const noHours = buildCpaPackage({ ...full, participation: [] });
    expect(noHours.openItems.some(i => i.id === 'str-no-hours-p1')).toBe(true);
    expect(result.openItems.some(i => i.id === 'str-no-hours-p1')).toBe(false);
  });

  it('links each item to a page', () => {
    for (const item of result.openItems) expect(item.href).toMatch(/^\/dashboard\//);
  });
});

describe('expense ledger', () => {
  const none = new Set<string>();

  it('maps lines like tax prep', () => {
    expect(ledgerScheduleELine({ id: 'x', amount: 1500, category: 'mortgage' }, 'str', none)).toBe('Not deducted');
    expect(ledgerScheduleELine({ id: 'x', amount: 800, category: 'mortgage_interest' }, 'str', none)).toBe('12');
    expect(ledgerScheduleELine({ id: 'x', amount: 800, category: 'mortgage_interest' }, 'arbitrage', none)).toBe('19');
    expect(ledgerScheduleELine({ id: 'i1', amount: 5000, category: 'improvement' }, 'str', new Set(['i1']))).toBe('Depreciated');
    expect(ledgerScheduleELine({ id: 'i2', amount: 5000, category: 'improvement' }, 'str', none)).toBe('Add as asset');
    expect(ledgerScheduleELine({ id: 'i3', amount: 2500, category: 'improvement' }, 'str', none)).toBe('19');
    expect(ledgerScheduleELine({ id: 'c', amount: 50, category: 'cleaning' }, 'str', none)).toBe('7');
  });

  it('writes the mapping and receipt columns to the CSV', () => {
    const csv = file(full, 'ledgers/expenses-2025.csv');
    const lines = csv.split('\n');
    expect(lines[0]).toContain('"Schedule E line"');
    expect(lines[0]).toContain('"Receipt"');
    expect(csv).toContain('"Mortgage payment","Not deducted"');
    expect(csv).toContain('"New floors"');
    expect(csv).toContain('"Improvements","Depreciated"');
    expect(csv).toContain('"Improvements","Add as asset"');
    expect(csv).not.toContain('2024-12-31');
    expect(lines).toHaveLength(1 + 4);
  });

  it('shows the receipt URL when there is one and does not flag it', () => {
    const csv = file({ ...empty, expenses: [exp({ amount: 500, receipt_url: 'https://x.test/r.pdf' })] }, 'ledgers/expenses-2025.csv');
    expect(csv).toContain('"https://x.test/r.pdf"');
    expect(csv.split('\n')[1].endsWith('"https://x.test/r.pdf",""')).toBe(true);
  });
});

describe('receipt flag threshold', () => {
  it('flags at the threshold and above, not below', () => {
    expect(RECEIPT_REQUIRED_AMOUNT).toBe(75);
    expect(needsReceipt({ amount: 75, receipt_url: null, category: 'supplies' }, 'str')).toBe(true);
    expect(needsReceipt({ amount: 74.99, receipt_url: null, category: 'supplies' }, 'str')).toBe(false);
    expect(needsReceipt({ amount: 75, receipt_url: 'x', category: 'supplies' }, 'str')).toBe(false);
    expect(needsReceipt({ amount: 500, receipt_url: null, category: 'mortgage' }, 'str')).toBe(false);
    expect(needsReceipt({ amount: 500, receipt_url: null, category: 'supplies' }, 'primary')).toBe(false);
  });
});

describe('revenue ledger', () => {
  it('lists bookings in the year with the amount used for line 3', () => {
    const csv = file({ ...empty, revenue: [stay, { ...stay, check_in: '2024-01-01', date: '2024-01-01' }] }, 'ledgers/revenue-2025.csv');
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Beach house","Airbnb","Booking","Ann","HM123","2025-06-01","2025-06-05","700.00","20.00","680.00","Yes","680.00"');
  });
});

describe('revenue ledger with bank deposits', () => {
  const deposit = { property_id: 'p1', platform: 'airbnb', amount: 680, check_in: null, date: '2025-06-08', notes: 'Imported from Plaid: Airbnb payout' };

  it('shows 0.00 and No for a deposit left out of line 3, and adds an open item', () => {
    const input = { ...full, revenue: [stay, deposit] };
    const lines = file(input, 'ledgers/revenue-2025.csv').split('\n');
    expect(lines[0]).toContain('"Counted on line 3","Amount used for Schedule E line 3"');
    expect(lines[1]).toContain('"Booking"');
    expect(lines[1]).toContain('"Yes","680.00"');
    expect(lines[2]).toContain('"Bank deposit import"');
    expect(lines[2]).toContain('"No","0.00"');
    const items = buildCpaPackage(input).openItems.filter(i => i.id.startsWith('excluded-deposits-'));
    expect(items).toHaveLength(1);
    expect(items[0].message).toContain('Left out 1 bank deposit ($680.00)');
  });

  it('counts a deposit when the property has no bookings', () => {
    const lines = file({ ...full, revenue: [deposit] }, 'ledgers/revenue-2025.csv').split('\n');
    expect(lines[1]).toContain('"Yes","680.00"');
  });
});

describe('HTML escaping', () => {
  it('escapes property names in the cover sheet and Schedule E report', () => {
    const evil = { ...full, properties: [prop('p1', '<script>alert(1)</script>')] };
    const summary = file(evil, 'summary.html');
    expect(summary).not.toContain('<script>');
    expect(summary).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(file(evil, 'schedule-e/schedule-e-2025.html')).not.toContain('<script>alert');
    expect(file(evil, 'depreciation/form-4562-worksheet-2025.html')).not.toContain('<script>alert');
  });

  it('escapes open item messages', () => {
    const evil = { ...full, properties: [prop('p1', '<b>x</b>')] };
    expect(file(evil, 'summary.html')).not.toContain('<b>x</b>');
  });
});

describe('summary and README', () => {
  it('shows per-property totals on the cover sheet', () => {
    const html = file(full, 'summary.html');
    expect(html).toContain('Beach house');
    expect(html).toContain('$680.00'); // rents
  });

  it('carries the CPA note', () => {
    const readme = file(full, 'README.txt');
    expect(readme).toContain('Confirm with your CPA');
    expect(readme).toContain('tax year 2025');
    expect(readme).toContain('Generated 2026-12-16');
  });
});

describe('reconciliationCsv', () => {
  it('quotes every cell and keeps negative amounts numeric', () => {
    const rows = reconcilePlatforms(
      [{ platform: 'airbnb', date: '2025-06-01', amount: 100, platformFee: 0, notes: null }],
      2025,
      { airbnb: { form1099kGross: 80, occupancyTax: 0, adjustments: 0 } }
    );
    const csv = reconciliationCsv(rows);
    const lines = csv.split('\n');
    expect(lines[0].startsWith('"Platform","Bookings"')).toBe(true);
    expect(lines[1]).toBe('"Airbnb","1","100.00","0.00","0.00","0.00","100.00","0.00","100.00","80.00","-20.00"');
  });
});

describe('mileage', () => {
  const trip = (over: Partial<MileageTrip> = {}): MileageTrip => ({
    id: 't1', user_id: 'u', property_id: 'p1', trip_date: '2025-03-01', purpose: 'Repair visit', start_location: 'Home',
    end_location: 'Beach house', miles: 100, round_trip: false, created_at: '', updated_at: '', ...over,
  });

  it('adds a mileage CSV and a summary line, and adds the deduction to the totals', () => {
    const input = { ...full, mileage: [trip(), trip({ id: 't2', miles: 25, round_trip: true })] };
    const csv = file(input, 'schedule-e/mileage-log-2025.csv');
    expect(csv).toContain('Repair visit');
    expect(csv.split('\n')).toHaveLength(3);
    const summary = file(input, 'summary.html');
    expect(summary).toContain('Line 6 includes $105.00 of standard mileage (150 miles at $0.70/mile)');
    expect(file(input, 'schedule-e/schedule-e-2025.csv')).toContain(',6,"Auto and travel",105.00,');
    expect(buildCpaPackage(input).sections.find(s => s.id === 'schedule-e')?.files).toContain('schedule-e/mileage-log-2025.csv');
  });

  it('keeps the package identical when there are no trips', () => {
    const without = buildCpaPackage(full);
    const withEmpty = buildCpaPackage({ ...full, mileage: [] });
    expect(withEmpty.files).toEqual(without.files);
    expect(withEmpty.openItems).toEqual(without.openItems);
    expect(paths(full).some(p => p.includes('mileage'))).toBe(false);
  });

  it('flags trips with no property as an open item and does not deduct them', () => {
    const input = { ...full, mileage: [trip({ property_id: null, miles: 40 })] };
    expect(buildCpaPackage(input).openItems.map(i => i.id)).toContain('mileage-unassigned');
    expect(file(input, 'summary.html')).not.toContain('Line 6 includes');
    expect(file(input, 'schedule-e/mileage-log-2025.csv')).toContain('Unassigned (not deducted)');
  });

  it('escapes the mileage summary line', () => {
    const evil = { ...full, properties: [prop('p1', '<b>x</b>')], mileage: [trip()] };
    expect(file(evil, 'summary.html')).not.toContain('<b>x</b>');
  });
});

describe('receipt files in the package', () => {
  const stored = exp({ id: 'r1', amount: 500, receipt_url: 'u/r1/1-scan.pdf', vendor: 'Home Depot' });
  const zipPath = 'receipts/Beach_house/2025-03-01_Home_Depot_500.00.pdf';
  const inclusion = { zipPaths: { r1: zipPath }, failedCount: 0, skippedForSizeCount: 0, capHit: false, capBytes: 200 * 1024 * 1024, totalBytes: 10 };

  it('without receipts fetched: the ledger says the file is in HostFi only and nothing is flagged', () => {
    const input = { ...empty, expenses: [stored] };
    const csv = file(input, 'ledgers/expenses-2025.csv');
    expect(csv).toContain('"attached in HostFi (not in this ZIP)"');
    expect(buildCpaPackage(input).openItems.find(i => i.id === 'missing-receipts')).toBeUndefined();
  });

  it('with receipts: the ledger says attached with the ZIP path', () => {
    const input = { ...empty, expenses: [stored], receipts: inclusion };
    const csv = file(input, 'ledgers/expenses-2025.csv');
    expect(csv).toContain(`"attached (${zipPath})"`);
    const readme = buildCpaPackage(input).files.find(f => f.path.endsWith('README.txt'))!.content;
    expect(readme).toContain('receipts/ holds 1 receipt file');
    expect(readme).not.toContain('SIZE LIMIT');
    expect(buildCpaPackage(input).openItems.find(i => i.id === 'receipts-not-in-zip')).toBeUndefined();
  });

  it('only open items for expenses of $75 or more without a file', () => {
    const input = {
      ...empty,
      expenses: [
        stored,
        exp({ id: 'big', amount: 75 }),
        exp({ id: 'small', amount: 74.99 }),
        exp({ id: 'big2', amount: 900, receipt_url: 'u/big2/1-a.jpg' }),
      ],
      receipts: { ...inclusion, zipPaths: { r1: zipPath, big2: 'receipts/Beach_house/x.jpg' } },
    };
    const item = buildCpaPackage(input).openItems.find(i => i.id === 'missing-receipts')!;
    expect(item.message).toContain('1 expense of $75.00 or more ($75.00 in total)');
  });

  it('says so in the README and open items when the size cap was hit', () => {
    const input = { ...empty, expenses: [stored], receipts: { ...inclusion, zipPaths: {}, capHit: true, skippedForSizeCount: 3, failedCount: 1 } };
    const built = buildCpaPackage(input);
    const readme = built.files.find(f => f.path.endsWith('README.txt'))!.content;
    expect(readme).toContain('SIZE LIMIT REACHED');
    expect(readme).toContain('200 MB');
    expect(readme).toContain('3 receipts left out');
    expect(readme).toContain('1 receipt file could not be downloaded');
    const item = built.openItems.find(i => i.id === 'receipts-not-in-zip')!;
    expect(item.message).toContain('4 receipt files were not put in the ZIP');
  });

  it('leaves legacy external URLs as they were', () => {
    expect(ledgerReceiptCell({ id: 'x', receipt_url: 'https://x.test/r.pdf' }, {})).toBe('https://x.test/r.pdf');
    expect(ledgerReceiptCell({ id: 'x', receipt_url: null }, {})).toBe('');
  });
});
