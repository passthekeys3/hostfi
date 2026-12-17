import { describe, it, expect } from 'vitest';
import {
  daysUntil,
  groupPermitsByProperty,
  isHttpUrl,
  permitStatus,
  permitsExpiringSoon,
  selectReminderThreshold,
  validatePermitInput,
} from '../permits';
import { permitExpiringEmail } from '../email-templates/alerts';
import type { PropertyPermit } from '../types';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const TODAY = '2026-06-15';

/** Date `n` days after TODAY. */
function inDays(n: number): string {
  const d = new Date(Date.UTC(2026, 5, 15 + n));
  return d.toISOString().slice(0, 10);
}

describe('daysUntil', () => {
  it('counts calendar days', () => {
    expect(daysUntil('2026-06-15', TODAY)).toBe(0);
    expect(daysUntil('2026-06-16', TODAY)).toBe(1);
    expect(daysUntil('2026-06-14', TODAY)).toBe(-1);
    expect(daysUntil('2026-12-31', '2026-01-01')).toBe(364);
  });

  it('is not thrown off by daylight saving changes', () => {
    expect(daysUntil('2026-03-09', '2026-03-08')).toBe(1);
    expect(daysUntil('2026-11-02', '2026-11-01')).toBe(1);
  });

  it('is null for missing or invalid dates', () => {
    expect(daysUntil(null, TODAY)).toBeNull();
    expect(daysUntil('', TODAY)).toBeNull();
    expect(daysUntil('2026-13-01', TODAY)).toBeNull();
    expect(daysUntil('soon', TODAY)).toBeNull();
  });
});

describe('permitStatus', () => {
  it('flags expired permits', () => {
    expect(permitStatus(inDays(-1), TODAY)).toMatchObject({ key: 'expired', daysLeft: -1 });
    expect(permitStatus(inDays(-400), TODAY).key).toBe('expired');
  });

  it('treats the expiry day as still valid but expiring', () => {
    expect(permitStatus(TODAY, TODAY)).toMatchObject({ key: 'soon30', daysLeft: 0, label: 'Expires today' });
  });

  it('uses 30 and 60 day boundaries (inclusive)', () => {
    expect(permitStatus(inDays(1), TODAY).key).toBe('soon30');
    expect(permitStatus(inDays(30), TODAY).key).toBe('soon30');
    expect(permitStatus(inDays(31), TODAY).key).toBe('soon60');
    expect(permitStatus(inDays(60), TODAY).key).toBe('soon60');
    expect(permitStatus(inDays(61), TODAY).key).toBe('ok');
  });

  it('has a status for permits without an expiry', () => {
    expect(permitStatus(null, TODAY)).toEqual({ key: 'none', label: 'No expiry', daysLeft: null });
  });
});

describe('permitsExpiringSoon', () => {
  it('returns permits expiring today through 30 days out, soonest first, excluding expired and no-expiry', () => {
    const permits = [
      { id: 'a', expires_on: inDays(30) },
      { id: 'b', expires_on: inDays(31) },
      { id: 'c', expires_on: inDays(-1) },
      { id: 'd', expires_on: null },
      { id: 'e', expires_on: TODAY },
      { id: 'f', expires_on: inDays(5) },
    ];
    expect(permitsExpiringSoon(permits, TODAY).map(p => p.id)).toEqual(['e', 'f', 'a']);
  });
});

