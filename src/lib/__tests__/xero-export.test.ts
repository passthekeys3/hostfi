import { describe, it, expect } from 'vitest';
import { generateXeroBillsCSV, generateXeroJournalCSV, type XeroExpense } from '../xero-export';

const base: XeroExpense = {
  date: '2026-03-01', amount: 100, vendor: 'Acme', description: 'Thing', category: 'improvement',
  property_name: 'Beach House', reference: 'HF-1',
};

describe('Xero export and depreciation', () => {
  it('exports de minimis improvements to Other (899) and never to the depreciation account', () => {
    const csv = generateXeroBillsCSV([{ ...base, schedule_e_line: 19 }]);
    expect(csv.split('\n')[1]).toContain(',899,');
    expect(csv).not.toContain(',890,');
  });

  it('exports capitalized improvements to a fixed asset account', () => {
    const csv = generateXeroBillsCSV([{ ...base, amount: 9000, capitalized: true }]);
    expect(csv.split('\n')[1]).toContain(',710,');
  });

  it('adds depreciation journal entries for line 18', () => {
    const csv = generateXeroJournalCSV([], [
      { date: '2026-12-31', amount: 1234.5, property_name: 'Beach House', description: 'Roof - 2026 depreciation' },
    ]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('31/12/2026,890,1234.50');
    expect(lines[2]).toContain('31/12/2026,711,,1234.50');
  });
});
