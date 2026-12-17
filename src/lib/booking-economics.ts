/**
 * Unit economics per booking and per property.
 *
 * Only fields that exist on a revenue row are used. The revenue table has no
 * cleaning fee, tax or processing fee column, so those stay null ("—" in the
 * UI) rather than being guessed. Cost allocation is an estimate: cleaning and
 * supplies expenses of a calendar month are spread over that month's booked
 * nights for the property.
 */
import { isBankDeposit } from './payout-reconciliation';
import { csvAmountCell, csvCell } from './depreciation-export';

/** Expense categories spread over booked nights. Ids come from expense-categories.ts. */
export const ALLOCATED_CATEGORIES: readonly string[] = ['cleaning', 'supplies'];

export interface BookingRevenueRow {
  id: string;
  property_id: string;
  platform?: string | null;
  source?: string | null;
  guest_name?: string | null;
  confirmation_code?: string | null;
  amount?: number | null;
  payout_amount?: number | null;
  platform_fee?: number | null;
  check_in?: string | null;
  check_out?: string | null;
  nights?: number | null;
  notes?: string | null;
}

export interface BookingExpenseRow {
  property_id: string;
  category?: string | null;
  amount: number;
  date: string;
}

export interface BookingEconomics {
  id: string;
  propertyId: string;
  platform: string;
  guestName: string | null;
  confirmationCode: string | null;
  checkIn: string | null;
  checkOut: string | null;
  /** Null when the row has no usable stay dates or night count. */
  nights: number | null;
  grossRent: number;
  /** No column for it on revenue, always null. */
  cleaningFeeCollected: number | null;
  platformFee: number | null;
  /** No column for it on revenue, always null. */
  processingFee: number | null;
  /** Recorded payout, else gross minus a recorded platform fee, else null. */
  netPayout: number | null;
  /** Estimated cleaning and supplies cost (nights x that month's per-night cost). */
  allocatedCosts: number | null;
  netProfit: number | null;
  profitPerNight: number | null;
}

export interface UnallocatedCost {
  propertyId: string;
  /** YYYY-MM */
  month: string;
  amount: number;
}

export interface PropertySummary {
  propertyId: string;
  bookings: number;
  bookedNights: number;
  grossRent: number;
  adr: number | null;
  /** 0 to 1, capped at 1. */
  occupancy: number;
  revPar: number;
  avgNetProfitPerBooking: number | null;
  avgNetProfitPerNight: number | null;
  /** Bookings in range with no stay dates, left out of the figures above. */
  undatedBookings: number;
  /** Bookings in range whose net profit could not be worked out. */
  bookingsWithoutProfit: number;
}

export interface BookingEconomicsResult {
  bookings: BookingEconomics[];
  summaries: PropertySummary[];
  /** Cleaning and supplies cost in months where the property had no booked nights. */
  unallocated: UnallocatedCost[];
  daysInRange: number;
}

const DAY_MS = 86_400_000;
const MAX_STAY_NIGHTS = 366;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseYMD(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(t) ? t : null;
}

function monthKey(t: number): string {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function ymd(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/** Stay dates and night count for a row, or null when they cannot be worked out. */
export function stayOf(row: Pick<BookingRevenueRow, 'check_in' | 'check_out' | 'nights'>): { start: number; nights: number } | null {
  const start = parseYMD(row.check_in);
  if (start == null) return null;
  // A stay longer than a year is bad data (or not a booking); leave it out rather than spread it.
  const end = parseYMD(row.check_out);
  if (end != null && end > start) {
    const nights = Math.round((end - start) / DAY_MS);
    return nights <= MAX_STAY_NIGHTS ? { start, nights } : null;
  }
  const n = Number(row.nights);
  if (Number.isFinite(n) && n > 0 && n <= MAX_STAY_NIGHTS) return { start, nights: Math.round(n) };
  return null;
}

/** Booked nights per calendar month (YYYY-MM) for a stay. A night belongs to the day it starts. */
export function nightsByMonth(start: number, nights: number): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < nights; i++) {
    const key = monthKey(start + i * DAY_MS);
    out.set(key, (out.get(key) || 0) + 1);
  }
  return out;
}

