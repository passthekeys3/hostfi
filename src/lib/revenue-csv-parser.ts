import type { RevenueEntry, RevenueSource, Property } from './types';
import { matchPropertyByLabel } from './property-match';

interface ParsedRow {
  [key: string]: string;
}

function parseCSV(text: string): ParsedRow[] {
  const lines = text.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, '').toLowerCase());
  const rows: ParsedRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(',').map(v => v.trim().replace(/^"|"$/g, ''));
    const row: ParsedRow = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] || '';
    });
    rows.push(row);
  }
  return rows;
}

function detectPlatform(headers: string[]): RevenueSource {
  const joined = headers.join(' ').toLowerCase();
  if (joined.includes('confirmation code') || joined.includes('host payout')) return 'airbnb';
  if (joined.includes('reservation id') && joined.includes('vrbo')) return 'vrbo';
  if (joined.includes('booking.com') || joined.includes('booker')) return 'booking_com';
  return 'other';
}

function matchProperty(row: ParsedRow, properties: Property[]): string | null {
  const listing = row['listing'] || row['listing name'] || row['property'] || row['property name'] || '';
  return matchPropertyByLabel(listing, properties);
}

function parseAmount(val: string): number {
  if (!val) return 0;
  return parseFloat(val.replace(/[$,]/g, '')) || 0;
}

/** Reads MM/DD/YYYY, MM/DD/YY or YYYY-MM-DD. Returns '' for a missing or unreadable date. */
export function parseCsvDate(val: string): string {
  const text = (val || '').trim();
  if (!text) return '';
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text.split(/\s+/)[0]);
  if (us) {
    const [, m, d, y] = us;
    const year = y.length === 2 ? `20${y}` : y;
    return `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.substring(0, 10);
  return '';
}

export interface CSVParseResult {
  entries: Partial<RevenueEntry>[];
  errors: string[];
  platform: RevenueSource;
  unmatchedCount: number;
}

export function parseRevenueCSV(text: string, properties: Property[] = []): CSVParseResult {
  const rows = parseCSV(text);
  const errors: string[] = [];

  if (rows.length === 0) {
    return { entries: [], errors: ['No data rows found in CSV'], platform: 'other', unmatchedCount: 0 };
  }

  const headers = Object.keys(rows[0]);
  const platform = detectPlatform(headers);
  let unmatchedCount = 0;

  const entries: Partial<RevenueEntry>[] = rows.map((row, idx) => {
    const amount = parseAmount(row['amount'] || row['gross earnings'] || row['total'] || row['gross amount'] || '0');
    const payout = parseAmount(row['host payout'] || row['payout'] || row['net amount'] || row['net earnings'] || '0');
    const fee = parseAmount(row['host service fee'] || row['service fee'] || row['platform fee'] || '0');
    const propertyId = matchProperty(row, properties);

    if (!propertyId) unmatchedCount++;

    const checkIn = parseCsvDate(row['start date'] || row['check-in'] || row['check in'] || row['arrival'] || '');
    const checkOut = parseCsvDate(row['end date'] || row['check-out'] || row['check out'] || row['departure'] || '');
    const payoutDate = parseCsvDate(row['payout date'] || row['paid date'] || row['payment date'] || '');

    const spanDays = Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000);
    const nights = parseInt(row['nights'] || '0') || (Number.isFinite(spanDays) ? Math.max(1, spanDays) : 1);

    return {
      id: `csv-${Date.now()}-${idx}`,
      user_id: '', // Set by API route with actual auth user
      property_id: propertyId || '',
      platform: platform,
      description: row['type'] || row['description'] || 'Reservation',
      guest_name: row['guest'] || row['guest name'] || row['booker name'] || null,
      amount: amount || (payout + fee),
      payout_amount: payout || (amount - fee),
      platform_fee: fee || (amount - payout),
      check_in: checkIn,
      check_out: checkOut,
      nights,
      payout_date: payoutDate || checkOut,
      confirmation_code: row['confirmation code'] || row['reservation id'] || row['booking id'] || null,
      created_at: new Date().toISOString(),
      source: 'csv_import' as const,
    };
  });

  return { entries, errors, platform, unmatchedCount };
}

export const SAMPLE_CSV = `Date,Type,Confirmation Code,Start Date,End Date,Nights,Guest,Listing,Amount,Host Service Fee,Host Payout,Payout Date
01/03/2026,Reservation,HMTEST01,01/10/2026,01/14/2026,4,Test Guest,Venice Beach Unit,$980.00,$127.40,$852.60,01/15/2026
01/16/2026,Reservation,HMTEST02,01/16/2026,01/23/2026,7,Another Guest,Joshua Tree Cabin,$1360.00,$176.80,$1183.20,01/24/2026`;