describe('selectReminderThreshold', () => {
  const pick = (daysLeft: number, last: number | null = null) =>
    selectReminderThreshold({ expires_on: inDays(daysLeft), last_reminder_days: last }, TODAY);

  it('fires nothing more than 60 days out or without an expiry', () => {
    expect(pick(61)).toBeNull();
    expect(pick(200)).toBeNull();
    expect(selectReminderThreshold({ expires_on: null, last_reminder_days: null }, TODAY)).toBeNull();
  });

  it('fires the 60, 30, 7 and 0 day reminders in turn', () => {
    expect(pick(60)).toBe(60);
    expect(pick(45, 60)).toBeNull();
    expect(pick(30, 60)).toBe(30);
    expect(pick(8, 30)).toBeNull();
    expect(pick(7, 30)).toBe(7);
    expect(pick(1, 7)).toBeNull();
    expect(pick(0, 7)).toBe(0);
  });

  it('never repeats a threshold that was already sent', () => {
    expect(pick(60, 60)).toBeNull();
    expect(pick(30, 30)).toBeNull();
    expect(pick(7, 7)).toBeNull();
    expect(pick(0, 0)).toBeNull();
    // The cron ran late and sent 7 already, so nothing larger fires again.
    expect(pick(30, 7)).toBeNull();
  });

  it('sends only the current threshold for a permit added late (no catch-up burst)', () => {
    expect(pick(20)).toBe(30);
    expect(pick(20, 30)).toBeNull();
    expect(pick(5)).toBe(7);
    expect(pick(0)).toBe(0);
  });

  it('skips a missed threshold and sends the next one that applies', () => {
    // 60 and 30 were never sent (cron down); at 29 days the 30-day reminder is still the right one.
    expect(pick(29, 60)).toBe(30);
    expect(pick(6, 30)).toBe(7);
  });

  it('sends the expired reminder briefly after expiry, then stops', () => {
    expect(pick(-1, 7)).toBe(0);
    expect(pick(-2, 7)).toBe(0);
    expect(pick(-3, 7)).toBeNull();
    expect(pick(-1, 0)).toBeNull();
    expect(pick(-30)).toBeNull();
  });

  it('can walk a full permit lifetime with each threshold sent exactly once', () => {
    const sent: number[] = [];
    let last: number | null = null;
    for (let left = 90; left >= -10; left--) {
      const t = selectReminderThreshold({ expires_on: inDays(left), last_reminder_days: last }, TODAY);
      if (t !== null) {
        sent.push(t);
        last = t;
      }
    }
    expect(sent).toEqual([60, 30, 7, 0]);
  });
});

describe('isHttpUrl', () => {
  it('accepts http and https only', () => {
    expect(isHttpUrl('https://city.gov/renew')).toBe(true);
    expect(isHttpUrl('http://city.gov')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('data:text/html,hi')).toBe(false);
    expect(isHttpUrl('ftp://city.gov')).toBe(false);
    expect(isHttpUrl('city.gov/renew')).toBe(false);
  });
});

describe('validatePermitInput', () => {
  const valid = {
    property_id: PROPERTY_ID,
    jurisdiction: ' Austin, TX ',
    permit_type: 'STR permit',
    permit_number: ' STR-1234 ',
    issued_on: '2025-07-01',
    expires_on: '2026-07-01',
    renewal_fee: '150.5',
    renewal_url: 'https://austintexas.gov/renew',
    notes: 'Renew online',
  };

  it('normalizes a valid permit', () => {
    const result = validatePermitInput(valid);
    expect(result).toEqual({
      ok: true,
      value: {
        property_id: PROPERTY_ID,
        jurisdiction: 'Austin, TX',
        permit_type: 'STR permit',
        permit_number: 'STR-1234',
        issued_on: '2025-07-01',
        expires_on: '2026-07-01',
        renewal_fee: 150.5,
        renewal_url: 'https://austintexas.gov/renew',
        notes: 'Renew online',
      },
    });
  });

  it('allows everything optional to be blank', () => {
    const result = validatePermitInput({
      property_id: PROPERTY_ID,
      jurisdiction: 'Austin',
      permit_type: 'other',
      permit_number: '',
      issued_on: null,
      expires_on: '',
      renewal_fee: '',
      renewal_url: '  ',
      notes: undefined,
    });
    expect(result).toMatchObject({
      ok: true,
      value: { permit_number: null, issued_on: null, expires_on: null, renewal_fee: null, renewal_url: null, notes: null },
    });
  });

  const errorsFor = (patch: Record<string, unknown>, found = true) => {
    const result = validatePermitInput({ ...valid, ...patch }, found);
    return result.ok ? [] : result.errors;
  };

  it('requires a property the user owns', () => {
    expect(errorsFor({}, false)).toContain('Property not found.');
    expect(errorsFor({ property_id: 'nope' })).toContain('Property not found.');
    expect(errorsFor({ property_id: undefined })).toContain('Property not found.');
  });

  it('requires a jurisdiction and a known type', () => {
    expect(errorsFor({ jurisdiction: '   ' })).toHaveLength(1);
    expect(errorsFor({ jurisdiction: 'x'.repeat(121) })).toHaveLength(1);
    expect(errorsFor({ jurisdiction: 42 })).toHaveLength(1);
    expect(errorsFor({ permit_type: 'parking pass' })).toContain('Invalid permit type.');
  });

  it('checks lengths', () => {
    expect(errorsFor({ permit_number: 'x'.repeat(81) })).toHaveLength(1);
    expect(errorsFor({ permit_number: 12 })).toHaveLength(1);
    expect(errorsFor({ notes: 'x'.repeat(1001) })).toHaveLength(1);
    expect(errorsFor({ renewal_url: 'https://a.co/' + 'x'.repeat(500) })).toHaveLength(1);
    expect(errorsFor({ permit_number: 'x'.repeat(80), notes: 'x'.repeat(1000) })).toEqual([]);
  });

  it('checks dates', () => {
    expect(errorsFor({ issued_on: '07/01/2025' })).toHaveLength(1);
    expect(errorsFor({ expires_on: '2026-02-30' })).toHaveLength(1);
    expect(errorsFor({ expires_on: 20260701 })).toHaveLength(1);
    expect(errorsFor({ issued_on: '2026-08-01', expires_on: '2026-07-01' })).toContain('Expiry date cannot be before the issued date.');
    expect(errorsFor({ issued_on: '2026-07-01', expires_on: '2026-07-01' })).toEqual([]);
  });

  it('checks the renewal fee', () => {
    expect(errorsFor({ renewal_fee: -1 })).toHaveLength(1);
    expect(errorsFor({ renewal_fee: 'abc' })).toHaveLength(1);
    expect(errorsFor({ renewal_fee: true })).toHaveLength(1);
    expect(errorsFor({ renewal_fee: 10.001 })).toHaveLength(1);
    expect(errorsFor({ renewal_fee: 1e9 })).toHaveLength(1);
    expect(errorsFor({ renewal_fee: 0 })).toEqual([]);
    expect(validatePermitInput({ ...valid, renewal_fee: 0 })).toMatchObject({ ok: true, value: { renewal_fee: 0 } });
  });

  it('accepts only http and https renewal links', () => {
    expect(errorsFor({ renewal_url: 'javascript:alert(1)' })).toHaveLength(1);
    expect(errorsFor({ renewal_url: 'data:text/html,x' })).toHaveLength(1);
    expect(errorsFor({ renewal_url: 'austin.gov/renew' })).toHaveLength(1);
    expect(errorsFor({ renewal_url: 'http://austin.gov/renew' })).toEqual([]);
  });
});

