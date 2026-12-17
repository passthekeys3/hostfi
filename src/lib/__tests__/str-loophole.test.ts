import { describe, it, expect } from 'vitest';
import {
  CATEGORY_LABELS,
  isFutureWorkDate,
  latestAllowedWorkDate,
  localDateString,
  loopholeStatus,
  materialParticipationTests,
  NO_OTHERS_CAUTION,
  participationCsv,
  participationSummary,
  repsProgress,
  stayClassification,
  validateParticipationInput,
  yearStay,
  type ParticipationRow,
} from '../str-loophole';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

let n = 0;
function row(over: Partial<ParticipationRow> = {}): ParticipationRow {
  return {
    id: String(++n),
    property_id: P1,
    work_date: '2025-06-01',
    person: 'self',
    worker_name: null,
    hours: 1,
    category: 'other',
    description: null,
    ...over,
  };
}

describe('stayClassification', () => {
  it('handles boundaries', () => {
    expect(stayClassification(null).kind).toBe('unknown');
    expect(stayClassification(0.5).kind).toBe('short_stay');
    expect(stayClassification(7).kind).toBe('short_stay');
    expect(stayClassification(7.01).kind).toBe('needs_services');
    expect(stayClassification(30).kind).toBe('needs_services');
    expect(stayClassification(30.01).kind).toBe('rental');
  });
  it('explains in plain English', () => {
    expect(stayClassification(null).explanation).toBe('No bookings with nights for this year.');
    expect(stayClassification(10).explanation).toMatch(/significant personal services/);
  });
});

describe('yearStay', () => {
  const rows = [
    { nights: 3, check_in: '2024-05-01' },
    { nights: 3, check_in: '2024-06-01' },
    { nights: 40, check_in: '2023-05-01' },
  ];
  it('uses only the selected year', () => {
    const s = yearStay(rows, 2024);
    expect(s.average).toBe(3);
    expect(s.bookings).toBe(2);
  });
  it('treats a year with no bookings as unknown but keeps all-years context', () => {
    const s = yearStay(rows, 2025);
    expect(s.average).toBeNull();
    expect(s.bookings).toBe(0);
    expect(s.allYearsAverage).toBeCloseTo(15.33, 1);
    expect(stayClassification(s.average).kind).toBe('unknown');
  });
});

describe('participationSummary', () => {
  it('combines self and spouse and scopes by property and year', () => {
    const s = participationSummary([
      row({ hours: 10 }),
      row({ person: 'spouse', hours: 5.5 }),
      row({ property_id: P2, hours: 99 }),
      row({ work_date: '2024-12-31', hours: 99 }),
    ], P1, 2025);
    expect(s.self).toBe(10);
    expect(s.spouse).toBe(5.5);
    expect(s.host).toBe(15.5);
    expect(s.entries).toBe(2);
    expect(s.topOther).toBeNull();
  });
  it('aggregates others by trimmed, case-insensitive name', () => {
    const s = participationSummary([
      row({ person: 'other', worker_name: 'Maria Lopez', hours: 4 }),
      row({ person: 'other', worker_name: '  maria   lopez ', hours: 3 }),
      row({ person: 'other', worker_name: 'MARIA LOPEZ', hours: 1.5 }),
      row({ person: 'other', worker_name: 'Sam', hours: 2 }),
    ], P1, 2025);
    expect(s.others).toHaveLength(2);
    expect(s.topOther).toEqual({ name: 'Maria Lopez', hours: 8.5 });
    expect(s.othersTotal).toBe(10.5);
  });
});

const summaryFor = (host: number, topOther?: number) =>
  participationSummary([
    row({ hours: 0 + host }),
    ...(topOther !== undefined ? [row({ person: 'other', worker_name: 'Cleaner', hours: topOther })] : []),
  ], P1, 2025);

