/**
 * Mileage log for rental-property driving. Pure functions, no I/O.
 *
 * Miles are deducted at the IRS business standard mileage rate and feed
 * Schedule E line 6 (Auto and travel). Everything here is guidance, not tax
 * advice. The standard mileage rate cannot be combined with actual car
 * expenses (gas, repairs, depreciation) for the same vehicle.
 */
import { csvAmountCell, csvCell } from './depreciation-export';
import { isValidDateString } from './depreciation';
import type { MileageTrip } from './types';

/**
 * IRS business standard mileage rate, dollars per mile, by tax year.
 *
 * Each year's rate must be confirmed against the IRS notice and updated each
 * December, when the IRS announces the next year's rate. A year missing from
 * this table falls back to the latest rate listed here and is flagged as an
 * estimate (see mileageRateForYear).
 */
export const MILEAGE_RATES: Readonly<Record<number, number>> = {
  2024: 0.67,
  2025: 0.70,
  2026: 0.725,
};

/** Fields the mileage math reads. Satisfied by MileageTrip rows. */
export type MileageTripRow = Pick<MileageTrip, 'trip_date' | 'miles' | 'round_trip'> & {
  property_id: string | null;
};

export interface MileageRate {
  year: number;
  /** Dollars per mile. */
  rate: number;
  /** True when the year has no rate in MILEAGE_RATES and the latest known rate is used instead. */
  estimated: boolean;
  /** The year whose rate was used. Equals year unless estimated. */
  rateYear: number;
}

export function latestRateYear(): number {
  return Math.max(...Object.keys(MILEAGE_RATES).map(Number));
}

