import { describe, it, expect } from 'vitest';
import {
  MACRS_HALF_YEAR_TABLES,
  conventionFor,
  electionsFromRows,
  macrsPercentages,
  midQuarterFirstYearFraction,
  quarterOfMonth,
  averageStayNights,
  bonusAvailable,
  bonusPercentFor,
  buildingLifeSuggestion,
  defaultRecoveryYears,
  depreciableBasis,
  depreciationForYear,
  midQuarterWarnings,
  propertyAverageStay,
  scheduleForAsset,
  suggestedBuildingLife,
  validateAssetInput,
  type ScheduleAsset,
} from '../depreciation';

function asset(over: Partial<ScheduleAsset> = {}): ScheduleAsset {
  return {
    id: 'a1',
    property_id: 'p1',
    asset_class: 'furniture_appliances',
    cost_basis: 10000,
    land_value: 0,
    placed_in_service: '2022-03-15',
    recovery_years: 5,
    bonus: false,
    disposed_on: null,
    ...over,
  };
}

const sumCents = (rows: { total: number }[]) => rows.reduce((s, r) => s + Math.round(r.total * 100), 0);

describe('MACRS tables (half-year)', () => {
  it('has tables that add to 100 percent', () => {
    for (const life of [5, 7, 15] as const) {
      const total = MACRS_HALF_YEAR_TABLES[life].reduce((s, n) => s + Math.round(n * 100), 0);
      expect(total).toBe(10000);
    }
  });

  it('5-year property uses Table A-1', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, recovery_years: 5 }));
    expect(rows.map(r => r.year)).toEqual([2022, 2023, 2024, 2025, 2026, 2027]);
    expect(rows.map(r => r.regular)).toEqual([2000, 3200, 1920, 1152, 1152, 576]);
    expect(rows.every(r => r.bonus === 0)).toBe(true);
  });

  it('7-year property uses Table A-1', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, recovery_years: 7 }));
    expect(rows.map(r => r.regular)).toEqual([1429, 2449, 1749, 1249, 893, 892, 893, 446]);
  });

  it('15-year property uses Table A-1', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, recovery_years: 15, asset_class: 'land_improvement' }));
    expect(rows).toHaveLength(16);
    expect(rows.map(r => r.regular)).toEqual(MACRS_HALF_YEAR_TABLES[15].map(p => Math.round(p * 100)));
  });

  it('tracks accumulated and remaining basis', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, recovery_years: 5 }));
    expect(rows[1].accumulated).toBe(5200);
    expect(rows[1].remainingBasis).toBe(4800);
    expect(rows[5].accumulated).toBe(10000);
    expect(rows[5].remainingBasis).toBe(0);
  });
});

describe('real property (straight line, mid-month)', () => {
  const building = (month: string, life: 27.5 | 39, cost = 100000) =>
    asset({ asset_class: 'building', cost_basis: cost, recovery_years: life, placed_in_service: `2024-${month}-10` });

  it('27.5-year January year 1 is 3.485% (Table A-6)', () => {
    const rows = scheduleForAsset(building('01', 27.5));
    expect(rows[0].total / 1000).toBeCloseTo(3.485, 2);
    expect(rows[1].total / 1000).toBeCloseTo(3.636, 2);
  });

  it('27.5-year July year 1 is 1.667%', () => {
    const rows = scheduleForAsset(building('07', 27.5));
    expect(rows[0].total / 1000).toBeCloseTo(1.667, 2);
  });

  it('27.5-year property placed in January ends in year 28', () => {
    const rows = scheduleForAsset(building('01', 27.5));
    expect(rows).toHaveLength(28);
    expect(rows[27].total / 1000).toBeCloseTo(1.97, 2);
  });

  it('39-year January year 1 matches Table A-7a to within table rounding', () => {
    const rows = scheduleForAsset(building('01', 39));
    // IRS table shows 2.461; the straight-line formula gives 2.457.
    expect(Math.abs(rows[0].total / 1000 - 2.461)).toBeLessThan(0.005);
    expect(rows[1].total / 1000).toBeCloseTo(2.564, 2);
    expect(rows).toHaveLength(40);
    expect(rows[39].total / 1000).toBeCloseTo(0.107, 2);
  });

  it('39-year December gets half a month in year 1', () => {
    const rows = scheduleForAsset(building('12', 39));
    expect(rows[0].total / 1000).toBeCloseTo(0.107, 2);
  });

  it('excludes land from the depreciable basis', () => {
    const a = asset({ asset_class: 'building', cost_basis: 300000, land_value: 60000, recovery_years: 27.5, placed_in_service: '2024-01-10' });
    expect(depreciableBasis(a)).toBe(240000);
    const rows = scheduleForAsset(a);
    expect(rows[rows.length - 1].accumulated).toBe(240000);
  });
});

