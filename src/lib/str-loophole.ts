/**
 * Short-term rental "loophole" tracker. Pure functions, no I/O.
 *
 * If a property's average customer stay is 7 nights or less it is not a
 * "rental activity" (Treas. Reg. 1.469-1T(e)(3)(ii)(A)), so when the host
 * materially participates (Reg. 1.469-5T) its losses are non-passive.
 * Everything here is guidance, not tax advice.
 */
import { csvCell } from './depreciation-export';
import {
  isValidDateString,
  propertyAverageStay,
  type StayRow,
} from './depreciation';
import type { ParticipationCategory, ParticipationEntry, ParticipationPerson } from './types';

export const CPA_NOTE = 'This is guidance, not tax advice. Confirm with your CPA.';

export const PERSONS: readonly ParticipationPerson[] = ['self', 'spouse', 'other'];

export const PERSON_LABELS: Record<ParticipationPerson, string> = {
  self: 'Me',
  spouse: 'Spouse',
  other: 'Someone else',
};

export const CATEGORIES: readonly ParticipationCategory[] = [
  'guest_communication',
  'cleaning_turnover',
  'maintenance_repairs',
  'listing_pricing',
  'restocking_supplies',
  'bookkeeping',
  'travel',
  'other',
];

export const CATEGORY_LABELS: Record<ParticipationCategory, string> = {
  guest_communication: 'Guest communication',
  cleaning_turnover: 'Cleaning & turnover',
  maintenance_repairs: 'Maintenance & repairs',
  listing_pricing: 'Listing & pricing',
  restocking_supplies: 'Restocking & supplies',
  bookkeeping: 'Bookkeeping',
  travel: 'Travel',
  other: 'Other',
};

/** Extra guidance shown next to a category. */
export const CATEGORY_NOTES: Partial<Record<ParticipationCategory, string>> = {
  bookkeeping:
    'Investor-type work (reviewing statements or reports, not day-to-day management) generally does not count toward material participation.',
};

export const MATERIAL_HOURS_TEST_1 = 500;
export const MATERIAL_HOURS_TEST_3 = 100;
export const REPS_HOURS = 750;

const round2 = (n: number) => Math.round(n * 100) / 100;

export type ParticipationRow = Pick<
  ParticipationEntry,
  'property_id' | 'work_date' | 'person' | 'worker_name' | 'hours' | 'category' | 'description'
> & Partial<Pick<ParticipationEntry, 'id'>>;