describe('groupPermitsByProperty', () => {
  const make = (id: string, property_id: string, expires_on: string | null): PropertyPermit => ({
    id, user_id: 'u', property_id, jurisdiction: id, permit_type: 'other', permit_number: null,
    issued_on: null, expires_on, renewal_fee: null, renewal_url: null, notes: null,
    last_reminder_days: null, created_at: '', updated_at: '',
  });

  it('groups by property and sorts by expiry with no-expiry last', () => {
    const groups = groupPermitsByProperty([
      make('late', 'p1', '2027-01-01'),
      make('none', 'p1', null),
      make('soon', 'p1', '2026-01-01'),
      make('other', 'p2', '2026-05-05'),
    ]);
    expect(groups.get('p1')?.map(p => p.id)).toEqual(['soon', 'late', 'none']);
    expect(groups.get('p2')?.map(p => p.id)).toEqual(['other']);
  });
});

describe('permitExpiringEmail', () => {
  const base = {
    permitType: 'STR permit',
    jurisdiction: 'Austin, TX',
    permitNumber: 'A-1',
    property: 'Lake House',
    expiresOn: '2026-07-01',
    daysLeft: 30,
    renewalUrl: 'https://austin.gov/renew',
    renewalFee: 150,
  };

  it('describes the timing in the subject', () => {
    expect(permitExpiringEmail(base).subject).toBe('STR permit for Lake House expires in 30 days');
    expect(permitExpiringEmail({ ...base, daysLeft: 1 }).subject).toContain('expires in 1 day');
    expect(permitExpiringEmail({ ...base, daysLeft: 0 }).subject).toContain('expires today');
    expect(permitExpiringEmail({ ...base, daysLeft: -1 }).subject).toContain('expired on 2026-07-01');
  });

  it('escapes user-entered text', () => {
    const { html } = permitExpiringEmail({
      ...base,
      jurisdiction: '<script>alert(1)</script>',
      property: '"><img src=x onerror=alert(1)>',
      permitNumber: '<b>1</b>',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>1</b>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('only links a renewal page that is http(s), and escapes it', () => {
    expect(permitExpiringEmail(base).html).toContain('href="https://austin.gov/renew"');
    expect(permitExpiringEmail({ ...base, renewalUrl: 'javascript:alert(1)' }).html).not.toContain('javascript:');
    expect(permitExpiringEmail({ ...base, renewalUrl: 'https://a.co/"onmouseover="x' }).html).not.toContain('"onmouseover');
    expect(permitExpiringEmail({ ...base, renewalUrl: null }).html).not.toContain('Renew now');
  });
});
