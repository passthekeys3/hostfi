import { describe, it, expect } from "vitest";
import { computeBookingEconomics, bookingEconomicsCsv, stayOf, type BookingRevenueRow } from "../booking-economics";

const range = { rangeStart: "2026-01-01", rangeEnd: "2026-12-31" };
const booking = (o: Partial<BookingRevenueRow> & { id: string }): BookingRevenueRow => ({
  property_id: "p1", platform: "airbnb", amount: 1000, payout_amount: 900, platform_fee: 100,
  check_in: "2026-03-10", check_out: "2026-03-15", ...o,
});

describe("computeBookingEconomics", () => {
  it("spreads a month's cleaning and supplies cost over its booked nights, split across a month boundary", () => {
    // Jan 30 -> Feb 3: nights Jan 30, Jan 31 (Jan) and Feb 1, Feb 2 (Feb)
    const revenue = [
      booking({ id: "a", check_in: "2026-01-30", check_out: "2026-02-03", amount: 400, payout_amount: 360 }),
      booking({ id: "b", check_in: "2026-01-10", check_out: "2026-01-12", amount: 200, payout_amount: 180 }),
    ];
    const expenses = [
      { property_id: "p1", category: "cleaning", amount: 40, date: "2026-01-15" }, // Jan: 4 nights -> 10/night
      { property_id: "p1", category: "supplies", amount: 20, date: "2026-02-05" }, // Feb: 2 nights -> 10/night
      { property_id: "p1", category: "utility", amount: 999, date: "2026-01-15" }, // not allocated
    ];
    const res = computeBookingEconomics(revenue, expenses, range);
    const a = res.bookings.find(b => b.id === "a")!;
    const b = res.bookings.find(x => x.id === "b")!;
    expect(a.nights).toBe(4);
    expect(a.allocatedCosts).toBe(40); // 2 x 10 + 2 x 10
    expect(a.netProfit).toBe(320);
    expect(a.profitPerNight).toBe(80);
    expect(b.allocatedCosts).toBe(20);
    expect(res.unallocated).toEqual([]);
  });

  it("reports cost in a month with no booked nights as unallocated", () => {
    const res = computeBookingEconomics(
      [booking({ id: "a" })],
      [
        { property_id: "p1", category: "cleaning", amount: 30, date: "2026-03-20" },
        { property_id: "p1", category: "cleaning", amount: 55.5, date: "2026-06-02" },
      ],
      range
    );
    expect(res.bookings[0].allocatedCosts).toBe(30);
    expect(res.unallocated).toEqual([{ propertyId: "p1", month: "2026-06", amount: 55.5 }]);
  });

  it("caps occupancy at 100% and computes ADR and RevPAR", () => {
    const res = computeBookingEconomics(
      [
        booking({ id: "a", check_in: "2026-03-01", check_out: "2026-03-08", amount: 700, payout_amount: 700 }),
        booking({ id: "b", check_in: "2026-03-02", check_out: "2026-03-09", amount: 700, payout_amount: 700 }),
      ],
      [],
      { rangeStart: "2026-03-01", rangeEnd: "2026-03-10" }
    );
    const s = res.summaries[0];
    expect(res.daysInRange).toBe(10);
    expect(s.bookedNights).toBe(14);
    expect(s.occupancy).toBe(1);
    expect(s.adr).toBe(100);
    expect(s.revPar).toBe(140);
  });

  it("excludes bank deposit rows", () => {
    const res = computeBookingEconomics(
      [booking({ id: "a" }), booking({ id: "dep", notes: "Imported from Plaid: deposit", amount: 5000 })],
      [],
      range
    );
    expect(res.bookings.map(b => b.id)).toEqual(["a"]);
    expect(res.summaries[0].grossRent).toBe(1000);
  });

  it("leaves missing fees empty instead of guessing", () => {
    const res = computeBookingEconomics(
      [
        booking({ id: "noPayoutNoFee", payout_amount: null, platform_fee: null }),
        booking({ id: "feeOnly", payout_amount: null, platform_fee: 50, check_in: "2026-04-01", check_out: "2026-04-03" }),
        booking({ id: "noDates", check_in: "2026-05-01", check_out: null, nights: null }),
      ],
      [],
      range
    );
    const byId = Object.fromEntries(res.bookings.map(b => [b.id, b]));
    expect(byId.noPayoutNoFee.netPayout).toBeNull();
    expect(byId.noPayoutNoFee.netProfit).toBeNull();
    expect(byId.noPayoutNoFee.cleaningFeeCollected).toBeNull();
    expect(byId.noPayoutNoFee.processingFee).toBeNull();
    expect(byId.feeOnly.netPayout).toBe(950);
    expect(byId.noDates.nights).toBeNull();
    expect(byId.noDates.netProfit).toBeNull();
    const s = res.summaries[0];
    expect(s.undatedBookings).toBe(1);
    expect(s.bookingsWithoutProfit).toBe(2);
    expect(s.avgNetProfitPerBooking).toBe(950);
  });

  it("uses the night count when check-out is missing and filters by range and property", () => {
    const res = computeBookingEconomics(
      [
        booking({ id: "a", check_out: null, nights: 3 }),
        booking({ id: "old", check_in: "2025-01-01", check_out: "2025-01-03" }),
        booking({ id: "other", property_id: "p2" }),
      ],
      [],
      { ...range, propertyId: "p1" }
    );
    expect(res.bookings.map(b => b.id)).toEqual(["a"]);
    expect(res.bookings[0].nights).toBe(3);
    expect(res.bookings[0].checkOut).toBe("2026-03-13");
  });

  it("writes a CSV with empty cells for missing values", () => {
    const res = computeBookingEconomics([booking({ id: "a", payout_amount: null, platform_fee: null })], [], range);
    const csv = bookingEconomicsCsv(res.bookings, { p1: "Beach" });
    const [header, row] = csv.split("\n");
    expect(header).toContain("Allocated costs (estimate)");
    expect(row.startsWith('"Beach","airbnb"')).toBe(true);
    expect(row).toContain('""');
  });
});

describe('stayOf sanity limit', () => {
  it('ignores stays longer than a year', () => {
    expect(stayOf({ check_in: '2026-01-01', check_out: '2028-01-01', nights: null })).toBeNull();
    expect(stayOf({ check_in: '2026-01-01', check_out: null, nights: 5000 })).toBeNull();
    expect(stayOf({ check_in: '2026-01-01', check_out: '2026-01-04', nights: null })).toEqual({ start: Date.UTC(2026, 0, 1), nights: 3 });
  });
});