describe('bonus depreciation', () => {
  it.each([
    ['2025-01-20', 100],
    ['2025-06-01', 100],
    ['2026-02-01', 100],
    ['2025-01-19', 40],
    ['2025-01-01', 40],
    ['2024-12-31', 60],
    ['2024-01-01', 60],
    ['2023-06-15', 80],
    ['2022-12-31', 100],
    ['2017-09-28', 100],
    ['2017-09-27', 0],
    ['2015-05-01', 0],
  ])('bonus percent for %s is %i', (date, pct) => {
    expect(bonusPercentFor(date)).toBe(pct);
  });

  it('is never available for buildings or pre-2017-09-28 property', () => {
    expect(bonusAvailable(27.5, '2025-06-01')).toBe(false);
    expect(bonusAvailable(39, '2025-06-01')).toBe(false);
    expect(bonusAvailable(5, '2017-01-01')).toBe(false);
    expect(bonusAvailable(5, '2025-06-01')).toBe(true);
  });

  it('100% bonus takes everything in year 1', () => {
    const rows = scheduleForAsset(asset({ placed_in_service: '2025-03-01', bonus: true, cost_basis: 5000 }));
    expect(rows[0]).toMatchObject({ regular: 0, bonus: 5000, total: 5000, accumulated: 5000, remainingBasis: 0 });
    expect(sumCents(rows)).toBe(500000);
  });

  it('60% bonus then MACRS on the remaining 40% with the normal year-1 percentage', () => {
    const rows = scheduleForAsset(asset({ placed_in_service: '2024-05-01', bonus: true, cost_basis: 10000, recovery_years: 5 }));
    expect(rows[0].bonus).toBe(6000);
    expect(rows[0].regular).toBe(800); // 20% of 4,000
    expect(rows[0].total).toBe(6800);
    expect(rows[1].regular).toBe(1280); // 32% of 4,000
    expect(sumCents(rows)).toBe(1000000);
  });

  it('ignores the bonus flag when it is not allowed', () => {
    const rows = scheduleForAsset(asset({ asset_class: 'building', recovery_years: 27.5, bonus: true, placed_in_service: '2025-03-01' }));
    expect(rows.every(r => r.bonus === 0)).toBe(true);
    const old = scheduleForAsset(asset({ bonus: true, placed_in_service: '2016-03-01' }));
    expect(old.every(r => r.bonus === 0)).toBe(true);
  });
});