/** The standard mileage rate for a tax year, or the latest known rate (flagged) when the year has none. */
export function mileageRateForYear(year: number): MileageRate {
  const known = MILEAGE_RATES[year];
  if (known !== undefined) return { year, rate: known, estimated: false, rateYear: year };
  const rateYear = latestRateYear();
  return { year, rate: MILEAGE_RATES[rateYear], estimated: true, rateYear };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Miles driven for one trip. A round trip counts double. */
export function tripMiles(trip: Pick<MileageTripRow, 'miles' | 'round_trip'>): number {
  const miles = Number(trip.miles) || 0;
  return round1(trip.round_trip ? miles * 2 : miles);
}

/** Total miles across trips. A round trip counts double. */
export function totalMiles(trips: Array<Pick<MileageTripRow, 'miles' | 'round_trip'>>): number {
  return round1(trips.reduce((sum, t) => sum + tripMiles(t), 0));
}

export function tripsInYear<T extends Pick<MileageTripRow, 'trip_date'>>(trips: T[], year: string | number): T[] {
  const prefix = `${year}-`;
  return trips.filter(t => t.trip_date.startsWith(prefix));
}

export interface PropertyMileage {
  propertyId: string;
  trips: number;
  miles: number;
  deduction: number;
}

export interface MileageYearSummary {
  year: number;
  rate: MileageRate;
  /** Deduction per property id, for trips with a property. Properties with no trips are absent. */
  byProperty: Record<string, PropertyMileage>;
  /** Trips with no property: shown, never deducted. */
  unassigned: { trips: number; miles: number };
  totalMiles: number;
  /** Sum of the per-property deductions (unassigned trips excluded). */
  totalDeduction: number;
}

/** Miles and standard-mileage deduction per property for one tax year, plus the unassigned trips. */
export function mileageForYear(trips: MileageTripRow[], year: number): MileageYearSummary {
  const rate = mileageRateForYear(year);
  const inYear = tripsInYear(trips, year);
  const byProperty: Record<string, PropertyMileage> = {};
  const unassigned = { trips: 0, miles: 0 };
  for (const trip of inYear) {
    if (!trip.property_id) {
      unassigned.trips += 1;
      unassigned.miles = round1(unassigned.miles + tripMiles(trip));
      continue;
    }
    const entry = (byProperty[trip.property_id] ??= { propertyId: trip.property_id, trips: 0, miles: 0, deduction: 0 });
    entry.trips += 1;
    entry.miles = round1(entry.miles + tripMiles(trip));
  }
  let totalDeduction = 0;
  for (const entry of Object.values(byProperty)) {
    entry.deduction = round2(entry.miles * rate.rate);
    totalDeduction += entry.deduction;
  }
  return {
    year,
    rate,
    byProperty,
    unassigned,
    totalMiles: round1(inYear.reduce((sum, t) => sum + tripMiles(t), 0)),
    totalDeduction: round2(totalDeduction),
  };
}

/** Deduction per property id for a tax year. Unassigned trips are not included. */
export function mileageDeductionByProperty(trips: MileageTripRow[], year: number): Record<string, number> {
  const summary = mileageForYear(trips, year);
  return Object.fromEntries(Object.values(summary.byProperty).map(p => [p.propertyId, p.deduction]));
}

const rateText = (rate: number) => `$${rate.toFixed(3).replace(/0$/, '')}`;

export function formatMileageRate(rate: number): string {
  return `${rateText(rate)}/mile`;
}

export const STANDARD_RATE_NOTE =
  "The standard mileage rate can't be combined with actual car expenses (gas, repairs, insurance, depreciation) for the same vehicle. Don't also deduct those for the miles logged here.";

export function estimatedRateMessage(rate: MileageRate): string {
  return `There is no IRS standard mileage rate on file for ${rate.year}, so the ${rate.rateYear} rate (${formatMileageRate(rate.rate)}) is used. Confirm the ${rate.year} rate before filing.`;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_TRIP_MILES = 2000;
export const MAX_PURPOSE_LENGTH = 200;
export const MAX_LOCATION_LENGTH = 200;

export interface MileageInput {
  property_id?: unknown;
  trip_date?: unknown;
  purpose?: unknown;
  start_location?: unknown;
  end_location?: unknown;
  miles?: unknown;
  round_trip?: unknown;
}

export interface NormalizedMileage {
  property_id: string | null;
  trip_date: string;
  purpose: string;
  start_location: string | null;
  end_location: string | null;
  miles: number;
  round_trip: boolean;
}

/** The latest trip date accepted: tomorrow in UTC, so hosts west of UTC can log today's trip. */
export function latestTripDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function optionalText(value: unknown, label: string, errors: string[]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    errors.push(`${label} must be text.`);
    return null;
  }
  const text = value.trim();
  if (text.length > MAX_LOCATION_LENGTH) errors.push(`${label} must be ${MAX_LOCATION_LENGTH} characters or fewer.`);
  return text === '' ? null : text;
}

/**
 * Validate and normalize a trip. `propertyFound` is whether a non-null
 * property_id belongs to the user. `latestDate` is the latest date allowed
 * (default: UTC today + 1 day).
 */
export function validateMileageInput(
  input: MileageInput,
  propertyFound = true,
  latestDate: string = latestTripDate()
): { ok: true; value: NormalizedMileage } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  let propertyId: string | null = null;
  if (input.property_id !== undefined && input.property_id !== null && input.property_id !== '') {
    if (typeof input.property_id !== 'string' || !UUID_RE.test(input.property_id) || !propertyFound) {
      errors.push('Property not found.');
    } else {
      propertyId = input.property_id;
    }
  }

  const tripDate = input.trip_date;
  if (typeof tripDate !== 'string' || !isValidDateString(tripDate)) {
    errors.push('Date must be a valid date (YYYY-MM-DD).');
  } else if (tripDate > latestDate) {
    errors.push('Date cannot be in the future.');
  }

  let purpose = '';
  if (typeof input.purpose !== 'string' || input.purpose.trim() === '') {
    errors.push('Purpose is required.');
  } else {
    purpose = input.purpose.trim();
    if (purpose.length > MAX_PURPOSE_LENGTH) errors.push(`Purpose must be ${MAX_PURPOSE_LENGTH} characters or fewer.`);
  }

  const start = optionalText(input.start_location, 'Start location', errors);
  const end = optionalText(input.end_location, 'End location', errors);

  let miles = 0;
  if (typeof input.miles !== 'number' || !Number.isFinite(input.miles)) {
    errors.push('Miles must be a number.');
  } else {
    miles = round1(input.miles);
    if (miles <= 0) errors.push('Miles must be greater than 0.');
    else if (miles > MAX_TRIP_MILES) errors.push(`Miles cannot be more than ${MAX_TRIP_MILES.toLocaleString('en-US')} for one trip.`);
  }

  let roundTrip = false;
  if (input.round_trip !== undefined && input.round_trip !== null) {
    if (typeof input.round_trip !== 'boolean') errors.push('Round trip must be true or false.');
    else roundTrip = input.round_trip;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      property_id: propertyId,
      trip_date: tripDate as string,
      purpose,
      start_location: start,
      end_location: end,
      miles,
      round_trip: roundTrip,
    },
  };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Mileage log as CSV for the given tax year. Unassigned trips are listed with no deduction. */
export function mileageCsv(
  trips: MileageTrip[],
  propertyNames: Record<string, string>,
  year: number
): string {
  const { rate } = mileageRateForYear(year);
  const header = [
    'Date', 'Property', 'Purpose', 'From', 'To', 'Round trip', 'Miles (one way)', 'Miles counted',
    'Rate per mile', 'Rate note', 'Deduction',
  ];
  const rows = tripsInYear(trips, year)
    .slice()
    .sort((a, b) => a.trip_date.localeCompare(b.trip_date) || a.id.localeCompare(b.id));
  const rateNote = mileageRateForYear(year).estimated ? `Estimated: ${mileageRateForYear(year).rateYear} rate used` : 'IRS standard mileage rate';
  const body = rows.map(t => {
    const assigned = !!t.property_id;
    const counted = tripMiles(t);
    return [
      csvCell(t.trip_date),
      csvCell(assigned ? (propertyNames[t.property_id as string] ?? 'Unknown property') : 'Unassigned (not deducted)'),
      csvCell(t.purpose),
      csvCell(t.start_location ?? ''),
      csvCell(t.end_location ?? ''),
      csvCell(t.round_trip ? 'Yes' : 'No'),
      csvCell(round1(Number(t.miles)).toFixed(1)),
      csvCell(counted.toFixed(1)),
      csvCell(rate.toFixed(3)),
      csvCell(rateNote),
      csvAmountCell(assigned ? round2(counted * rate) : 0),
    ].join(',');
  });
  return [header.map(h => csvCell(h)).join(','), ...body].join('\n');
}
