import { describe, it, expect } from 'vitest';
import { buildWorksheetLines, depreciationCsv, form4562Html } from '../depreciation-export';
import type { DepreciationAsset } from '../types';

const asset = (over: Partial<DepreciationAsset> = {}): DepreciationAsset => ({
  id: 'a1',
  user_id: 'u1',
  property_id: 'p1',
  expense_id: null,
  name: 'Sofa',
  asset_class: 'furniture_appliances',
  cost_basis: 10000,
  land_value: 0,
  placed_in_service: '2025-11-01',
  recovery_years: 5,
  bonus: false,
  disposed_on: null,
  notes: null,
  created_at: '',
  updated_at: '',
  ...over,
});

const names = { p1: 'Beach House' };

describe('depreciation worksheet conventions', () => {
  it('labels HY without an election and MQ with one', () => {
    expect(buildWorksheetLines([asset()], names, 2025)[0].convention).toBe('HY');
    const mq = buildWorksheetLines([asset()], names, 2025, { 2025: 'mid_quarter' })[0];
    expect(mq.convention).toBe('MQ');
    expect(mq.row?.regular).toBe(500);
  });

  it('shows MQ in the CSV and the worksheet, and explains it only when used', () => {
    const csv = depreciationCsv([asset()], names, 2025, { 2025: 'mid_quarter' });
    expect(csv).toContain('"MQ"');
    expect(csv).toContain('"500.00"');
    expect(depreciationCsv([asset()], names, 2025)).toContain('"HY"');

    const html = form4562Html([asset()], names, 2025, [], { 2025: 'mid_quarter' });
    expect(html).toContain('<td>MQ</td>');
    expect(html).toContain('MQ = mid-quarter convention');
    expect(html).toContain('2025');
    expect(form4562Html([asset()], names, 2025)).not.toContain('MQ = mid-quarter');
  });
});