describe('disposal', () => {
  it('stops depreciating after the disposal year', () => {
    const rows = scheduleForAsset(asset({ disposed_on: '2024-02-01' }));
    expect(rows.map(r => r.year)).toEqual([2022, 2023, 2024]);
  });

  it('takes half of the disposal-year amount for 5/7/15-year property', () => {
    const rows = scheduleForAsset(asset({ disposed_on: '2024-09-01' }));
    expect(rows[2].total).toBe(960); // half of 1,920
    expect(rows[2].remainingBasis).toBe(10000 - 2000 - 3200 - 960);
  });

  it('takes (month - 0.5)/12 of the annual amount for real property', () => {
    const a = asset({ asset_class: 'building', cost_basis: 275000, recovery_years: 27.5, placed_in_service: '2020-01-10', disposed_on: '2023-07-20' });
    const rows = scheduleForAsset(a);
    expect(rows.map(r => r.year)).toEqual([2020, 2021, 2022, 2023]);
    expect(rows[3].total).toBeCloseTo(10000 * (6.5 / 12), 1);
  });

  it('gives zero when disposed in the placed-in-service year', () => {
    const rows = scheduleForAsset(asset({ placed_in_service: '2025-03-01', disposed_on: '2025-11-01', bonus: true }));
    expect(rows).toHaveLength(1);
    expect(rows[0].total).toBe(0);
    expect(depreciationForYear([asset({ placed_in_service: '2025-03-01', disposed_on: '2025-11-01' })], 2025).total).toBe(0);
  });

  it('takes the whole last-year amount when 5/7/15-year property is disposed in its final (half) year', () => {
    const rows = scheduleForAsset(asset({ disposed_on: '2027-05-01' }));
    expect(rows).toHaveLength(6);
    expect(rows[5].total).toBe(576); // 5.76%, already a half year
    expect(rows[5].remainingBasis).toBe(0);
    // The year before is a full year, so it is still halved.
    expect(scheduleForAsset(asset({ disposed_on: '2026-05-01' }))[4].total).toBe(576); // half of 1,152
  });

  it('caps real property disposed in its final partial year at a mid-month share of a full year', () => {
    const base = { asset_class: 'building' as const, cost_basis: 275000, recovery_years: 27.5 as const, placed_in_service: '2020-01-10' };
    const full = scheduleForAsset(asset(base));
    expect(full).toHaveLength(28);
    const lastFull = full[27].total; // 13 of 24 half-months
    const march = scheduleForAsset(asset({ ...base, disposed_on: '2047-03-10' }));
    expect(march[27].total).toBeCloseTo(10000 * (2.5 / 12), 1);
    const december = scheduleForAsset(asset({ ...base, disposed_on: '2047-12-10' }));
    expect(december[27].total).toBe(lastFull);
  });

  it('gives no rows when disposal predates placed in service', () => {
    expect(scheduleForAsset(asset({ disposed_on: '2020-01-01' }))).toEqual([]);
  });
});

describe('rounding', () => {
  it.each([
    [1234.56, 5], [9999.99, 7], [33333.33, 15], [0.07, 5], [123456.78, 27.5], [987654.32, 39], [100001.01, 39],
  ])('sum of years equals basis exactly for %s over %s years', (cost, life) => {
    const cls = life === 27.5 || life === 39 ? 'building' : 'furniture_appliances';
    for (const month of ['01', '06', '12']) {
      const rows = scheduleForAsset(asset({ asset_class: cls, cost_basis: cost, recovery_years: life, placed_in_service: `2019-${month}-05` }));
      expect(sumCents(rows)).toBe(Math.round(cost * 100));
      expect(rows[rows.length - 1].remainingBasis).toBe(0);
      for (const r of rows) expect(Number.isInteger(Math.round(r.total * 100))).toBe(true);
    }
  });

  it('sums exactly with bonus too', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 1234.56, placed_in_service: '2024-05-01', bonus: true }));
    expect(sumCents(rows)).toBe(123456);
  });

  it('zero basis gives zero amounts', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 0 }));
    expect(sumCents(rows)).toBe(0);
  });
});

describe('depreciationForYear', () => {
  it('adds assets by property and year', () => {
    const assets = [
      asset({ id: 'a', property_id: 'p1', cost_basis: 10000 }),
      asset({ id: 'b', property_id: 'p2', cost_basis: 5000 }),
    ];
    const result = depreciationForYear(assets, 2023);
    expect(result.byProperty).toEqual({ p1: 3200, p2: 1600 });
    expect(result.total).toBe(4800);
    expect(result.byAsset.a.year).toBe(2023);
    expect(depreciationForYear(assets, 2010).total).toBe(0);
  });

  it('splits regular and bonus', () => {
    const r = depreciationForYear([asset({ placed_in_service: '2024-05-01', bonus: true })], 2024);
    expect(r.bonus).toBe(6000);
    expect(r.regular).toBe(800);
    expect(r.total).toBe(6800);
  });
});