describe('materialParticipationTests', () => {
  it('test 1 at 499.99 and 500', () => {
    const a = materialParticipationTests({ ...summaryFor(10), host: 499.99, self: 499.99 });
    expect(a.test1.status).toBe('not_met');
    expect(a.test1.hoursNeeded).toBe(0.01);
    const b = materialParticipationTests({ ...summaryFor(10), host: 500, self: 500 });
    expect(b.test1.status).toBe('met');
    expect(b.materiallyParticipates).toBe(true);
  });
  it('test 3 needs MORE than 100 hours', () => {
    const t = materialParticipationTests(summaryFor(100));
    expect(t.test3.status).toBe('not_met');
    expect(t.materiallyParticipates).toBe(false);
    expect(t.test3.hoursNeeded).toBe(0.01);
  });
  it('test 3 tie with the top other person counts', () => {
    expect(materialParticipationTests(summaryFor(100.5, 100.5)).test3.status).toBe('met');
  });
  it('test 3 fails when another person worked more', () => {
    const t = materialParticipationTests(summaryFor(100.5, 101));
    expect(t.test3.status).toBe('not_met');
    expect(t.test3.hoursNeeded).toBe(0.5);
  });
  it('explains the requirement when a test is not met and the pass sentence when it is', () => {
    const failing = materialParticipationTests(summaryFor(40, 80));
    expect(failing.test1.explanation).toBe('Needs 500 hours or more by you and your spouse on this property.');
    expect(failing.test3.explanation).toBe('Needs more than 100 hours by you and your spouse, and no other individual working more hours than you.');
    const passing = materialParticipationTests({ ...summaryFor(600), host: 600, self: 600 });
    expect(passing.test1.explanation).toBe('You (with your spouse) worked at least 500 hours on this property.');
    expect(passing.test3.explanation).toBe('You (with your spouse) worked more than 100 hours, and no other individual worked more hours than you.');
  });
  it('adds a caution when no one else logged hours', () => {
    const t = materialParticipationTests(summaryFor(150));
    expect(t.test3.status).toBe('met');
    expect(t.test3.caution).toBe(NO_OTHERS_CAUTION);
    expect(materialParticipationTests(summaryFor(150, 20)).test3.caution).toBeNull();
  });
});

describe('loopholeStatus', () => {
  const yes = { materiallyParticipates: true };
  const no = { materiallyParticipates: false };
  it('maps classification and participation to a verdict', () => {
    expect(loopholeStatus({ kind: 'short_stay' }, yes).verdict).toBe('likely_non_passive');
    expect(loopholeStatus({ kind: 'short_stay' }, no).verdict).toBe('passive');
    expect(loopholeStatus({ kind: 'needs_services' }, yes).verdict).toBe('conditional');
    expect(loopholeStatus({ kind: 'needs_services' }, no).verdict).toBe('passive');
    expect(loopholeStatus({ kind: 'rental' }, yes).verdict).toBe('passive');
    expect(loopholeStatus({ kind: 'unknown' }, yes).verdict).toBe('unknown');
  });
  it('always points to a CPA', () => {
    for (const kind of ['unknown', 'short_stay', 'needs_services', 'rental'] as const) {
      expect(loopholeStatus({ kind }, yes).explanation).toMatch(/CPA/);
    }
  });
});

describe('repsProgress', () => {
  it('keeps self and spouse separate across properties and scopes the year', () => {
    const r = repsProgress([
      row({ hours: 400 }),
      row({ property_id: P2, hours: 350 }),
      row({ person: 'spouse', hours: 800 }),
      row({ work_date: '2024-01-01', hours: 1000 }),
      row({ person: 'other', worker_name: 'X', hours: 900 }),
    ], 2025);
    expect(r.self.hours).toBe(750);
    expect(r.self.met).toBe(true);
    expect(r.spouse.hours).toBe(800);
    const low = repsProgress([row({ hours: 300 }), row({ person: 'spouse', hours: 300 })], 2025);
    expect(low.self.met).toBe(false);
    expect(low.self.remaining).toBe(450);
    expect(low.spouse.met).toBe(false);
    expect(r.notes.join(' ')).toMatch(/cannot combine/);
  });
});

describe('validateParticipationInput', () => {
  const valid = { property_id: P1, work_date: '2025-06-01', person: 'self', hours: 2.5, category: 'cleaning_turnover' };
  const today = '2025-06-10';
  const errs = (input: Record<string, unknown>, found = true) => {
    const r = validateParticipationInput({ ...valid, ...input }, found, today);
    return r.ok ? [] : r.errors;
  };

  it('accepts a valid entry and normalizes it', () => {
    const r = validateParticipationInput({ ...valid, description: '' }, true, today);
    expect(r).toEqual({ ok: true, value: { ...valid, worker_name: null, description: null } });
  });
  it('validates date', () => {
    expect(errs({ work_date: '2025-02-30' })).toHaveLength(1);
    expect(errs({ work_date: 'nope' })).toHaveLength(1);
    expect(errs({ work_date: '2025-06-11' })).toEqual(['Date cannot be in the future.']);
    expect(errs({ work_date: '2025-06-10' })).toEqual([]);
  });
  it('validates hours', () => {
    expect(errs({ hours: 0 })).toHaveLength(1);
    expect(errs({ hours: -1 })).toHaveLength(1);
    expect(errs({ hours: 24.01 })).toHaveLength(1);
    expect(errs({ hours: 24 })).toEqual([]);
    expect(errs({ hours: 1.234 })).toEqual(['Hours can have at most 2 decimal places.']);
    expect(errs({ hours: '' })).toHaveLength(1);
    expect(errs({ hours: 0.01 })).toEqual([]);
  });
  it('validates person and worker name', () => {
    expect(errs({ person: 'boss' })).toHaveLength(1);
    expect(errs({ person: 'other' })).toHaveLength(1);
    expect(errs({ person: 'other', worker_name: '   ' })).toHaveLength(1);
    expect(errs({ person: 'self', worker_name: 'Sam' })).toHaveLength(1);
    const r = validateParticipationInput({ ...valid, person: 'other', worker_name: '  Sam  ' }, true, today);
    expect(r.ok && r.value.worker_name).toBe('Sam');
  });
  it('validates category, description and property', () => {
    expect(errs({ category: 'napping' })).toHaveLength(1);
    expect(errs({ description: 'x'.repeat(1001) })).toHaveLength(1);
    expect(errs({ description: 'x'.repeat(1000) })).toEqual([]);
    expect(errs({}, false)).toEqual(['Property not found.']);
    expect(errs({ property_id: 'abc' })).toEqual(['Property not found.']);
  });
});

