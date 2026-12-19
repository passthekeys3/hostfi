/**
 * Depreciation math (IRS Pub 946, MACRS GDS). Pure functions, no I/O.
 *
 * All arithmetic is done in whole cents so yearly amounts always add up to the
 * depreciable basis exactly (any rounding remainder lands in the last year).
 */
import type { DepreciationAsset, DepreciationAssetClass } from './types';

export type AssetClass = DepreciationAssetClass;

export const ASSET_CLASSES: readonly AssetClass[] = [
  'building',
  'improvement',
  'furniture_appliances',
  'land_improvement',
];

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  building: 'Building',
  improvement: 'Improvement to building',
  furniture_appliances: 'Furniture & appliances',
  land_improvement: 'Land improvement',
};

export const RECOVERY_YEARS = [5, 7, 15, 27.5, 39] as const;
export type RecoveryYears = (typeof RECOVERY_YEARS)[number];

/** Improvements at or below this amount, not linked to an asset, use the de minimis safe harbor. */
export const DE_MINIMIS_LIMIT = 2500;

/** The fields the math needs. DepreciationAsset rows satisfy this. */
export type ScheduleAsset = Pick<
  DepreciationAsset,
  'id' | 'property_id' | 'asset_class' | 'cost_basis' | 'land_value' | 'placed_in_service' | 'recovery_years' | 'bonus' | 'disposed_on'
>;

export interface ScheduleRow {
  year: number;
  regular: number;
  bonus: number;
  total: number;
  accumulated: number;
  remainingBasis: number;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** Pub 946 Table A-1, half-year convention, year 1..n (percent). */
export const MACRS_HALF_YEAR_TABLES: Record<5 | 7 | 15, readonly number[]> = {
  5: [20.0, 32.0, 19.2, 11.52, 11.52, 5.76],
  7: [14.29, 24.49, 17.49, 12.49, 8.93, 8.92, 8.93, 4.46],
  15: [5.0, 9.5, 8.55, 7.7, 6.93, 6.23, 5.9, 5.9, 5.91, 5.9, 5.91, 5.9, 5.91, 5.9, 5.91, 2.95],
};

export function isRealPropertyLife(years: number): boolean {
  return years === 27.5 || years === 39;
}

export function isTableLife(years: number): years is 5 | 7 | 15 {
  return years === 5 || years === 7 || years === 15;
}

/** Per tax year election: which convention the host uses for 5/7/15-year property placed in service that year. */
export type DepreciationConvention = 'half_year' | 'mid_quarter';
export const DEPRECIATION_CONVENTIONS: readonly DepreciationConvention[] = ['half_year', 'mid_quarter'];

/** Elected convention by tax year. A year with no entry uses the half-year convention. */
export type ConventionElections = Record<number, DepreciationConvention>;

/** Convention elections as a year-keyed map. */
export function electionsFromRows(rows: Array<{ tax_year: number | string; convention: string }> | null | undefined): ConventionElections {
  const out: ConventionElections = {};
  for (const row of rows ?? []) {
    if (row.convention === 'half_year' || row.convention === 'mid_quarter') out[Number(row.tax_year)] = row.convention;
  }
  return out;
}

/** The convention applied to an asset: HY half-year, MQ mid-quarter, MM mid-month (real property). */
export type AppliedConvention = 'HY' | 'MM' | 'MQ';

export function conventionFor(
  years: number,
  placedInService?: string | null,
  elections?: ConventionElections
): AppliedConvention {
  if (isRealPropertyLife(years)) return 'MM';
  if (placedInService && elections && isTableLife(years)) {
    const placed = parseYMD(placedInService);
    if (placed && elections[placed.year] === 'mid_quarter') return 'MQ';
  }
  return 'HY';
}

export function methodFor(years: number): '200DB' | '150DB' | 'SL' {
  if (isRealPropertyLife(years)) return 'SL';
  return years === 15 ? '150DB' : '200DB';
}

// ---------------------------------------------------------------------------
// Dates and helpers
// ---------------------------------------------------------------------------

interface YMD { year: number; month: number; day: number }

export function parseYMD(value: string | null | undefined): YMD | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return null;
  return { year, month, day };
}

