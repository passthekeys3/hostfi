/**
 * Permit and registration tracker. Pure functions, no I/O.
 *
 * Dates are YYYY-MM-DD strings and day counts are calendar days, so a
 * permit's status never shifts with the time zone of whoever computes it.
 */

import { isValidDateString } from './depreciation';
import type { PropertyPermit, PermitType } from './types';

export const PERMIT_TYPES: readonly PermitType[] = ['STR permit', 'business license', 'TOT registration', 'other'];

/** Days before expiry (and the day of expiry) when a reminder email is sent, earliest first. */
export const REMINDER_THRESHOLDS: readonly number[] = [60, 30, 7, 0];

/** A permit found already expired is still reminded about for this many days past its expiry date. */
export const EXPIRED_REMINDER_GRACE_DAYS = 2;

/** Display label for a permit type ("business license" becomes "Business license"). */
export function permitTypeLabel(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export type PermitStatusKey = 'expired' | 'soon30' | 'soon60' | 'ok' | 'none';

export interface PermitStatus {
  key: PermitStatusKey;
  label: string;
  /** Whole days until expiry (negative once expired); null when there is no expiry date. */
  daysLeft: number | null;
}

const MS_PER_DAY = 86_400_000;

function toUtcDay(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Today as YYYY-MM-DD (UTC). Callers can pass a different value, e.g. in tests. */
export function todayString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Whole calendar days from `today` to `expiresOn` (negative when already past). Null for a missing or invalid date. */
export function daysUntil(expiresOn: string | null | undefined, today: string): number | null {
  if (!expiresOn || !isValidDateString(expiresOn) || !isValidDateString(today)) return null;
  return Math.round((toUtcDay(expiresOn) - toUtcDay(today)) / MS_PER_DAY);
}

/** Status badge for a permit: expired, expires within 30 days, within 60 days, ok, or no expiry date. */
export function permitStatus(expiresOn: string | null | undefined, today: string): PermitStatus {
  const daysLeft = daysUntil(expiresOn, today);
  if (daysLeft === null) return { key: 'none', label: 'No expiry', daysLeft: null };
  if (daysLeft < 0) return { key: 'expired', label: 'Expired', daysLeft };
  if (daysLeft <= 30) return { key: 'soon30', label: daysLeft === 0 ? 'Expires today' : `Expires in ${daysLeft} d`, daysLeft };
  if (daysLeft <= 60) return { key: 'soon60', label: `Expires in ${daysLeft} d`, daysLeft };
  return { key: 'ok', label: 'Active', daysLeft };
}

/** Permits that expire today or within `withinDays` days (not ones already expired), soonest first. */
export function permitsExpiringSoon<T extends { expires_on: string | null }>(
  permits: readonly T[],
  today: string,
  withinDays = 30
): T[] {
  return permits
    .filter(p => {
      const days = daysUntil(p.expires_on, today);
      return days !== null && days >= 0 && days <= withinDays;
    })
    .sort((a, b) => (a.expires_on as string).localeCompare(b.expires_on as string));
}

/**
 * Which reminder threshold (60, 30, 7 or 0) should fire for this permit today, or null.
 *
 * The threshold is the smallest one that the days left have reached. It fires only
 * when it is smaller than the last one already sent, so each threshold is sent at
 * most once per expiry date. A permit added with 20 days left gets the 30-day
 * reminder once (not 60, and not 30 again), then 7, then 0. Expired permits get
 * the day-of reminder only within EXPIRED_REMINDER_GRACE_DAYS, so a missed cron
 * run is covered but old expired permits are not nagged about.
 */
export function selectReminderThreshold(
  permit: { expires_on: string | null; last_reminder_days: number | null },
  today: string
): number | null {
  const daysLeft = daysUntil(permit.expires_on, today);
  if (daysLeft === null) return null;
  if (daysLeft < -EXPIRED_REMINDER_GRACE_DAYS) return null;
  if (daysLeft > REMINDER_THRESHOLDS[0]) return null;

  const threshold = [...REMINDER_THRESHOLDS].reverse().find(t => daysLeft <= t);
  if (threshold === undefined) return null;
  if (permit.last_reminder_days !== null && permit.last_reminder_days !== undefined && permit.last_reminder_days <= threshold) {
    return null;
  }
  return threshold;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface PermitInput {
  property_id?: unknown;
  jurisdiction?: unknown;
  permit_type?: unknown;
  permit_number?: unknown;
  issued_on?: unknown;
  expires_on?: unknown;
  renewal_fee?: unknown;
  renewal_url?: unknown;
  notes?: unknown;
}

export interface NormalizedPermit {
  property_id: string;
  jurisdiction: string;
  permit_type: PermitType;
  permit_number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  renewal_fee: number | null;
  renewal_url: string | null;
  notes: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_JURISDICTION = 120;
export const MAX_PERMIT_NUMBER = 80;
export const MAX_URL = 500;
export const MAX_NOTES = 1000;
/** Fits numeric(12,2) with room to spare; no real renewal fee is near this. */
export const MAX_RENEWAL_FEE = 1_000_000;

const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** Only absolute http(s) URLs are accepted (blocks javascript:, data: and the like). */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validate and normalize a permit. `propertyFound` is whether the property
 * belongs to the user.
 */
export function validatePermitInput(
  input: PermitInput,
  propertyFound = true
): { ok: true; value: NormalizedPermit } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  if (typeof input.property_id !== 'string' || !UUID_RE.test(input.property_id) || !propertyFound) {
    errors.push('Property not found.');
  }

  const jurisdiction = typeof input.jurisdiction === 'string' ? input.jurisdiction.trim() : '';
  if (!jurisdiction) errors.push('Enter the city or county that issued the permit.');
  else if (jurisdiction.length > MAX_JURISDICTION) errors.push(`Jurisdiction must be ${MAX_JURISDICTION} characters or fewer.`);

  const permitType = input.permit_type as PermitType;
  if (!PERMIT_TYPES.includes(permitType)) errors.push('Invalid permit type.');

  let permitNumber: string | null = null;
  if (!isBlank(input.permit_number)) {
    const trimmed = typeof input.permit_number === 'string' ? input.permit_number.trim() : null;
    if (trimmed === null || trimmed.length > MAX_PERMIT_NUMBER) {
      errors.push(`Permit number must be ${MAX_PERMIT_NUMBER} characters or fewer.`);
    } else permitNumber = trimmed;
  }

  let issuedOn: string | null = null;
  if (!isBlank(input.issued_on)) {
    if (!isValidDateString(input.issued_on)) errors.push('Issued date must be a valid date (YYYY-MM-DD).');
    else issuedOn = input.issued_on;
  }
  let expiresOn: string | null = null;
  if (!isBlank(input.expires_on)) {
    if (!isValidDateString(input.expires_on)) errors.push('Expiry date must be a valid date (YYYY-MM-DD).');
    else expiresOn = input.expires_on;
  }
  if (issuedOn && expiresOn && expiresOn < issuedOn) errors.push('Expiry date cannot be before the issued date.');

  let renewalFee: number | null = null;
  if (!isBlank(input.renewal_fee)) {
    const fee = typeof input.renewal_fee === 'number' ? input.renewal_fee : Number(input.renewal_fee);
    if (typeof input.renewal_fee === 'boolean' || !Number.isFinite(fee) || fee < 0 || fee > MAX_RENEWAL_FEE) {
      errors.push('Renewal fee must be 0 or more.');
    } else if (Math.abs(fee * 100 - Math.round(fee * 100)) > 1e-6) {
      errors.push('Renewal fee can have at most 2 decimal places.');
    } else renewalFee = Math.round(fee * 100) / 100;
  }

  let renewalUrl: string | null = null;
  if (!isBlank(input.renewal_url)) {
    const url = typeof input.renewal_url === 'string' ? input.renewal_url.trim() : null;
    if (url === null || url.length > MAX_URL) errors.push(`Renewal link must be ${MAX_URL} characters or fewer.`);
    else if (!isHttpUrl(url)) errors.push('Renewal link must start with http:// or https://.');
    else renewalUrl = url;
  }

  let notes: string | null = null;
  if (!isBlank(input.notes)) {
    if (typeof input.notes !== 'string' || input.notes.length > MAX_NOTES) {
      errors.push(`Notes must be ${MAX_NOTES} characters or fewer.`);
    } else notes = input.notes;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      property_id: input.property_id as string,
      jurisdiction,
      permit_type: permitType,
      permit_number: permitNumber,
      issued_on: issuedOn,
      expires_on: expiresOn,
      renewal_fee: renewalFee,
      renewal_url: renewalUrl,
      notes,
    },
  };
}

/** Group permits by property id, each group sorted by expiry (no-expiry last). */
export function groupPermitsByProperty(permits: readonly PropertyPermit[]): Map<string, PropertyPermit[]> {
  const groups = new Map<string, PropertyPermit[]>();
  for (const permit of permits) {
    const list = groups.get(permit.property_id) ?? [];
    list.push(permit);
    groups.set(permit.property_id, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => {
      if (a.expires_on === b.expires_on) return a.jurisdiction.localeCompare(b.jurisdiction);
      if (a.expires_on === null) return 1;
      if (b.expires_on === null) return -1;
      return a.expires_on.localeCompare(b.expires_on);
    });
  }
  return groups;
}