describe('mid-quarter warning', () => {
  it('warns when more than 40% of 5/7/15 basis is placed in Q4', () => {
    const assets = [
      asset({ id: 'a', cost_basis: 5000, placed_in_service: '2024-02-01' }),
      asset({ id: 'b', cost_basis: 5000, property_id: 'p2', placed_in_service: '2024-11-01' }),
    ];
    const warnings = midQuarterWarnings(assets);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].year).toBe(2024);
    expect(warnings[0].message).toContain('mid-quarter convention may apply');
    expect(depreciationForYear(assets, 2024).warnings[0]).toContain('confirm with your CPA');
  });

  it('does not warn at exactly 40%', () => {
    const assets = [
      asset({ id: 'a', cost_basis: 6000, placed_in_service: '2024-02-01' }),
      asset({ id: 'b', cost_basis: 4000, placed_in_service: '2024-12-01' }),
    ];
    expect(midQuarterWarnings(assets)).toEqual([]);
  });

  it('ignores real property, and assets disposed in the year they were placed in service', () => {
    const assets = [
      asset({ id: 'a', cost_basis: 1000, placed_in_service: '2024-02-01' }),
      asset({ id: 'b', asset_class: 'building', cost_basis: 900000, recovery_years: 27.5, placed_in_service: '2024-11-01' }),
      asset({ id: 'c', cost_basis: 9000, placed_in_service: '2024-11-01', disposed_on: '2024-12-01' }),
    ];
    expect(midQuarterWarnings(assets)).toEqual([]);
  });

  it('does not reduce the test basis by bonus', () => {
    const assets = [
      asset({ id: 'a', cost_basis: 5000, placed_in_service: '2025-02-01', bonus: true }),
      asset({ id: 'b', cost_basis: 5000, placed_in_service: '2025-11-01', bonus: true }),
    ];
    expect(midQuarterWarnings(assets)).toHaveLength(1);
  });

  it('applies across all of the user properties', () => {
    const assets = [
      asset({ id: 'a', property_id: 'p1', cost_basis: 1000, placed_in_service: '2024-02-01' }),
      asset({ id: 'b', property_id: 'p2', cost_basis: 9000, placed_in_service: '2024-10-01' }),
    ];
    expect(midQuarterWarnings(assets)).toHaveLength(1);
  });

  it('keeps warning in later years while the assets still depreciate', () => {
    const assets = [asset({ id: 'b', cost_basis: 9000, placed_in_service: '2024-10-01' })];
    expect(depreciationForYear(assets, 2026).warnings).toHaveLength(1);
    expect(depreciationForYear(assets, 2040).warnings).toHaveLength(0);
  });
});

describe('average stay and the 30-night rule', () => {
  it('averages nights per booking', () => {
    expect(averageStayNights([{ nights: 2 }, { nights: 4 }, { nights: 3 }])).toBe(3);
  });

  it('ignores rows without usable nights, derives nights from check-in/out', () => {
    expect(averageStayNights([
      { nights: 0 },
      { nights: null },
      {},
      { nights: null, check_in: '2025-01-01', check_out: '2025-01-05' },
      { nights: 2 },
    ])).toBe(3);
    expect(averageStayNights([{ check_in: '2025-01-05', check_out: '2025-01-01' }])).toBeNull();
    expect(averageStayNights([])).toBeNull();
  });

  it('prefers the selected year and falls back to all rows', () => {
    const rows = [
      { nights: 2, check_in: '2025-03-01', check_out: '2025-03-03' },
      { nights: 40, check_in: '2024-03-01', check_out: '2024-04-10' },
    ];
    expect(propertyAverageStay(rows, 2025)).toEqual({ average: 2, bookings: 1, scope: 'year' });
    expect(propertyAverageStay(rows, 2023)).toEqual({ average: 21, bookings: 2, scope: 'all' });
    expect(propertyAverageStay([], 2025)).toEqual({ average: null, bookings: 0, scope: 'none' });
  });

  it('suggests 39 years at 30 nights or fewer and 27.5 above', () => {
    expect(suggestedBuildingLife(3)).toBe(39);
    expect(suggestedBuildingLife(30)).toBe(39);
    expect(suggestedBuildingLife(30.1)).toBe(27.5);
    expect(suggestedBuildingLife(180)).toBe(27.5);
    expect(suggestedBuildingLife(null)).toBe(27.5);
  });

  it('explains the suggestion', () => {
    const s = buildingLifeSuggestion({ average: 3.2, bookings: 10, scope: 'year' }, 2025);
    expect(s.years).toBe(39);
    expect(s.reason).toContain('3.2 nights');
    expect(s.reason).toContain('10 bookings in 2025');
    expect(buildingLifeSuggestion({ average: null, bookings: 0, scope: 'none' }).years).toBe(27.5);
  });

  it('picks default lives by class', () => {
    expect(defaultRecoveryYears('building', 39)).toBe(39);
    expect(defaultRecoveryYears('improvement', 27.5)).toBe(27.5);
    expect(defaultRecoveryYears('furniture_appliances', 39)).toBe(5);
    expect(defaultRecoveryYears('land_improvement', 39)).toBe(15);
  });
});