const cents = (n: number | string | null | undefined): number => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) : 0;
};

/** Depreciable basis in cents (cost minus land for buildings, never negative). */
function basisCents(asset: Pick<ScheduleAsset, 'asset_class' | 'cost_basis' | 'land_value'>): number {
  const land = asset.asset_class === 'building' ? cents(asset.land_value) : 0;
  return Math.max(0, cents(asset.cost_basis) - land);
}

export function depreciableBasis(asset: Pick<ScheduleAsset, 'asset_class' | 'cost_basis' | 'land_value'>): number {
  return basisCents(asset) / 100;
}

// ---------------------------------------------------------------------------
// Bonus depreciation
// ---------------------------------------------------------------------------

/**
 * Bonus percent from the placed-in-service date (used as a proxy for the
 * acquisition date, which HostFi does not store).
 */
export function bonusPercentFor(placedInService: string): number {
  const d = parseYMD(placedInService);
  if (!d) return 0;
  const key = d.year * 10000 + d.month * 100 + d.day;
  if (key >= 20250120) return 100;
  if (key >= 20250101) return 40;
  if (d.year === 2024) return 60;
  if (d.year === 2023) return 80;
  if (key >= 20170928) return 100; // through 2022-12-31
  return 0;
}

/** Bonus can only be taken on 5/7/15-year property placed in service when a bonus percent applies. */
export function bonusAvailable(recoveryYears: number, placedInService: string): boolean {
  return isTableLife(Number(recoveryYears)) && bonusPercentFor(placedInService) > 0;
}

// ---------------------------------------------------------------------------
// Generic MACRS percentages (any first-year convention)
// ---------------------------------------------------------------------------

