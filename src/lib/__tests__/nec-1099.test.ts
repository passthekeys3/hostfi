import { describe, expect, it } from "vitest";
import { describeLikelyNonVendor, isNecExemptReason, necRollupCsv, necThreshold, rollupVendors, tinLast4OrReject, vendorsMissingW9 } from "../nec-1099";

const payments = [
  { vendor: "Ada Cleaner", amount: 1500, date: "2026-02-01", status: "paid", category: "cleaning" },
  { vendor: "ada cleaner", amount: 500, date: "2026-06-01", status: "paid", category: "cleaning" },
  { vendor: "Handy Pat", amount: 400, date: "2026-03-01", status: "paid", category: "maintenance" },
  { vendor: "  ", amount: 80, date: "2026-03-02", status: "paid", category: "other" },
  { vendor: "Ada Cleaner", amount: 9000, date: "2026-04-01", status: "pending", category: "cleaning" },
  { vendor: "Ada Cleaner", amount: 50, date: "2025-12-01", status: "paid", category: "cleaning" },
];

describe("1099-NEC rollup", () => {
  it("uses the IRS threshold for the year being viewed", () => {
    expect(necThreshold(2025).amount).toBe(600);
    expect(necThreshold(2025).source).toMatch(/\$600/);
    expect(necThreshold(2026).amount).toBe(2000);
    expect(necThreshold(2026).source).toMatch(/\$2,000/);
    expect(necThreshold(2026).source).toMatch(/irs\.gov\/instructions\/i1099mec/);
    expect(necThreshold(2027).amount).toBeNull();
    expect(necThreshold(2027).source).toMatch(/does not estimate/);
  });

  it("rolls paid expenses up by vendor and flags the 2026 threshold", () => {
    const rollup = rollupVendors(payments, [
      { vendorKey: "ada cleaner", w9OnFile: true, tinLast4: "4321" },
    ], 2026);
    expect(rollup.rows).toHaveLength(2);
    expect(rollup.rows[0]).toMatchObject({
      vendorKey: "ada cleaner",
      vendorName: "Ada Cleaner",
      amount: 2000,
      expenseCount: 2,
      w9OnFile: true,
      tinLast4: "4321",
      atOrOverThreshold: true,
    });
    expect(rollup.rows[1]).toMatchObject({
      vendorName: "Handy Pat",
      amount: 400,
      atOrOverThreshold: false,
      w9OnFile: false,
      tinLast4: null,
    });
    expect(rollup.unassignedAmount).toBe(80);
    expect(rollup.unassignedCount).toBe(1);
  });

  it("uses $600 for a 2025 view and does not flag a later year with a guessed amount", () => {
    const prior = rollupVendors([
      { vendor: "Ada Cleaner", amount: 600, date: "2025-01-01", status: "paid", category: "cleaning" },
    ], [], 2025);
    expect(prior.rows[0].atOrOverThreshold).toBe(true);
    const later = rollupVendors([
      { vendor: "Ada Cleaner", amount: 5000, date: "2027-01-01", status: "paid", category: "cleaning" },
    ], [], 2027);
    expect(later.rows[0].atOrOverThreshold).toBeNull();
    expect(later.threshold.amount).toBeNull();
  });

  it("refuses a full TIN and accepts four digits", () => {
    expect(tinLast4OrReject("123456789").ok).toBe(false);
    expect(tinLast4OrReject("12-3456789").ok).toBe(false);
    expect(tinLast4OrReject("6789")).toEqual({ ok: true, last4: "6789" });
    expect(tinLast4OrReject("")).toEqual({ ok: true, last4: null });
  });

  it("exports a filing worksheet without a full TIN column", () => {
    const csv = necRollupCsv(rollupVendors(payments, [
      { vendorKey: "ada cleaner", w9OnFile: true, tinLast4: "4321" },
    ], 2026));
    expect(csv.startsWith("\"This file is a worksheet")).toBe(true);
    expect(csv).toContain("TIN last 4");
    expect(csv).toContain("not a full SSN or EIN");
    expect(csv).not.toMatch(/\d{9}/);
    expect(csv).toContain("\"4321\"");
    expect(csv).toContain("\"2000.00\"");
    expect(csv).not.toContain("9000");
    expect(csv).not.toContain("(no vendor");
  });

  describe("payments that need no 1099-NEC", () => {
    const mixed = [
      { vendor: "First Lakes Bank", amount: 12960, date: "2026-03-01", status: "paid", category: "mortgage_interest" },
      { vendor: "Travis County", amount: 2400, date: "2026-11-01", status: "paid", category: "taxes" },
      { vendor: "Pier & Deck Co", amount: 6400, date: "2026-08-01", status: "paid", category: "improvement" },
      // A vendor with both kinds of payment: only the reportable part counts toward the threshold.
      { vendor: "Lake Mutual", amount: 1500, date: "2026-02-01", status: "paid", category: "insurance" },
      { vendor: "Lake Mutual", amount: 900, date: "2026-05-01", status: "paid", category: "maintenance" },
      { vendor: "Acme Rentals", amount: 3000, date: "2026-06-01", status: "paid", category: "supplies" },
    ];

    it("keeps mortgage interest, taxes and insurance out of the threshold and the W-9 warning", () => {
      const rollup = rollupVendors(mixed, [], 2026);
      const byName = Object.fromEntries(rollup.rows.map(row => [row.vendorName, row]));
      expect(byName["First Lakes Bank"]).toMatchObject({ status: "category_excluded", amount: 0, excludedAmount: 12960, atOrOverThreshold: false, excludedCategories: ["mortgage_interest"] });
      expect(byName["Travis County"]).toMatchObject({ status: "category_excluded", excludedAmount: 2400 });
      expect(byName["Lake Mutual"]).toMatchObject({ status: "reportable", amount: 900, excludedAmount: 1500, atOrOverThreshold: false });
      expect(byName["Pier & Deck Co"]).toMatchObject({ status: "reportable", atOrOverThreshold: true });
      expect(vendorsMissingW9(rollup).map(row => row.vendorName).sort()).toEqual(["Acme Rentals", "Pier & Deck Co"]);
    });

    it("drops a vendor marked as needing no 1099-NEC from the W-9 warning but keeps the dollars", () => {
      const rollup = rollupVendors(mixed, [
        { vendorKey: "acme rentals", w9OnFile: false, tinLast4: null, exemptReason: "corporation" },
      ], 2026);
      const acme = rollup.rows.find(row => row.vendorName === "Acme Rentals");
      expect(acme).toMatchObject({ status: "marked_exempt", exemptReason: "corporation", amount: 3000, atOrOverThreshold: true });
      expect(vendorsMissingW9(rollup).map(row => row.vendorName)).toEqual(["Pier & Deck Co"]);
    });

    it("ignores a stored reason it does not recognize", () => {
      const rollup = rollupVendors(mixed, [
        { vendorKey: "acme rentals", w9OnFile: false, tinLast4: null, exemptReason: "because" as never },
      ], 2026);
      expect(rollup.rows.find(row => row.vendorName === "Acme Rentals")).toMatchObject({ status: "reportable", exemptReason: null });
      expect(isNecExemptReason("government")).toBe(true);
      expect(isNecExemptReason("because")).toBe(false);
    });

    it("lists the status and reason in the CSV", () => {
      const csv = necRollupCsv(rollupVendors(mixed, [
        { vendorKey: "acme rentals", w9OnFile: false, tinLast4: null, exemptReason: "paid_by_card" },
      ], 2026));
      expect(csv).toContain("Reporting status");
      expect(csv).toContain("category not reported on a 1099-NEC");
      expect(csv).toContain("marked: no 1099-NEC needed");
      expect(csv).toContain("Paid by card or PayPal");
      expect(csv).toContain("\"12960.00\"");
    });
  });

  describe("bank-description vendors", () => {
    it("says what raw bank descriptions probably are", () => {
      expect(describeLikelyNonVendor("ACH Electronic CreditGUSTO PAY 123456")?.reason).toBe("payroll");
      expect(describeLikelyNonVendor("AUTOMATIC PAYMENT - THANK")?.reason).toBe("card_payment_or_transfer");
      expect(describeLikelyNonVendor("CD DEPOSIT .INITIAL..")?.reason).toBe("card_payment_or_transfer");
      expect(describeLikelyNonVendor("Online Transfer to Savings")?.reason).toBe("card_payment_or_transfer");
      // Real vendors, including ones paid through Zelle or Venmo, are left alone.
      expect(describeLikelyNonVendor("Ada Cleaner")).toBeNull();
      expect(describeLikelyNonVendor("Zelle payment to Handy Pat")).toBeNull();
      expect(isNecExemptReason("payroll")).toBe(true);
      expect(isNecExemptReason("card_payment_or_transfer")).toBe(true);
    });

    it("keeps each paid expense, newest first, so the host can see what a vendor was paid for", () => {
      const rollup = rollupVendors([
        { id: "a", vendor: "CD DEPOSIT .INITIAL..", amount: 2500, date: "2026-03-01", status: "paid", category: "other", description: "Opening deposit", notes: null },
        { id: "b", vendor: "CD DEPOSIT .INITIAL..", amount: 100, date: "2026-09-01", status: "paid", category: "other", description: null, notes: " memo " },
        { id: "c", vendor: "CD DEPOSIT .INITIAL..", amount: 999, date: "2026-10-01", status: "pending", category: "other" },
      ], [], 2026);
      expect(rollup.rows[0].payments).toEqual([
        { id: "b", date: "2026-09-01", amount: 100, category: "other", description: null, notes: "memo" },
        { id: "a", date: "2026-03-01", amount: 2500, category: "other", description: "Opening deposit", notes: null },
      ]);
    });
  });
});

describe("1099-NEC utility bills", () => {
  it("leaves expenses in the utility category out of the reportable total", () => {
    const rollup = rollupVendors(
      [
        { vendor: "City Power & Light", amount: 2400, date: "2026-03-01", status: "paid", category: "utility" },
        { vendor: "City Power & Light", amount: 300, date: "2026-04-01", status: "paid", category: "utility" },
      ],
      [],
      2026
    );
    expect(rollup.rows[0].status).toBe("category_excluded");
    expect(rollup.rows[0].amount).toBe(0);
    expect(rollup.rows[0].excludedAmount).toBe(2700);
    expect(vendorsMissingW9(rollup)).toEqual([]);
  });
});