describe('validateAssetInput', () => {
  const base = {
    property_id: '11111111-1111-4111-8111-111111111111',
    name: 'Sofa',
    asset_class: 'furniture_appliances',
    cost_basis: 1200,
    placed_in_service: '2025-03-01',
    recovery_years: 5,
  };

  it('accepts a valid asset', () => {
    const r = validateAssetInput(base, 'str');
    expect(r.ok).toBe(true);
  });

  it('rejects building assets on arbitrage properties', () => {
    const r = validateAssetInput({ ...base, asset_class: 'building', recovery_years: 27.5 }, 'arbitrage');
    expect(r.ok).toBe(false);
    expect(validateAssetInput({ ...base }, 'arbitrage').ok).toBe(true);
  });

  it('rejects bad recovery periods, bonus on buildings, and bad land values', () => {
    expect(validateAssetInput({ ...base, recovery_years: 10 }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, asset_class: 'building', recovery_years: 27.5, bonus: true }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, land_value: 100 }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, asset_class: 'building', recovery_years: 39, land_value: 5000 }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, asset_class: 'building', recovery_years: 39, land_value: 500 }, 'str').ok).toBe(true);
    expect(validateAssetInput({ ...base, bonus: true, placed_in_service: '2016-01-01' }, 'str').ok).toBe(false);
  });

  it('rejects a missing property, bad dates and negative cost', () => {
    expect(validateAssetInput(base, null).ok).toBe(false);
    expect(validateAssetInput({ ...base, placed_in_service: '2025-02-30' }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, cost_basis: -1 }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, cost_basis: '' }, 'str').ok).toBe(false);
    expect(validateAssetInput({ ...base, disposed_on: '2024-01-01' }, 'str').ok).toBe(false);
  });
});

describe('worksheet exports', () => {
  const rows = [
    {
      id: 'a1', user_id: 'u', property_id: 'p1', expense_id: null, name: '=Sofa, "big"', asset_class: 'furniture_appliances' as const,
      cost_basis: 10000, land_value: 0, placed_in_service: '2025-03-01', recovery_years: 5, bonus: true,
      disposed_on: null, notes: null, created_at: '', updated_at: '',
    },
    {
      id: 'a2', user_id: 'u', property_id: 'p1', expense_id: null, name: 'House', asset_class: 'building' as const,
      cost_basis: 330000, land_value: 55000, placed_in_service: '2020-07-10', recovery_years: 27.5, bonus: false,
      disposed_on: null, notes: null, created_at: '', updated_at: '',
    },
  ];

  it('lists each asset with convention, method, bonus and the year deduction', async () => {
    const { depreciationCsv } = await import('../depreciation-export');
    const csv = depreciationCsv(rows, { p1: 'Beach House' }, 2025);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('Convention');
    const sofa = lines.find(l => l.includes('Sofa'))!;
    expect(sofa).toContain('"\'=Sofa, ""big"""'); // formula characters neutralized, quotes escaped
    expect(sofa).toContain('"HY","200DB","Yes (100%)","10000.00"');
    const house = lines.find(l => l.includes('House'))!;
    expect(house).toContain('"MM","SL","No","0.00"');
    expect(house).toContain('"10000.00"'); // 275,000 / 27.5
    expect(lines[lines.length - 1]).toContain('"20000.00"');
  });

  it('builds a printable worksheet with escaped text', async () => {
    const { form4562Html } = await import('../depreciation-export');
    const html = form4562Html(rows, { p1: '<b>Beach</b>' }, 2025, ['mid-quarter convention may apply — confirm with your CPA']);
    expect(html).toContain('Form 4562 style');
    expect(html).toContain('&lt;b&gt;Beach&lt;/b&gt;');
    expect(html).toContain('mid-quarter convention may apply');
    expect(html).toContain('20000.00');
  });
});