function netPayoutOf(row: BookingRevenueRow): number | null {
  if (row.payout_amount != null && Number.isFinite(Number(row.payout_amount))) return Number(row.payout_amount);
  if (row.platform_fee != null && Number.isFinite(Number(row.platform_fee))) {
    return (Number(row.amount) || 0) - Number(row.platform_fee);
  }
  return null;
}

export interface EconomicsOptions {
  /** Inclusive range, YYYY-MM-DD. Bookings are included by check-in date. */
  rangeStart: string;
  rangeEnd: string;
  /** Limit the output to one property. Costs are still allocated from all data. */
  propertyId?: string;
}

export function computeBookingEconomics(
  revenue: BookingRevenueRow[],
  expenses: BookingExpenseRow[],
  options: EconomicsOptions
): BookingEconomicsResult {
  const rangeStart = parseYMD(options.rangeStart);
  const rangeEnd = parseYMD(options.rangeEnd);
  if (rangeStart == null || rangeEnd == null || rangeEnd < rangeStart) {
    return { bookings: [], summaries: [], unallocated: [], daysInRange: 0 };
  }
  const daysInRange = Math.round((rangeEnd - rangeStart) / DAY_MS) + 1;

  // Bank deposits are the same income paid out, not bookings.
  const rows = revenue.filter(r => !isBankDeposit(r));

  // Booked nights per property and month, from every booking so the per-night rate is stable.
  const stays = new Map<string, { start: number; nights: number } | null>();
  const nightsPerPropMonth = new Map<string, number>();
  for (const row of rows) {
    const stay = stayOf(row);
    stays.set(row.id, stay);
    if (!stay) continue;
    for (const [month, n] of nightsByMonth(stay.start, stay.nights)) {
      const key = `${row.property_id}|${month}`;
      nightsPerPropMonth.set(key, (nightsPerPropMonth.get(key) || 0) + n);
    }
  }

  const costPerPropMonth = new Map<string, number>();
  for (const e of expenses) {
    if (!ALLOCATED_CATEGORIES.includes(e.category ?? '')) continue;
    if (!/^\d{4}-\d{2}/.test(e.date || '')) continue;
    const key = `${e.property_id}|${e.date.slice(0, 7)}`;
    costPerPropMonth.set(key, (costPerPropMonth.get(key) || 0) + (Number(e.amount) || 0));
  }

  const rangeMonths = new Set<string>();
  const first = new Date(rangeStart);
  for (let y = first.getUTCFullYear(), m = first.getUTCMonth(); Date.UTC(y, m, 1) <= rangeEnd; m++) {
    rangeMonths.add(monthKey(Date.UTC(y, m, 1)));
  }

  const unallocated: UnallocatedCost[] = [];
  for (const [key, amount] of costPerPropMonth) {
    if (nightsPerPropMonth.has(key)) continue;
    const [propertyId, month] = key.split('|');
    if (!rangeMonths.has(month)) continue;
    if (options.propertyId && propertyId !== options.propertyId) continue;
    if (round2(amount) === 0) continue;
    unallocated.push({ propertyId, month, amount: round2(amount) });
  }
  unallocated.sort((a, b) => a.month.localeCompare(b.month) || a.propertyId.localeCompare(b.propertyId));

  const bookings: BookingEconomics[] = [];
  for (const row of rows) {
    if (options.propertyId && row.property_id !== options.propertyId) continue;
    const checkInT = parseYMD(row.check_in);
    if (checkInT == null || checkInT < rangeStart || checkInT > rangeEnd) continue;

    const stay = stays.get(row.id) ?? null;
    const grossRent = Number(row.amount) || 0;
    const netPayout = netPayoutOf(row);
    let allocated: number | null = null;
    if (stay) {
      allocated = 0;
      for (const [month, n] of nightsByMonth(stay.start, stay.nights)) {
        const key = `${row.property_id}|${month}`;
        const cost = costPerPropMonth.get(key) || 0;
        const monthNights = nightsPerPropMonth.get(key) || 0;
        if (monthNights > 0) allocated += (cost / monthNights) * n;
      }
      allocated = round2(allocated);
    }
    const netProfit = netPayout != null && allocated != null ? round2(netPayout - allocated) : null;
    bookings.push({
      id: row.id,
      propertyId: row.property_id,
      platform: row.platform || row.source || 'other',
      guestName: row.guest_name || null,
      confirmationCode: row.confirmation_code || null,
      checkIn: row.check_in ? row.check_in.slice(0, 10) : null,
      checkOut: stay ? ymd(stay.start + stay.nights * DAY_MS) : row.check_out ? row.check_out.slice(0, 10) : null,
      nights: stay ? stay.nights : null,
      grossRent: round2(grossRent),
      cleaningFeeCollected: null,
      platformFee: row.platform_fee != null && Number.isFinite(Number(row.platform_fee)) ? round2(Number(row.platform_fee)) : null,
      processingFee: null,
      netPayout: netPayout != null ? round2(netPayout) : null,
      allocatedCosts: allocated,
      netProfit,
      profitPerNight: netProfit != null && stay ? round2(netProfit / stay.nights) : null,
    });
  }
  bookings.sort((a, b) => (b.checkIn || '').localeCompare(a.checkIn || ''));

  const byProperty = new Map<string, BookingEconomics[]>();
  for (const b of bookings) {
    const list = byProperty.get(b.propertyId) || [];
    list.push(b);
    byProperty.set(b.propertyId, list);
  }
  const summaries: PropertySummary[] = [...byProperty.entries()].map(([propertyId, list]) => {
    const dated = list.filter(b => b.nights != null);
    const bookedNights = dated.reduce((s, b) => s + (b.nights || 0), 0);
    const grossRent = dated.reduce((s, b) => s + b.grossRent, 0);
    const withProfit = list.filter(b => b.netProfit != null);
    const profitTotal = withProfit.reduce((s, b) => s + (b.netProfit || 0), 0);
    const profitNights = withProfit.reduce((s, b) => s + (b.nights || 0), 0);
    return {
      propertyId,
      bookings: list.length,
      bookedNights,
      grossRent: round2(grossRent),
      adr: bookedNights > 0 ? round2(grossRent / bookedNights) : null,
      occupancy: Math.min(1, bookedNights / daysInRange),
      revPar: round2(grossRent / daysInRange),
      avgNetProfitPerBooking: withProfit.length > 0 ? round2(profitTotal / withProfit.length) : null,
      avgNetProfitPerNight: profitNights > 0 ? round2(profitTotal / profitNights) : null,
      undatedBookings: list.length - dated.length,
      bookingsWithoutProfit: list.length - withProfit.length,
    };
  });

  return { bookings, summaries, unallocated, daysInRange };
}

const MONEY_COLUMNS = ['grossRent', 'cleaningFeeCollected', 'platformFee', 'processingFee', 'netPayout', 'allocatedCosts', 'netProfit', 'profitPerNight'] as const;

/** CSV of the bookings table. Missing values are left empty. */
export function bookingEconomicsCsv(
  bookings: BookingEconomics[],
  propertyNames: Record<string, string>
): string {
  const header = ['Property', 'Platform', 'Guest', 'Confirmation', 'Check-in', 'Check-out', 'Nights', 'Gross rent', 'Cleaning fee collected', 'Platform fee', 'Processing fee', 'Net payout', 'Allocated costs (estimate)', 'Net profit', 'Profit per night'];
  const lines = [header.map(h => csvCell(h)).join(',')];
  for (const b of bookings) {
    lines.push([
      csvCell(propertyNames[b.propertyId] || 'Unknown'),
      csvCell(b.platform),
      csvCell(b.guestName),
      csvCell(b.confirmationCode),
      csvCell(b.checkIn),
      csvCell(b.checkOut),
      csvCell(b.nights),
      ...MONEY_COLUMNS.map(k => csvAmountCell(b[k])),
    ].join(','));
  }
  return lines.join('\n');
}