function entryYear(entry: Pick<ParticipationEntry, 'work_date'>): number | null {
  const m = /^(\d{4})-/.exec(entry.work_date ?? '');
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// Average stay classification
// ---------------------------------------------------------------------------

export type StayKind = 'unknown' | 'short_stay' | 'needs_services' | 'rental';

export interface StayClassification {
  kind: StayKind;
  label: string;
  explanation: string;
}

export function stayClassification(average: number | null): StayClassification {
  if (average === null || !Number.isFinite(average)) {
    return { kind: 'unknown', label: 'Unknown', explanation: 'No bookings with nights for this year.' };
  }
  if (average <= 7) {
    return {
      kind: 'short_stay',
      label: '7 nights or less',
      explanation:
        'Average stay is 7 nights or less, so this is not a "rental activity" for the passive loss rules. If you materially participate, its losses can be non-passive.',
    };
  }
  if (average <= 30) {
    return {
      kind: 'needs_services',
      label: 'Over 7, up to 30 nights',
      explanation:
        'Average stay is more than 7 but no more than 30 nights. It is not a rental activity only if you provide significant personal services, like a hotel does. Otherwise it is a rental activity and its losses are passive.',
    };
  }
  return {
    kind: 'rental',
    label: 'Over 30 nights',
    explanation:
      'Average stay is over 30 nights, so this is a rental activity. Its losses are passive regardless of your hours, unless you qualify as a real estate professional.',
  };
}

export interface YearStay {
  /** Average for the selected year only; null when the year has no usable bookings. */
  average: number | null;
  bookings: number;
  /** All-years average, shown as context only. */
  allYearsAverage: number | null;
}

/** The stay figures the loophole test uses: the selected year's bookings only. */
export function yearStay(rows: StayRow[], year: number): YearStay {
  const info = propertyAverageStay(rows, year);
  const all = propertyAverageStay(rows);
  if (info.scope !== 'year') return { average: null, bookings: 0, allYearsAverage: all.average };
  return { average: info.average, bookings: info.bookings, allYearsAverage: all.average };
}

// ---------------------------------------------------------------------------
// Participation
// ---------------------------------------------------------------------------

export interface OtherPerson {
  name: string;
  hours: number;
}

export interface ParticipationSummary {
  self: number;
  spouse: number;
  /** self + spouse: spouses count together for material participation. */
  host: number;
  others: OtherPerson[];
  topOther: OtherPerson | null;
  othersTotal: number;
  entries: number;
}

export function participationSummary(
  entries: ParticipationRow[],
  propertyId: string,
  year: number
): ParticipationSummary {
  let self = 0;
  let spouse = 0;
  let count = 0;
  const others = new Map<string, OtherPerson>();
  for (const e of entries) {
    if (e.property_id !== propertyId || entryYear(e) !== year) continue;
    const hours = Number(e.hours);
    if (!Number.isFinite(hours)) continue;
    count++;
    if (e.person === 'self') self += hours;
    else if (e.person === 'spouse') spouse += hours;
    else {
      const display = (e.worker_name ?? '').trim().replace(/\s+/g, ' ') || 'Unnamed';
      const key = display.toLowerCase();
      const existing = others.get(key);
      if (existing) existing.hours += hours;
      else others.set(key, { name: display, hours });
    }
  }
  const list = [...others.values()]
    .map(o => ({ name: o.name, hours: round2(o.hours) }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
  return {
    self: round2(self),
    spouse: round2(spouse),
    host: round2(self + spouse),
    others: list,
    topOther: list[0] ?? null,
    othersTotal: round2(list.reduce((s, o) => s + o.hours, 0)),
    entries: count,
  };
}

export interface MaterialTest {
  id: 'test1' | 'test3';
  label: string;
  status: 'met' | 'not_met';
  hostHours: number;
  /** Hours that must be reached (or beaten, for test 3's "more than 100"). */
  threshold: number;
  hoursNeeded: number;
  caution: string | null;
  explanation: string;
}

export interface MaterialParticipationResult {
  test1: MaterialTest;
  test3: MaterialTest;
  materiallyParticipates: boolean;
}

export const NO_OTHERS_CAUTION =
  'Only met if no one else (cleaners, co-host, manager) worked more hours than you — log their hours too';

export function materialParticipationTests(summary: ParticipationSummary): MaterialParticipationResult {
  const host = summary.host;

  const test1Met = host >= MATERIAL_HOURS_TEST_1;
  const test1: MaterialTest = {
    id: 'test1',
    label: '500-hour test',
    status: test1Met ? 'met' : 'not_met',
    hostHours: host,
    threshold: MATERIAL_HOURS_TEST_1,
    hoursNeeded: test1Met ? 0 : round2(MATERIAL_HOURS_TEST_1 - host),
    caution: null,
    explanation: test1Met
      ? 'You (with your spouse) worked at least 500 hours on this property.'
      : 'Needs 500 hours or more by you and your spouse on this property.',
  };

  const topHours = summary.topOther?.hours ?? 0;
  const test3Met = host > MATERIAL_HOURS_TEST_3 && host >= topHours;
  // "More than 100" means 100.01 at two-decimal precision.
  const target = Math.max(MATERIAL_HOURS_TEST_3 + 0.01, topHours);
  const test3: MaterialTest = {
    id: 'test3',
    label: '100-hour test',
    status: test3Met ? 'met' : 'not_met',
    hostHours: host,
    threshold: MATERIAL_HOURS_TEST_3,
    hoursNeeded: test3Met ? 0 : round2(Math.max(0, target - host)),
    caution: test3Met && !summary.topOther ? NO_OTHERS_CAUTION : null,
    explanation: test3Met
      ? 'You (with your spouse) worked more than 100 hours, and no other individual worked more hours than you.'
      : 'Needs more than 100 hours by you and your spouse, and no other individual working more hours than you.',
  };

  return { test1, test3, materiallyParticipates: test1Met || test3Met };
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

export type LoopholeVerdict = 'likely_non_passive' | 'conditional' | 'passive' | 'unknown';

export interface LoopholeStatus {
  verdict: LoopholeVerdict;
  label: string;
  explanation: string;
}

const CONFIRM = ' Confirm with your CPA.';

export function loopholeStatus(
  classification: Pick<StayClassification, 'kind'>,
  tests: Pick<MaterialParticipationResult, 'materiallyParticipates'>
): LoopholeStatus {
  const { kind } = classification;
  if (kind === 'unknown') {
    return {
      verdict: 'unknown',
      label: 'Not enough data',
      explanation: 'Add bookings with nights for this year to see whether the property can qualify.' + CONFIRM,
    };
  }
  if (kind === 'short_stay' && tests.materiallyParticipates) {
    return {
      verdict: 'likely_non_passive',
      label: 'Likely non-passive',
      explanation:
        'Average stay is 7 nights or less and you pass a material participation test, so losses are likely non-passive.' + CONFIRM,
    };
  }
  if (kind === 'needs_services' && tests.materiallyParticipates) {
    return {
      verdict: 'conditional',
      label: 'Depends on services',
      explanation:
        'You pass a material participation test, but with an average stay over 7 and up to 30 nights, losses are non-passive only if you provide significant personal services.' + CONFIRM,
    };
  }
  let why: string;
  if (kind === 'rental') {
    why = 'Average stay is over 30 nights, so this is a rental activity and its losses are passive (unless you are a real estate professional).';
  } else if (!tests.materiallyParticipates) {
    why = 'You do not yet pass a material participation test, so losses are passive.';
  } else {
    why = 'Losses are passive.';
  }
  return { verdict: 'passive', label: 'Likely passive', explanation: why + CONFIRM };
}

// ---------------------------------------------------------------------------
// Real estate professional progress (information only)
// ---------------------------------------------------------------------------

export interface RepsPerson {
  hours: number;
  target: number;
  remaining: number;
  met: boolean;
  percent: number;
}

export interface RepsProgress {
  year: number;
  self: RepsPerson;
  spouse: RepsPerson;
  notes: string[];
}

function repsPerson(hours: number): RepsPerson {
  const h = round2(hours);
  return {
    hours: h,
    target: REPS_HOURS,
    remaining: Math.max(0, round2(REPS_HOURS - h)),
    met: h >= REPS_HOURS,
    percent: Math.min(100, (h / REPS_HOURS) * 100),
  };
}

export const REPS_NOTES: readonly string[] = [
  'Spouses cannot combine hours for this test: one spouse must reach 750 hours alone.',
  'It also requires that more than half of that person\'s total working hours in the year are in real property trades or businesses.',
  'Real estate hours you work outside this app count too. This panel is information only.',
];

/** Hours across ALL properties for the year, self and spouse kept separate. */
export function repsProgress(entries: ParticipationRow[], year: number): RepsProgress {
  let self = 0;
  let spouse = 0;
  for (const e of entries) {
    if (entryYear(e) !== year) continue;
    const hours = Number(e.hours);
    if (!Number.isFinite(hours)) continue;
    if (e.person === 'self') self += hours;
    else if (e.person === 'spouse') spouse += hours;
  }
  return { year, self: repsPerson(self), spouse: repsPerson(spouse), notes: [...REPS_NOTES] };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ParticipationInput {
  property_id?: unknown;
  work_date?: unknown;
  person?: unknown;
  worker_name?: unknown;
  hours?: unknown;
  category?: unknown;
  description?: unknown;
}

export interface NormalizedParticipation {
  property_id: string;
  work_date: string;
  person: ParticipationPerson;
  worker_name: string | null;
  hours: number;
  category: ParticipationCategory;
  description: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The host's own calendar date (YYYY-MM-DD) from the device clock and time
 * zone. Client side only: the server does not know the host's time zone, so
 * it must not use this.
 */
export function localDateString(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Latest work date the server accepts: one day after the UTC date. Dates are
 * the host's local calendar date, and every time zone's "today" is at most the
 * UTC date plus one (UTC+14 is the furthest ahead), so this never rejects a
 * host's own today but still blocks real future dates.
 */
export function latestAllowedWorkDate(now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString().slice(0, 10);
}

/** Client check: is this date after the host's local today? Both are YYYY-MM-DD. */
export function isFutureWorkDate(workDate: string, localToday: string = localDateString()): boolean {
  return workDate > localToday;
}

/**
 * Validate and normalize a log entry. `propertyFound` is whether the property
 * belongs to the user. `latestDate` is the latest date allowed (default: UTC date plus one day, see
 * latestAllowedWorkDate).
 */
export function validateParticipationInput(
  input: ParticipationInput,
  propertyFound = true,
  latestDate: string = latestAllowedWorkDate()
): { ok: true; value: NormalizedParticipation } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (typeof input.property_id !== 'string' || !UUID_RE.test(input.property_id) || !propertyFound) {
    errors.push('Property not found.');
  }

  if (!isValidDateString(input.work_date)) {
    errors.push('Date must be a valid date (YYYY-MM-DD).');
  } else if (input.work_date > latestDate) {
    errors.push('Date cannot be in the future.');
  }

  const person = input.person as ParticipationPerson;
  if (!PERSONS.includes(person)) errors.push('Person must be you, your spouse, or someone else.');

  const rawName = typeof input.worker_name === 'string' ? input.worker_name.trim() : '';
  const nameGiven = input.worker_name !== undefined && input.worker_name !== null && rawName !== '';
  let workerName: string | null = null;
  if (person === 'other') {
    if (!rawName) errors.push('Enter the name of the person who did the work.');
    else if (rawName.length > 100) errors.push('Worker name must be 100 characters or fewer.');
    else workerName = rawName;
  } else if (PERSONS.includes(person) && nameGiven) {
    errors.push('Worker name applies only to someone else.');
  }

  const hours = typeof input.hours === 'number' ? input.hours : Number(input.hours);
  if (
    input.hours === '' || input.hours === null || input.hours === undefined ||
    !Number.isFinite(hours) || hours <= 0 || hours > 24
  ) {
    errors.push('Hours must be more than 0 and at most 24.');
  } else if (Math.abs(hours * 100 - Math.round(hours * 100)) > 1e-6) {
    errors.push('Hours can have at most 2 decimal places.');
  }

  const category = input.category as ParticipationCategory;
  if (!CATEGORIES.includes(category)) errors.push('Invalid category.');

  let description: string | null = null;
  if (input.description !== undefined && input.description !== null && input.description !== '') {
    if (typeof input.description !== 'string' || input.description.length > 1000) {
      errors.push('Description must be 1,000 characters or fewer.');
    } else description = input.description;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      property_id: input.property_id as string,
      work_date: input.work_date as string,
      person,
      worker_name: workerName,
      hours: round2(hours),
      category,
      description,
    },
  };
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

/** The host's participation log as CSV, oldest first. This is evidence for the IRS. */
export function participationCsv(
  entries: ParticipationRow[],
  propertiesById: Record<string, string>
): string {
  const header = ['Date', 'Property', 'Person', 'Worker name', 'Hours', 'Category', 'Description'];
  const sorted = [...entries].sort(
    (a, b) =>
      a.work_date.localeCompare(b.work_date) ||
      (propertiesById[a.property_id] ?? '').localeCompare(propertiesById[b.property_id] ?? '')
  );
  const body = sorted.map(e =>
    [
      e.work_date,
      propertiesById[e.property_id] ?? 'Unknown property',
      PERSON_LABELS[e.person],
      e.worker_name ?? '',
      Number(e.hours).toFixed(2),
      CATEGORY_LABELS[e.category] ?? e.category,
      e.description ?? '',
    ].map(csvCell).join(',')
  );
  return [header.map(csvCell).join(','), ...body].join('\n');
}