describe('generic MACRS percentages', () => {
  it('reproduces the 5 and 7-year half-year tables exactly with a 0.5 first-year fraction', () => {
    expect(macrsPercentages(5, 0.5)).toEqual(MACRS_HALF_YEAR_TABLES[5]);
    expect(macrsPercentages(7, 0.5)).toEqual(MACRS_HALF_YEAR_TABLES[7]);
  });

  it('matches the 15-year half-year table to within the table\'s own rounding', () => {
    const computed = macrsPercentages(15, 0.5);
    expect(computed).toHaveLength(16);
    computed.forEach((pct, i) => expect(Math.abs(pct - MACRS_HALF_YEAR_TABLES[15][i])).toBeLessThanOrEqual(0.011));
  });

  it('maps months to quarters and quarters to first-year fractions', () => {
    expect([1, 3, 4, 6, 7, 9, 10, 12].map(quarterOfMonth)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect([1, 2, 3, 4].map(midQuarterFirstYearFraction)).toEqual([3.5 / 4, 2.5 / 4, 1.5 / 4, 0.5 / 4]);
  });

  it('5-year 200DB mid-quarter, Q4 (IRS Table A-5)', () => {
    expect(macrsPercentages(5, midQuarterFirstYearFraction(4))).toEqual([5.0, 38.0, 22.8, 13.68, 10.94, 9.58]);
  });

  it('5-year 200DB mid-quarter, Q1 (IRS Table A-2)', () => {
    expect(macrsPercentages(5, midQuarterFirstYearFraction(1))).toEqual([35.0, 26.0, 15.6, 11.01, 11.01, 1.38]);
  });

  it('7-year 200DB mid-quarter, Q4', () => {
    expect(macrsPercentages(7, midQuarterFirstYearFraction(4))).toEqual([3.57, 27.55, 19.68, 14.06, 10.04, 8.73, 8.73, 7.64]);
  });

  it('every mid-quarter table adds to 100', () => {
    for (const life of [5, 7, 15] as const) {
      for (const q of [1, 2, 3, 4]) {
        const total = macrsPercentages(life, midQuarterFirstYearFraction(q)).reduce((sum, n) => sum + Math.round(n * 100), 0);
        expect(total).toBe(10000);
      }
    }
  });

  it('15-year uses 150DB: Q4 first year is 150%/15 x 0.5/4', () => {
    expect(macrsPercentages(15, midQuarterFirstYearFraction(4))[0]).toBe(1.25);
  });
});

describe('mid-quarter election', () => {
  const mq = { 2025: 'mid_quarter' as const };

  it('leaves half-year results unchanged with no election, or an election for another year', () => {
    const a = asset({ cost_basis: 10000, placed_in_service: '2025-11-01' });
    const base = scheduleForAsset(a);
    expect(scheduleForAsset(a, {})).toEqual(base);
    expect(scheduleForAsset(a, { 2024: 'mid_quarter' })).toEqual(base);
    expect(scheduleForAsset(a, { 2025: 'half_year' })).toEqual(base);
    expect(base.map(r => r.regular)).toEqual([2000, 3200, 1920, 1152, 1152, 576]);
  });

  it('uses the quarter of the placed-in-service date', () => {
    const q4 = scheduleForAsset(asset({ cost_basis: 10000, placed_in_service: '2025-11-01' }), mq);
    expect(q4.map(r => r.regular)).toEqual([500, 3800, 2280, 1368, 1094, 958]);
    const q1 = scheduleForAsset(asset({ cost_basis: 10000, placed_in_service: '2025-02-10' }), mq);
    expect(q1.map(r => r.regular)).toEqual([3500, 2600, 1560, 1101, 1101, 138]);
  });

  it('7-year property in Q4', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, recovery_years: 7, placed_in_service: '2025-12-31' }), mq);
    expect(rows.map(r => r.regular)).toEqual([357, 2755, 1968, 1406, 1004, 873, 873, 764]);
    expect(sumCents(rows)).toBe(1000000);
  });

  it('15-year property uses 150DB mid-quarter and adds up exactly', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 12345.67, recovery_years: 15, asset_class: 'land_improvement', placed_in_service: '2025-08-01' }), mq);
    expect(rows).toHaveLength(16);
    expect(sumCents(rows)).toBe(1234567);
  });

  it('takes bonus off the basis first', () => {
    const a = asset({ cost_basis: 10000, placed_in_service: '2025-11-01', bonus: true });
    const rows = scheduleForAsset(a, mq); // 100% bonus
    expect(rows[0].bonus).toBe(10000);
    expect(rows.every(r => r.regular === 0)).toBe(true);
    const partial = scheduleForAsset({ ...a, placed_in_service: '2024-11-01' }, { 2024: 'mid_quarter' }); // 60% bonus
    expect(partial[0].bonus).toBe(6000);
    expect(partial[0].regular).toBe(200); // 5% of the 4000 left
    expect(sumCents(partial)).toBe(1000000);
  });

  it('does not touch 27.5 or 39-year property', () => {
    const b = asset({ asset_class: 'building', cost_basis: 300000, recovery_years: 27.5, placed_in_service: '2025-11-01' });
    expect(scheduleForAsset(b, mq)).toEqual(scheduleForAsset(b));
    expect(conventionFor(27.5, '2025-11-01', mq)).toBe('MM');
  });

  it('uses the mid-quarter share of the year when disposed', () => {
    const rows = scheduleForAsset(asset({ cost_basis: 10000, placed_in_service: '2025-02-10', disposed_on: '2026-08-15' }), mq);
    expect(rows).toHaveLength(2);
    expect(rows[1].regular).toBe(Math.round((2600 * 5) / 8)); // Q3: 2.5/4 of the year
  });

  it('scales the final mid-quarter year from a full year when disposed in it', () => {
    const placed = { cost_basis: 10000, placed_in_service: '2025-11-10' }; // Q4: 0.5/4 in year 1, 3.5/4 in year 6
    const full = scheduleForAsset(asset(placed), mq);
    expect(full).toHaveLength(6);
    expect(full[5].regular).toBe(958);
    const q1 = scheduleForAsset(asset({ ...placed, disposed_on: '2030-02-01' }), mq);
    expect(q1[5].regular).toBe(136.86); // 958 / 0.875 for a full year, times 0.5/4
    const q4 = scheduleForAsset(asset({ ...placed, disposed_on: '2030-11-01' }), mq);
    expect(q4[5].regular).toBe(958);
  });

  it('labels the convention', () => {
    expect(conventionFor(5, '2025-11-01')).toBe('HY');
    expect(conventionFor(5, '2025-11-01', mq)).toBe('MQ');
    expect(conventionFor(5, '2026-01-01', mq)).toBe('HY');
  });

  it('year totals follow the election, and the warning is replaced by the election state', () => {
    const assets = [
      asset({ id: 'a', cost_basis: 5000, placed_in_service: '2024-02-01' }),
      asset({ id: 'b', cost_basis: 5000, property_id: 'p2', placed_in_service: '2024-11-01' }),
    ];
    const hy = depreciationForYear(assets, 2024);
    expect(hy.warnings).toHaveLength(1);
    expect(hy.midQuarterYears).toMatchObject([{ year: 2024, elected: false }]);
    const elected = depreciationForYear(assets, 2024, { 2024: 'mid_quarter' });
    expect(elected.warnings).toEqual([]);
    expect(elected.midQuarterYears).toMatchObject([{ year: 2024, elected: true }]);
    expect(elected.midQuarterYears[0].message).toContain('MQ');
    expect(elected.byAsset.b.regular).toBe(250);
    expect(elected.byAsset.a.regular).toBe(1750);
    expect(elected.total).toBe(2000);
  });

  it('lets the host elect a year that has no warning from HostFi data', () => {
    const assets = [asset({ id: 'a', cost_basis: 10000, placed_in_service: '2024-02-01' })];
    expect(depreciationForYear(assets, 2024, { 2024: 'mid_quarter' }).midQuarterYears).toMatchObject([{ year: 2024, elected: true }]);
  });

  it('turns rows into a year map and ignores bad values', () => {
    expect(electionsFromRows([{ tax_year: 2025, convention: 'mid_quarter' }, { tax_year: '2024', convention: 'half_year' }, { tax_year: 2023, convention: 'bogus' }]))
      .toEqual({ 2025: 'mid_quarter', 2024: 'half_year' });
    expect(electionsFromRows(null)).toEqual({});
  });
});
