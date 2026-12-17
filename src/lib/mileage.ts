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
 * One IRS business standard mileage rate and the date it takes effect.
 * The rate applies until the next period starts.
 */
export interface MileageRatePeriod {
  /** First day the rate applies, YYYY-MM-DD. */
  from: string;
  /** Dollars per mile. */
  rate: number;
}

/**
 * IRS business standard mileage rates, dollars per mile, sorted by start date.
 *
 * Rates come from IRS notices. The IRS announces the next year's rate each
 * December and, when fuel costs jump, can change a rate mid-year (it did in
 * 2022 and again in 2026: 72.5 cents through June 30, 76 cents from July 1).
 * Check this table each December and again each July, and add a period for any
 * new rate. A year with no period starting in it falls back to the latest rate
 * listed here and is flagged as an estimate (see mileageRateForDate).
 */
export const MILEAGE_RATE_PERIODS: readonly MileageRatePeriod[] = [
  { from: '2024-01-01', rate: 0.67 },
  { from: '2025-01-01', rate: 0.70 },
  { from: '2026-01-01', rate: 0.725 },
  { from: '2026-07-01', rate: 0.76 },
];

/** Fields the mileage math reads. Satisfied by MileageTrip rows. */
export type MileageTripRow = Pick<MileageTrip, 'trip_date' | 'miles' | 'round_trip'> & {
  property_id: string | null;
};

/** A stretch of a tax year with one rate. Both dates are inclusive, YYYY-MM-DD. */
export interface MileageRateSegment {
  from: string;
  to: string;
  rate: number;
}

export interface MileageRate {
  year: number;
  /** Dollars per mile in effect at the end of the year (the latest known rate when estimated). */
  rate: number;
  /** True when no rate period starts in the year and the latest known rate is used instead. */
  estimated: boolean;
  /** The year whose rate was used. Equals year unless estimated. */
  rateYear: number;
  /** The rates in effect during the year, in date order. More than one when the rate changed mid-year. */
  segments: MileageRateSegment[];
}

export interface MileageDateRate {
  /** Dollars per mile on that date. */
  rate: number;
  /** True when the trip's year has no rate period and the latest known rate is used. */
  estimated: boolean;
}

const yearOf = (date: string) => Number(date.slice(0, 4));

export function latestRateYear(): number {
  return yearOf(MILEAGE_RATE_PERIODS[MILEAGE_RATE_PERIODS.length - 1].from);
}

function latestPeriod(): MileageRatePeriod {
  return MILEAGE_RATE_PERIODS[MILEAGE_RATE_PERIODS.length - 1];
}

/**
 * The standard mileage rate in effect on a trip date (YYYY-MM-DD). A date in a
 * year with no rate period uses the latest known rate and is flagged estimated.
 */
export function mileageRateForDate(tripDate: string): MileageDateRate {
  const year = yearOf(tripDate);
  const covered = MILEAGE_RATE_PERIODS.some(p => yearOf(p.from) === year);
  if (!covered) return { rate: latestPeriod().rate, estimated: true };
  let rate = MILEAGE_RATE_PERIODS[0].rate;
  for (const period of MILEAGE_RATE_PERIODS) {
    if (period.from <= tripDate) rate = period.rate;
  }
  return { rate, estimated: false };
}

const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The standard mileage rate(s) for a tax year. When the rate changed during
 * the year, `rate` is the one in effect on December 31 and `segments` lists
 * every rate with its dates. An uncovered year gets the latest known rate,
 * flagged as estimated.
 */
export function mileageRateForYear(year: number): MileageRate {
  const starts = MILEAGE_RATE_PERIODS.filter(p => yearOf(p.from) === year);
  if (starts.length === 0) {
    const latest = latestPeriod();
    return {
      year,
      rate: latest.rate,
      estimated: true,
      rateYear: latestRateYear(),
      segments: [{ from: `${year}-01-01`, to: `${year}-12-31`, rate: latest.rate }],
    };
  }
  const segments: MileageRateSegment[] = [];
  // A rate set in an earlier year carries into January until the first period of this year.
  if (starts[0].from > `${year}-01-01`) {
    segments.push({ from: `${year}-01-01`, to: dayBefore(starts[0].from), rate: mileageRateForDate(`${year}-01-01`).rate });
  }
  starts.forEach((p, i) => {
    segments.push({ from: p.from, to: i + 1 < starts.length ? dayBefore(starts[i + 1].from) : `${year}-12-31`, rate: p.rate });
  });
  return { year, rate: segments[segments.length - 1].rate, estimated: false, rateYear: year, segments };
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

/**
 * Miles and standard-mileage deduction per property for one tax year, plus the
 * unassigned trips. Each trip is deducted at the rate in effect on its date;
 * a property's total is rounded to cents.
 */
export function mileageForYear(trips: MileageTripRow[], year: number): MileageYearSummary {
  const rate = mileageRateForYear(year);
  const inYear = tripsInYear(trips, year);
  const byProperty: Record<string, PropertyMileage> = {};
  const unrounded: Record<string, number> = {};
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
    unrounded[trip.property_id] = (unrounded[trip.property_id] ?? 0) + tripMiles(trip) * mileageRateForDate(trip.trip_date).rate;
  }
  let totalDeduction = 0;
  for (const entry of Object.values(byProperty)) {
    entry.deduction = round2(unrounded[entry.propertyId]);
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (date: string) => MONTHS[Number(date.slice(5, 7)) - 1];
const centsText = (rate: number) => `${Number((rate * 100).toFixed(2))}\u00A2/mi`;

/**
 * The rate(s) for a year as text. One rate: "$0.7/mile". A mid-year change
 * shows each rate with its months: "72.5\u00A2/mi Jan\u2013Jun, 76\u00A2/mi Jul\u2013Dec 2026".
 */
export function formatYearMileageRate(rate: MileageRate): string {
  if (rate.segments.length <= 1) return formatMileageRate(rate.rate);
  const parts = rate.segments.map(s => `${centsText(s.rate)} ${monthOf(s.from)}\u2013${monthOf(s.to)}`);
  return `${parts.join(', ')} ${rate.year}`;
}

export const STANDARD_RATE_NOTE =
  "The standard mileage rate can't be combined with actual car expenses (gas, repairs, insurance, depreciation) for the same vehicle. Don't also deduct those for the miles logged here.";

export function estimatedRateMessage(rate: MileageRate): string {
  return `There is no IRS standard mileage rate on file for ${rate.year}, so the latest rate on file (${formatMileageRate(rate.rate)}, from ${rate.rateYear}) is used. Confirm the ${rate.year} rate before filing.`;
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
  const header = [
    'Date', 'Property', 'Purpose', 'From', 'To', 'Round trip', 'Miles (one way)', 'Miles counted',
    'Rate per mile', 'Rate note', 'Deduction',
  ];
  const rows = tripsInYear(trips, year)
    .slice()
    .sort((a, b) => a.trip_date.localeCompare(b.trip_date) || a.id.localeCompare(b.id));
  const latestYear = latestRateYear();
  const body = rows.map(t => {
    const assigned = !!t.property_id;
    const counted = tripMiles(t);
    const { rate, estimated } = mileageRateForDate(t.trip_date);
    const rateNote = estimated ? `Estimated: ${latestYear} rate used` : 'IRS standard mileage rate';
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