/** Quarter (1..4) of a month (1..12). */
export function quarterOfMonth(month: number): 1 | 2 | 3 | 4 {
  return (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}

/** Fraction of a full year taken in year 1 under the mid-quarter convention: Q1 3.5/4 ... Q4 0.5/4. */
export function midQuarterFirstYearFraction(quarter: number): number {
  return (4 - quarter + 0.5) / 4;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * MACRS GDS percentages of basis, year 1..n, for a 5/7/15-year class.
 * `firstYearFraction` is the share of a full year allowed in year 1 (0.5 for
 * the half-year convention, 3.5/4..0.5/4 for mid-quarter). Declining balance
 * (200% for 5/7, 150% for 15) switches to straight line over the remaining
 * recovery period the first year the straight-line amount is at least as large.
 * Percentages are rounded to 2 decimals like the IRS tables (by rounding the
 * running total, so the years add to exactly 100).
 */
export function macrsPercentages(life: 5 | 7 | 15, firstYearFraction: number): number[] {
  const rate = (methodFor(life) === '150DB' ? 1.5 : 2) / life;
  const years = 1 + Math.ceil(life - firstYearFraction - 1e-9);
  const out: number[] = [];
  let balance = 100;
  let cumulative = 0;
  let cumulativeRounded = 0;
  let straightLine = false;
  for (let k = 1; k <= years; k++) {
    let amount: number;
    if (k === 1) {
      amount = 100 * rate * firstYearFraction;
    } else {
      const remaining = life - firstYearFraction - (k - 2); // recovery years left at the start of year k
      const sl = remaining <= 1 ? balance : balance / remaining;
      const db = balance * rate;
      if (!straightLine && sl >= db) straightLine = true;
      amount = k === years ? balance : straightLine ? sl : db;
    }
    balance -= amount;
    cumulative += amount;
    // Round the running total, not each year, so the years add to exactly 100 like the IRS tables.
    const next = k === years ? 100 : round2(cumulative);
    out.push(round2(next - cumulativeRounded));
    cumulativeRounded = next;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

/** Regular (non-bonus) yearly amounts in cents, before any disposal adjustment. */
function regularAmounts(life: number, placed: YMD, baseCents: number, midQuarter = false): number[] {
  const out: number[] = [];
  if (isTableLife(life)) {
    const pcts = midQuarter
      ? macrsPercentages(life, midQuarterFirstYearFraction(quarterOfMonth(placed.month)))
      : MACRS_HALF_YEAR_TABLES[life];
    let used = 0;
    pcts.forEach((pct, i) => {
      if (i === pcts.length - 1) {
        out.push(baseCents - used);
      } else {
        const amt = Math.round((baseCents * pct) / 100);
        out.push(amt);
        used += amt;
      }
    });
    return out;
  }
  if (!isRealPropertyLife(life)) return out;

  // Straight line, mid-month. Work in half-months so everything is an integer.
  const totalHalfMonths = life * 24;
  const firstHalfMonths = 25 - 2 * placed.month; // (12 - month + 0.5) months
  let n = 1;
  while (firstHalfMonths + (n - 1) * 24 < totalHalfMonths) n++;
  let used = 0;
  for (let k = 1; k <= n; k++) {
    let amt: number;
    if (k === n) {
      amt = baseCents - used;
    } else {
      const halfMonths = k === 1 ? firstHalfMonths : 24;
      amt = Math.round((baseCents * halfMonths) / totalHalfMonths);
    }
    out.push(amt);
    used += amt;
  }
  return out;
}

/** Share of a full year that the last row of a schedule covers (for example 0.5 under the half-year convention). */
function lastRowShare(life: number, placed: YMD, rows: number, midQuarter: boolean): number {
  if (isRealPropertyLife(life)) {
    const firstHalfMonths = 25 - 2 * placed.month;
    return (life * 24 - firstHalfMonths - (rows - 2) * 24) / 24;
  }
  const firstYear = midQuarter ? midQuarterFirstYearFraction(quarterOfMonth(placed.month)) : 0.5;
  return life - firstYear - (rows - 2);
}

export function scheduleForAsset(asset: ScheduleAsset, elections?: ConventionElections): ScheduleRow[] {
  const placed = parseYMD(asset.placed_in_service);
  if (!placed) return [];
  const life = Number(asset.recovery_years);
  if (!isTableLife(life) && !isRealPropertyLife(life)) return [];

  const basis = basisCents(asset);
  const bonusCents = asset.bonus && bonusAvailable(life, asset.placed_in_service)
    ? Math.round((basis * bonusPercentFor(asset.placed_in_service)) / 100)
    : 0;
  const midQuarter = conventionFor(life, asset.placed_in_service, elections) === 'MQ';
  const regular = regularAmounts(life, placed, basis - bonusCents, midQuarter);

  const disposed = parseYMD(asset.disposed_on);
  if (disposed && disposed.year < placed.year) return [];
  const disposalIndex = disposed ? disposed.year - placed.year + 1 : null;

  const rows: ScheduleRow[] = [];
  let accumulated = 0;
  const lastIndex = disposalIndex ? Math.min(disposalIndex, regular.length) : regular.length;
  for (let i = 0; i < lastIndex; i++) {
    const index = i + 1;
    let reg = regular[i];
    let bonusAmt = index === 1 ? bonusCents : 0;
    if (disposalIndex !== null && index === disposalIndex) {
      if (index === 1) {
        reg = 0;
        bonusAmt = 0;
      } else {
        // Share of a full year allowed in the disposal year: mid-month, mid-quarter or half-year.
        const month = (disposed as YMD).month;
        const allowed = isRealPropertyLife(life)
          ? (2 * month - 1) / 24
          : midQuarter ? (2 * quarterOfMonth(month) - 1) / 8 : 0.5;
        // The last schedule year is already a partial year, so scale from a full year's amount
        // and never allow more than what is left.
        const rowShare = index === regular.length ? lastRowShare(life, placed, regular.length, midQuarter) : 1;
        reg = Math.min(reg, Math.round((reg / rowShare) * allowed));
      }
    }
    const total = reg + bonusAmt;
    accumulated += total;
    rows.push({
      year: placed.year + i,
      regular: reg / 100,
      bonus: bonusAmt / 100,
      total: total / 100,
      accumulated: accumulated / 100,
      remainingBasis: (basis - accumulated) / 100,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Mid-quarter convention check
// ---------------------------------------------------------------------------

export interface MidQuarterWarning {
  /** Year the 5/7/15-year assets were placed in service. */
  year: number;
  q4Share: number;
  /** The host chose the mid-quarter convention for this year. */
  elected: boolean;
  message: string;
}

/** Share (0..1) of each year's 5/7/15-year basis placed in service in Oct-Dec, among HostFi's assets. */
function q4Shares(assets: ScheduleAsset[]): Map<number, number> {
  const byYear = new Map<number, { total: number; q4: number }>();
  for (const asset of assets) {
    const life = Number(asset.recovery_years);
    if (!isTableLife(life)) continue;
    const placed = parseYMD(asset.placed_in_service);
    if (!placed) continue;
    const disposed = parseYMD(asset.disposed_on);
    // Property placed in service and disposed of in the same year is left out of the test.
    if (disposed && disposed.year === placed.year) continue;
    // The test uses basis before bonus (bonus does not reduce it).
    const base = basisCents(asset);
    const entry = byYear.get(placed.year) ?? { total: 0, q4: 0 };
    entry.total += base;
    if (placed.month >= 10) entry.q4 += base;
    byYear.set(placed.year, entry);
  }
  const shares = new Map<number, number>();
  for (const [year, { total, q4 }] of byYear) {
    if (total > 0) shares.set(year, q4 / total);
  }
  return shares;
}

function midQuarterMessage(year: number, elected: boolean): string {
  if (elected) {
    return `Mid-quarter convention (MQ) is in use for 5/7/15-year property placed in service in ${year}, at your election. Confirm with your CPA.`;
  }
  return `More than 40% of the 5/7/15-year property placed in service in ${year} was placed in service in October-December, so the mid-quarter convention may apply — confirm with your CPA. HostFi uses the half-year convention unless you turn on mid-quarter for ${year}.`;
}

/**
 * Years where more than 40% of HostFi's 5/7/15-year basis was placed in service
 * in Oct-Dec. The real test counts all of the taxpayer's business property,
 * which HostFi cannot see, so this only warns; the host elects the convention.
 */
export function midQuarterWarnings(assets: ScheduleAsset[], elections?: ConventionElections): MidQuarterWarning[] {
  const warnings: MidQuarterWarning[] = [];
  for (const [year, share] of q4Shares(assets)) {
    if (share > 0.4) {
      const elected = elections?.[year] === 'mid_quarter';
      warnings.push({ year, q4Share: share, elected, message: midQuarterMessage(year, elected) });
    }
  }
  return warnings.sort((a, b) => a.year - b.year);
}

// ---------------------------------------------------------------------------
// Year totals
// ---------------------------------------------------------------------------

export interface DepreciationYearResult {
  year: number;
  total: number;
  regular: number;
  bonus: number;
  /** Depreciation per property id (dollars). */
  byProperty: Record<string, number>;
  /** This year's schedule row per asset id (only assets with a row for the year). */
  byAsset: Record<string, ScheduleRow>;
  /** Mid-quarter warnings for years the host has not elected mid-quarter. */
  warnings: string[];
  /**
   * Placed-in-service years that affect this year's schedule and either trip the
   * 40% warning or have mid-quarter elected. The UI uses it for the election control.
   */
  midQuarterYears: MidQuarterWarning[];
}

export function depreciationForYear(assets: ScheduleAsset[], year: number, elections?: ConventionElections): DepreciationYearResult {
  let regular = 0;
  let bonus = 0;
  const propertyCents: Record<string, number> = {};
  const byAsset: Record<string, ScheduleRow> = {};

  for (const asset of assets) {
    const row = scheduleForAsset(asset, elections).find(r => r.year === year);
    if (!row) continue;
    byAsset[asset.id] = row;
    regular += cents(row.regular);
    bonus += cents(row.bonus);
    propertyCents[asset.property_id] = (propertyCents[asset.property_id] ?? 0) + cents(row.total);
  }

  const byProperty: Record<string, number> = {};
  for (const [id, c] of Object.entries(propertyCents)) byProperty[id] = c / 100;

  // A mid-quarter year matters when one of its 5/7/15-year assets still has depreciation in this year.
  const affects = (placedYear: number) => assets.some(a =>
    parseYMD(a.placed_in_service)?.year === placedYear && isTableLife(Number(a.recovery_years)) && byAsset[a.id] !== undefined
  );
  const shares = q4Shares(assets);
  const years = new Set<number>(midQuarterWarnings(assets).map(w => w.year));
  for (const [y, convention] of Object.entries(elections ?? {})) {
    if (convention === 'mid_quarter') years.add(Number(y));
  }
  const midQuarterYears: MidQuarterWarning[] = [...years]
    .filter(y => y <= year && affects(y))
    .sort((a, b) => a - b)
    .map(y => {
      const elected = elections?.[y] === 'mid_quarter';
      return { year: y, q4Share: shares.get(y) ?? 0, elected, message: midQuarterMessage(y, elected) };
    });
  const warnings = midQuarterYears.filter(w => !w.elected && w.q4Share > 0.4).map(w => w.message);

  return {
    year,
    total: (regular + bonus) / 100,
    regular: regular / 100,
    bonus: bonus / 100,
    byProperty,
    byAsset,
    warnings,
    midQuarterYears,
  };
}

// ---------------------------------------------------------------------------
// Average stay and building life suggestion
// ---------------------------------------------------------------------------

export interface StayRow {
  nights?: number | null;
  check_in?: string | null;
  check_out?: string | null;
  payout_date?: string | null;
  date?: string | null;
}

function dayNumber(ymd: YMD): number {
  return Math.floor(Date.UTC(ymd.year, ymd.month - 1, ymd.day) / 86_400_000);
}

/** Nights for one booking, or null when the row has no usable nights or check-in/check-out. */
export function stayNights(row: StayRow): number | null {
  const nights = Number(row.nights);
  if (Number.isFinite(nights) && nights > 0) return nights;
  const inDate = parseYMD(row.check_in);
  const outDate = parseYMD(row.check_out);
  if (inDate && outDate) {
    const diff = dayNumber(outDate) - dayNumber(inDate);
    if (diff > 0) return diff;
  }
  return null;
}

/** Average nights per booking. Rows without usable nights are ignored. Null when there are none. */
export function averageStayNights(rows: StayRow[]): number | null {
  let total = 0;
  let count = 0;
  for (const row of rows) {
    const n = stayNights(row);
    if (n === null) continue;
    total += n;
    count++;
  }
  return count === 0 ? null : total / count;
}

function stayYear(row: StayRow): number | null {
  return (parseYMD(row.check_in) ?? parseYMD(row.payout_date) ?? parseYMD(row.date))?.year ?? null;
}

export interface PropertyStayInfo {
  average: number | null;
  bookings: number;
  scope: 'year' | 'all' | 'none';
}

/** Average stay for one property's rows: the selected year when it has usable bookings, else all rows. */
export function propertyAverageStay(rows: StayRow[], year?: number): PropertyStayInfo {
  const usable = rows.filter(r => stayNights(r) !== null);
  if (year !== undefined) {
    const inYear = usable.filter(r => stayYear(r) === year);
    if (inYear.length > 0) {
      return { average: averageStayNights(inYear), bookings: inYear.length, scope: 'year' };
    }
  }
  if (usable.length > 0) {
    return { average: averageStayNights(usable), bookings: usable.length, scope: 'all' };
  }
  return { average: null, bookings: 0, scope: 'none' };
}

/** 39 years (nonresidential) when the average stay is 30 nights or less, else 27.5 (residential rental). */
export function suggestedBuildingLife(averageStay: number | null): 27.5 | 39 {
  return averageStay !== null && averageStay <= 30 ? 39 : 27.5;
}

export interface BuildingLifeSuggestion {
  years: 27.5 | 39;
  reason: string;
  average: number | null;
  bookings: number;
  scope: PropertyStayInfo['scope'];
}

export function buildingLifeSuggestion(stay: PropertyStayInfo, year?: number): BuildingLifeSuggestion {
  const years = suggestedBuildingLife(stay.average);
  let reason: string;
  if (stay.average === null) {
    reason = 'No bookings with nights yet, so 27.5 years (residential rental) is the default.';
  } else {
    const avg = stay.average.toFixed(1);
    const basis = stay.scope === 'year' ? `${stay.bookings} booking${stay.bookings === 1 ? '' : 's'} in ${year}` : `${stay.bookings} booking${stay.bookings === 1 ? '' : 's'} across all years`;
    reason = years === 39
      ? `Average stay is ${avg} nights (${basis}). Stays of 30 nights or less are treated like a hotel, which is nonresidential property: 39 years.`
      : `Average stay is ${avg} nights (${basis}). Stays longer than 30 nights are residential rental property: 27.5 years.`;
  }
  return { years, reason, average: stay.average, bookings: stay.bookings, scope: stay.scope };
}

/** Default recovery period for a new asset of this class. */
export function defaultRecoveryYears(assetClass: AssetClass, buildingLife: 27.5 | 39): RecoveryYears {
  switch (assetClass) {
    case 'building':
    case 'improvement':
      return buildingLife;
    case 'furniture_appliances':
      return 5;
    case 'land_improvement':
      return 15;
  }
}

/** Recovery periods a class may use. */
export function allowedRecoveryYears(assetClass: AssetClass): readonly RecoveryYears[] {
  switch (assetClass) {
    case 'building':
      return [27.5, 39];
    case 'improvement':
      return [27.5, 39, 15, 5, 7];
    case 'furniture_appliances':
    case 'land_improvement':
      return [5, 7, 15];
  }
}

// ---------------------------------------------------------------------------
// Validation (shared by the API route and the form)
// ---------------------------------------------------------------------------

export interface AssetInput {
  property_id?: unknown;
  expense_id?: unknown;
  name?: unknown;
  asset_class?: unknown;
  cost_basis?: unknown;
  land_value?: unknown;
  placed_in_service?: unknown;
  recovery_years?: unknown;
  bonus?: unknown;
  disposed_on?: unknown;
  notes?: unknown;
}

export interface NormalizedAsset {
  property_id: string;
  expense_id: string | null;
  name: string;
  asset_class: AssetClass;
  cost_basis: number;
  land_value: number;
  placed_in_service: string;
  recovery_years: RecoveryYears;
  bonus: boolean;
  disposed_on: string | null;
  notes: string | null;
}

const MAX_AMOUNT = 1_000_000_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = parseYMD(value);
  return !!d && d.year >= 1900 && d.year <= 2100;
}

/**
 * Validate and normalize a full asset. `propertyType` is the type of the
 * property named by property_id (null when it does not belong to the user).
 */
export function validateAssetInput(
  input: AssetInput,
  propertyType: 'str' | 'ltr' | 'primary' | 'arbitrage' | null
): { ok: true; value: NormalizedAsset } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (typeof input.property_id !== 'string' || !UUID_RE.test(input.property_id) || propertyType === null) {
    errors.push('Property not found.');
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 200) errors.push('Name is required (200 characters or fewer).');

  const assetClass = input.asset_class as AssetClass;
  if (!ASSET_CLASSES.includes(assetClass)) errors.push('Invalid asset class.');

  const costBasis = typeof input.cost_basis === 'number' ? input.cost_basis : Number(input.cost_basis);
  if (input.cost_basis === '' || input.cost_basis === null || input.cost_basis === undefined || !Number.isFinite(costBasis) || costBasis < 0 || costBasis > MAX_AMOUNT) {
    errors.push('Cost basis must be a number from 0 to 1,000,000,000.');
  }

  const landRaw = input.land_value === undefined || input.land_value === null || input.land_value === '' ? 0 : Number(input.land_value);
  if (!Number.isFinite(landRaw) || landRaw < 0) {
    errors.push('Land value must be zero or more.');
  } else if (ASSET_CLASSES.includes(assetClass)) {
    if (assetClass !== 'building' && landRaw !== 0) errors.push('Land value applies to buildings only.');
    if (Number.isFinite(costBasis) && landRaw > costBasis) errors.push('Land value cannot be more than the cost basis.');
  }

  if (!isValidDateString(input.placed_in_service)) errors.push('Placed in service must be a valid date (YYYY-MM-DD).');

  const years = typeof input.recovery_years === 'number' ? input.recovery_years : Number(input.recovery_years);
  if (!(RECOVERY_YEARS as readonly number[]).includes(years)) {
    errors.push('Recovery period must be 5, 7, 15, 27.5 or 39 years.');
  } else if (ASSET_CLASSES.includes(assetClass) && !allowedRecoveryYears(assetClass).includes(years as RecoveryYears)) {
    errors.push(`A ${ASSET_CLASS_LABELS[assetClass].toLowerCase()} cannot use a ${years}-year recovery period.`);
  }

  if (assetClass === 'building' && propertyType === 'arbitrage') {
    errors.push('A rental arbitrage property cannot have a building asset because the host does not own the building.');
  }
  if (propertyType === 'primary') {
    errors.push('A primary residence is not on Schedule E, so it cannot have depreciation assets.');
  }

  const bonus = input.bonus === undefined || input.bonus === null ? false : input.bonus;
  if (typeof bonus !== 'boolean') {
    errors.push('Bonus must be true or false.');
  } else if (bonus) {
    if (isRealPropertyLife(years)) errors.push('Bonus depreciation is not available for 27.5 or 39-year property.');
    else if (isValidDateString(input.placed_in_service) && bonusPercentFor(input.placed_in_service) === 0) {
      errors.push('Bonus depreciation is not available for property placed in service before September 28, 2017.');
    }
  }

  let disposedOn: string | null = null;
  if (input.disposed_on !== undefined && input.disposed_on !== null && input.disposed_on !== '') {
    if (!isValidDateString(input.disposed_on)) errors.push('Disposed on must be a valid date (YYYY-MM-DD).');
    else if (isValidDateString(input.placed_in_service) && input.disposed_on < input.placed_in_service) {
      errors.push('Disposed on cannot be before placed in service.');
    } else disposedOn = input.disposed_on;
  }

  let notes: string | null = null;
  if (input.notes !== undefined && input.notes !== null && input.notes !== '') {
    if (typeof input.notes !== 'string' || input.notes.length > 2000) errors.push('Notes must be 2000 characters or fewer.');
    else notes = input.notes;
  }

  let expenseId: string | null = null;
  if (input.expense_id !== undefined && input.expense_id !== null && input.expense_id !== '') {
    if (typeof input.expense_id !== 'string' || !UUID_RE.test(input.expense_id)) errors.push('Invalid expense.');
    else expenseId = input.expense_id;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      property_id: input.property_id as string,
      expense_id: expenseId,
      name,
      asset_class: assetClass,
      cost_basis: Math.round(costBasis * 100) / 100,
      land_value: Math.round(landRaw * 100) / 100,
      placed_in_service: input.placed_in_service as string,
      recovery_years: years as RecoveryYears,
      bonus: bonus as boolean,
      disposed_on: disposedOn,
      notes,
    },
  };
}