describe('participationCsv', () => {
  it('escapes commas, quotes and newlines and sorts by date', () => {
    const csv = participationCsv([
      row({ work_date: '2025-06-03', description: 'Fixed "leaky" faucet, replaced washer\nsecond line', category: 'maintenance_repairs', hours: 1.5 }),
      row({ work_date: '2025-06-01', person: 'other', worker_name: 'Lopez, Maria', hours: 3 }),
    ], { [P1]: 'Beach House, Unit 2' });
    const lines = csv.split('\n');
    expect(lines[0]).toBe('"Date","Property","Person","Worker name","Hours","Category","Description"');
    expect(lines[1]).toBe('"2025-06-01","Beach House, Unit 2","Someone else","Lopez, Maria","3.00","Other",""');
    expect(csv).toContain('"Fixed ""leaky"" faucet, replaced washer\nsecond line"');
    expect(csv).toContain(CATEGORY_LABELS.maintenance_repairs);
    expect(csv.indexOf('2025-06-01')).toBeLessThan(csv.indexOf('2025-06-03'));
  });
  it('neutralizes formula characters', () => {
    const csv = participationCsv([row({ description: '=SUM(A1)' })], { [P1]: 'Home' });
    expect(csv).toContain(`"'=SUM(A1)"`);
  });
});

describe('STR tracker dates', () => {
  it('localDateString uses the device calendar date, not UTC', () => {
    const d = new Date(2026, 5, 9, 21, 30); // local evening
    expect(localDateString(d)).toBe('2026-06-09');
    expect(localDateString(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01');
  });

  it('latestAllowedWorkDate is the UTC date plus one day', () => {
    expect(latestAllowedWorkDate(new Date('2026-06-10T03:30:00Z'))).toBe('2026-06-11');
    expect(latestAllowedWorkDate(new Date('2026-12-31T23:59:00Z'))).toBe('2027-01-01');
    expect(latestAllowedWorkDate(new Date('2028-02-28T12:00:00Z'))).toBe('2028-02-29');
  });

  it('server check accepts a host whose local today is ahead of UTC, and rejects beyond that', () => {
    const base = { property_id: P1, person: 'self', hours: 1, category: 'cleaning_turnover' };
    const latest = latestAllowedWorkDate(new Date('2026-06-10T10:00:00Z')); // UTC+14 host is already on June 11
    expect(validateParticipationInput({ ...base, work_date: '2026-06-11' }, true, latest).ok).toBe(true);
    const tooFar = validateParticipationInput({ ...base, work_date: '2026-06-12' }, true, latest);
    expect(tooFar.ok).toBe(false);
  });

  it('server default uses the current UTC date plus one', () => {
    const base = { property_id: P1, person: 'self', hours: 1, category: 'cleaning_turnover' };
    const tomorrow = latestAllowedWorkDate();
    expect(validateParticipationInput({ ...base, work_date: tomorrow }).ok).toBe(true);
    const farFuture = validateParticipationInput({ ...base, work_date: '2999-01-01' });
    expect(farFuture.ok).toBe(false);
  });

  it('client check compares against the host local today', () => {
    expect(isFutureWorkDate('2026-06-09', '2026-06-09')).toBe(false);
    expect(isFutureWorkDate('2026-06-08', '2026-06-09')).toBe(false);
    expect(isFutureWorkDate('2026-06-10', '2026-06-09')).toBe(true);
  });
});
