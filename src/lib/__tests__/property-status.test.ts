import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}));

import {
  INACTIVE_PROPERTY_MESSAGE,
  checkPropertiesForNewEntries,
  entryErrorMessage,
  isInactivePropertyError,
  isInactiveProperty,
  selectableProperties,
} from '../property-status';
import { validateForUser as validateMileage } from '../mileage-api';
import type { ServerClient } from '../depreciation-api';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('helpers', () => {
  it('treats only status "inactive" as inactive', () => {
    expect(isInactiveProperty({ status: 'inactive' })).toBe(true);
    expect(isInactiveProperty({ status: 'active' })).toBe(false);
    expect(isInactiveProperty({ status: null })).toBe(false);
    expect(isInactiveProperty({})).toBe(false);
    expect(isInactiveProperty(null)).toBe(false);
  });

  it('recognizes the database refusal and maps it to the friendly message', () => {
    const err = { message: 'hostfi_property_inactive: this property is inactive' };
    expect(isInactivePropertyError(err)).toBe(true);
    expect(isInactivePropertyError({ message: 'duplicate key' })).toBe(false);
    expect(isInactivePropertyError(null)).toBe(false);
    expect(entryErrorMessage(err, 'fallback')).toBe(INACTIVE_PROPERTY_MESSAGE);
    expect(entryErrorMessage({ message: 'x' }, 'fallback')).toBe('fallback');
  });

  it('hides inactive properties from pickers except the one an entry is already on', () => {
    const props = [
      { id: A, status: 'active' },
      { id: B, status: 'inactive' },
      { id: C, status: null },
    ];
    expect(selectableProperties(props).map((p) => p.id)).toEqual([A, C]);
    expect(selectableProperties(props, B).map((p) => p.id)).toEqual([A, B, C]);
    expect(selectableProperties(props, A).map((p) => p.id)).toEqual([A, C]);
  });
});

function propertiesDb(rows: { id: string; name: string; status: string | null; user_id: string }[]) {
  const calls: { userId?: string; ids?: string[] } = {};
  const db = {
    from(table: string) {
      expect(table).toBe('properties');
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (_col: string, v: string) => {
          calls.userId = v;
          return q;
        },
        in: (_col: string, ids: string[]) => {
          calls.ids = ids;
          return Promise.resolve({
            data: rows.filter((r) => r.user_id === calls.userId && ids.includes(r.id)),
            error: null,
          });
        },
      };
      return q;
    },
  };
  return { db: db as unknown as Parameters<typeof checkPropertiesForNewEntries>[0], calls };
}

describe('checkPropertiesForNewEntries', () => {
  const rows = [
    { id: A, name: 'Beach House', status: 'active', user_id: 'u1' },
    { id: B, name: 'Cabin', status: 'inactive', user_id: 'u1' },
    { id: C, name: 'Someone else', status: 'active', user_id: 'u2' },
  ];

  it('reports ok, inactive and not_found (including other users\' properties)', async () => {
    const { db } = propertiesDb(rows);
    const res = await checkPropertiesForNewEntries(db, 'u1', [A, B, C, 'not-a-uuid', '']);
    expect(res.get(A)).toEqual({ state: 'ok', name: 'Beach House' });
    expect(res.get(B)).toEqual({ state: 'inactive', name: 'Cabin' });
    expect(res.get(C)?.state).toBe('not_found');
    expect(res.get('not-a-uuid')?.state).toBe('not_found');
    expect(res.has('')).toBe(false);
  });

  it('does not query for ids that are not UUIDs', async () => {
    const { db, calls } = propertiesDb(rows);
    await checkPropertiesForNewEntries(db, 'u1', ['abc']);
    expect(calls.ids).toBeUndefined();
  });
});

function mileageDb(property: { id: string; status: string | null } | null) {
  const q: Record<string, unknown> = {
    select: () => q,
    eq: () => q,
    maybeSingle: () => Promise.resolve({ data: property, error: null }),
  };
  return { from: () => q } as unknown as ServerClient;
}

describe('trip validator', () => {
  const input = { property_id: A, trip_date: '2026-06-01', purpose: 'Supplies', miles: 10 } as never;

  it('refuses a new trip on an inactive property', async () => {
    const res = await validateMileage(mileageDb({ id: A, status: 'inactive' }), 'u1', input);
    expect('response' in res).toBe(true);
    if ('response' in res) {
      const r = res.response as unknown as { status: number; body: { error: string } };
      expect(r.status).toBe(400);
      expect(r.body.error).toBe(INACTIVE_PROPERTY_MESSAGE);
    }
  });

  it('allows editing a trip that stays on its inactive property', async () => {
    const res = await validateMileage(mileageDb({ id: A, status: 'inactive' }), 'u1', input, A);
    expect('response' in res && (res.response as unknown as { body: { error: string } }).body.error).not.toBe(
      INACTIVE_PROPERTY_MESSAGE
    );
  });

  it('refuses moving a trip onto a different inactive property', async () => {
    const res = await validateMileage(mileageDb({ id: A, status: 'inactive' }), 'u1', input, B);
    expect('response' in res).toBe(true);
  });

  it('allows an active property', async () => {
    const res = await validateMileage(mileageDb({ id: A, status: 'active' }), 'u1', input);
    expect('value' in res).toBe(true);
  });
});

describe('migration 20270102_block_inactive_property_entries', () => {
  const SQL = readFileSync(
    join(__dirname, '../../../supabase/migrations/20270102_block_inactive_property_entries.sql'),
    'utf8'
  );

  it('guards every table people add entries to, and uses the marker the app recognizes', () => {
    for (const t of [
      'expenses',
      'revenue',
      'mileage_trips',
      'depreciation_assets',
      'participation_hours',
      'property_permits',
      'recurring_expenses',
    ]) {
      expect(SQL).toContain(`'${t}'`);
    }
    expect(SQL).toContain('hostfi_property_inactive');
    expect(isInactivePropertyError({ message: 'hostfi_property_inactive: x' })).toBe(true);
  });

  it('only applies to browser roles and is not security definer', () => {
    expect(SQL).toMatch(/current_user not in \('anon', ?'authenticated'\)/);
    const code = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(code).not.toMatch(/security definer/i);
  });

  it('leaves automated feed tables alone', () => {
    for (const t of ['parsed_emails', 'plaid_account_mappings', 'occupancy_tax_remittances']) {
      expect(SQL).not.toContain(`'${t}'`);
    }
  });
});
