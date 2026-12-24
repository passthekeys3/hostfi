import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { REVENUE_SOURCES, getRevenueBySource, type RevenueEntry } from '../revenue';

/** Platforms the revenue table accepts, read from the schema's check constraint. */
const schema = readFileSync('supabase/migrations/000_full_schema.sql', 'utf8');
const allowed = schema.match(/platform text not null check \(platform in \(([^)]+)\)/)![1].match(/\w+/g)!;

describe('revenue platforms', () => {
  it('offers only platforms the database accepts', () => {
    expect(REVENUE_SOURCES.map(s => s.value).sort()).toEqual([...allowed].sort());
  });

  it('counts a synced Booking.com booking under Booking.com, not Other', () => {
    const totals = getRevenueBySource([
      { id: '1', property_id: 'p', source: 'api_sync', platform: 'booking_com', amount: 100, date: '2026-12-01' } as RevenueEntry,
    ]);
    expect(totals).toMatchObject({ booking_com: 100, other: 0 });
  });
});
