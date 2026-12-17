import { describe, expect, it } from 'vitest';
import { csvAmountCell, csvCell } from '../csv-cell';
import { necRollupCsv, rollupVendors } from '../nec-1099';

describe('csvCell', () => {
  it('quotes and escapes double quotes', () => {
    expect(csvCell('Sparkle "Pro" Cleaning')).toBe('"Sparkle ""Pro"" Cleaning"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('"3"');
  });

  it('neutralizes text a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","click")')).toBe('"\'=HYPERLINK(""http://x"",""click"")"');
    expect(csvCell('+1+cmd')).toBe('"\'+1+cmd"');
    expect(csvCell('-2+3')).toBe('"\'-2+3"');
    expect(csvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(csvCell('\tTab')).toBe('"\'\tTab"');
  });

  it('leaves plain numbers numeric, negatives included', () => {
    expect(csvCell('-12.50')).toBe('"-12.50"');
    expect(csvCell('-7')).toBe('"-7"');
    expect(csvCell('450.00')).toBe('"450.00"');
    expect(csvCell(-3)).toBe('"-3"');
  });

  it('formats amounts with 2 decimals', () => {
    expect(csvAmountCell(-1.5)).toBe('"-1.50"');
    expect(csvAmountCell(null)).toBe('""');
  });
});

describe('1099-NEC worksheet CSV', () => {
  it('neutralizes a vendor name that starts with a formula character', () => {
    const rollup = rollupVendors(
      [{ vendor: '=cmd|calc', amount: 2500, date: '2026-02-01', status: 'paid', category: 'cleaning' }],
      [],
      2026
    );
    const line = necRollupCsv(rollup).split('\n').find(l => l.includes('cmd|calc'));
    expect(line).toBeDefined();
    expect(line).toContain('"\'=cmd|calc"');
    expect(line).toContain('"2500.00"');
  });
});
