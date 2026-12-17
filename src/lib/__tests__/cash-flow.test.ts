import { describe, expect, it } from "vitest";
import {
  addDays,
  buildCashFlowForecast,
  expectedPayoutDate,
  projectRecurring,
  upcomingBills,
  upcomingInflows,
  type CashFlowExpenseRow,
  type CashFlowRevenueRow,
} from "../cash-flow";

const TODAY = "2026-12-17";
const END = addDays(TODAY, 89);

function expense(id: string, date: string, amount: number, extra: Partial<CashFlowExpenseRow> = {}): CashFlowExpenseRow {
  return { id, propertyId: "p1", category: "subscription", vendor: "Lock Co", amount, date, status: "paid", ...extra };
}

describe("payout timing", () => {
  it("uses the payout date when there is one", () => {
    expect(expectedPayoutDate({ payoutDate: "2027-01-05", checkIn: "2026-12-30", date: "2026-12-30" }))
      .toEqual({ date: "2027-01-05", basis: "payout_date" });
  });

  it("falls back to check-in, then to the row date", () => {
    expect(expectedPayoutDate({ checkIn: "2026-12-30" })).toEqual({ date: "2026-12-30", basis: "check_in" });
    expect(expectedPayoutDate({ date: "2026-12-31" })).toEqual({ date: "2026-12-31", basis: "check_in" });
    expect(expectedPayoutDate({})).toBeNull();
  });

  it("adds a platform lag only when one is supplied", () => {
    const row = { checkIn: "2026-12-30", platform: "airbnb" };
    expect(expectedPayoutDate(row)?.date).toBe("2026-12-30");
    expect(expectedPayoutDate(row, { airbnb: 1 })?.date).toBe("2026-12-31");
    expect(expectedPayoutDate(row, { vrbo: 5 })?.date).toBe("2026-12-30");
  });

  it("keeps only future rows inside the window, uses net payout, and skips bank deposits", () => {
    const rows: CashFlowRevenueRow[] = [
      { id: "past", propertyId: "p1", checkIn: "2026-12-01", amount: 500 },
      { id: "today", propertyId: "p1", checkIn: TODAY, amount: 100, platformFee: 10 },
      { id: "paid-later", propertyId: "p1", checkIn: "2026-12-01", payoutDate: "2026-12-20", amount: 400, payoutAmount: 380 },
      { id: "far", propertyId: "p1", checkIn: addDays(TODAY, 120), amount: 900 },
      { id: "last-day", propertyId: "p1", checkIn: END, amount: 50 },
      { id: "deposit", propertyId: "p1", checkIn: "2026-12-25", amount: 700, notes: "Imported from Plaid (abc)" },
      { id: "zero", propertyId: "p1", checkIn: "2026-12-25", amount: 0 },
    ];
    const inflows = upcomingInflows(rows, TODAY, END);
    expect(inflows.map(i => [i.id, i.date, i.amount])).toEqual([
      ["today", TODAY, 90],
      ["paid-later", "2026-12-20", 380],
      ["last-day", END, 50],
    ]);
  });
});

describe("bills", () => {
  it("lists unpaid bills by due date, moves overdue bills to today, and counts undated ones", () => {
    const rows: CashFlowExpenseRow[] = [
      expense("a", "2026-12-01", 120, { status: "pending", dueDate: "2026-12-30" }),
      expense("b", "2026-11-01", 80, { status: "overdue", dueDate: "2026-12-01" }),
      expense("c", "2026-12-01", 60, { status: "paid", dueDate: "2026-12-30" }),
      expense("d", "2026-12-01", 40, { status: "pending", dueDate: null }),
      expense("e", "2026-12-01", 30, { status: "pending", dueDate: addDays(TODAY, 200) }),
      expense("f", "2026-12-01", 25, { status: "pending", dueDate: "2026-12-30", category: "mortgage_interest" }),
    ];
    const { bills, undated } = upcomingBills(rows, TODAY, END);
    expect(bills.map(b => [b.id, b.date, b.overdue])).toEqual([
      ["b", TODAY, true],
      ["a", "2026-12-30", false],
    ]);
    expect(undated).toEqual({ count: 1, total: 40 });
  });
});

describe("recurring detection", () => {
  const history = (amounts: number[], day = 10): CashFlowExpenseRow[] =>
    amounts.map((amount, i) => expense(`h${i}`, `2026-${String(11 - i).padStart(2, "0")}-${String(day).padStart(2, "0")}`, amount));

  it("detects a vendor and category seen in 4 of 4 months and projects the median amount on the same day", () => {
    const out = projectRecurring(history([100, 104, 98, 102]), TODAY, END);
    // Dec 10 has passed, so the first projection is Jan 10.
    expect(out.map(r => [r.date, r.amount])).toEqual([
      ["2027-01-10", 101],
      ["2027-02-10", 101],
      ["2027-03-10", 101],
    ]);
  });

  it("detects a series seen in 3 of the last 4 months", () => {
    const rows = [
      expense("a", "2026-11-05", 50),
      expense("b", "2026-10-05", 52),
      expense("c", "2026-08-05", 51),
    ];
    expect(projectRecurring(rows, TODAY, END).length).toBeGreaterThan(0);
  });

  it("does not flag a series seen in only 2 of the last 4 months", () => {
    const rows = [expense("a", "2026-11-05", 50), expense("b", "2026-10-05", 50)];
    expect(projectRecurring(rows, TODAY, END)).toEqual([]);
  });

  it("does not flag amounts that vary by more than 15%", () => {
    expect(projectRecurring(history([100, 140, 100, 100]), TODAY, END)).toEqual([]);
  });

  it("accepts amounts exactly inside the 15% tolerance", () => {
    expect(projectRecurring(history([100, 85, 100, 100]), TODAY, END).length).toBeGreaterThan(0);
  });

  it("ignores rows older than 4 months, rows with no vendor, and a different category", () => {
    const rows = [
      expense("a", "2026-11-05", 50),
      expense("b", "2026-10-05", 50),
      expense("old", "2026-07-05", 50), // 5 months back, outside the window
      expense("nov", "2026-11-05", 50, { vendor: null }),
      expense("oct", "2026-10-05", 50, { vendor: null }),
      expense("sep", "2026-09-05", 50, { category: "utility" }),
    ];
    expect(projectRecurring(rows, TODAY, END)).toEqual([]);
  });

  it("does not project a month that already has the expense", () => {
    const rows = [
      ...history([100, 100, 100, 100]),
      expense("jan", "2027-01-08", 100, { status: "pending", dueDate: "2027-01-12" }),
    ];
    const dates = projectRecurring(rows, TODAY, END).map(r => r.date);
    expect(dates).toEqual(["2027-02-10", "2027-03-10"]);
  });

  it("clamps the day to the length of a short month", () => {
    const out = projectRecurring(history([100, 100, 100, 100], 31), TODAY, END);
    expect(out.map(r => r.date)).toContain("2027-02-28");
  });
});

describe("forecast", () => {
  const revenue: CashFlowRevenueRow[] = [
    { id: "r1", propertyId: "p1", checkIn: "2026-12-19", amount: 1000, platformFee: 100 },
    { id: "r2", propertyId: "p1", checkIn: "2027-01-02", payoutDate: "2027-01-05", amount: 500 },
  ];
  const expenses: CashFlowExpenseRow[] = [
    expense("b1", "2026-12-10", 400, { status: "pending", dueDate: "2026-12-18", vendor: "Utility Co", category: "utility" }),
    expense("b2", "2026-12-10", 700, { status: "pending", dueDate: "2027-01-03", vendor: "Plumber", category: "maintenance" }),
  ];

  it("starts at 0 and reports net change when there is no bank balance", () => {
    const f = buildCashFlowForecast(revenue, expenses, TODAY);
    expect(f.hasBalance).toBe(false);
    expect(f.startingBalance).toBe(0);
    expect(f.days).toHaveLength(90);
    expect(f.days[0].date).toBe(TODAY);
    expect(f.days[89].date).toBe(END);
  });

  it("keeps a daily running total", () => {
    const f = buildCashFlowForecast(revenue, expenses, TODAY);
    const at = (date: string) => f.days.find(d => d.date === date)!.total;
    expect(at(TODAY)).toBe(0);
    expect(at("2026-12-18")).toBe(-400);
    expect(at("2026-12-19")).toBe(500);
    expect(at("2027-01-03")).toBe(-200);
    expect(at("2027-01-05")).toBe(300);
    expect(f.endingTotal).toBe(300);
    expect(f.totalInflow).toBe(1400);
    expect(f.totalOutflow).toBe(1100);
    expect(f.net).toBe(300);
  });

  it("starts from a bank balance when one is given", () => {
    const f = buildCashFlowForecast(revenue, expenses, TODAY, { startingBalance: 1000 });
    expect(f.hasBalance).toBe(true);
    expect(f.days[0].total).toBe(1000);
    expect(f.endingTotal).toBe(1300);
    expect(f.lowest).toEqual({ date: "2026-12-18", amount: 600 });
  });

  it("finds the lowest projected point and its first date", () => {
    const f = buildCashFlowForecast(revenue, expenses, TODAY);
    expect(f.lowest).toEqual({ date: "2026-12-18", amount: -400 });
    // The total stays at -400 for one day, then rises; the earliest date wins a tie.
    const flat = buildCashFlowForecast([], [], TODAY);
    expect(flat.lowest).toEqual({ date: TODAY, amount: 0 });
  });

  it("groups days into 13 weekly buckets starting today, the last one short", () => {
    const f = buildCashFlowForecast(revenue, expenses, TODAY);
    expect(f.weeks).toHaveLength(13);
    expect(f.weeks[0]).toMatchObject({ start: TODAY, end: "2026-12-23", inflow: 900, outflow: 400, net: 500, endingTotal: 500 });
    expect(f.weeks[1]).toMatchObject({ start: "2026-12-24", end: "2026-12-30" });
    expect(f.weeks[12].end).toBe(END);
    expect(f.weeks[12].start).toBe(addDays(TODAY, 84));
    expect(f.weeks.reduce((s, w) => s + w.net, 0)).toBeCloseTo(f.net, 2);
    expect(f.weeks[12].endingTotal).toBe(f.endingTotal);
  });

  it("includes projected recurring expenses in outflows", () => {
    const rec = [11, 10, 9, 8].map((m, i) =>
      expense(`rec${i}`, `2026-${String(m).padStart(2, "0")}-15`, 60, { vendor: "Streaming", category: "subscription" }));
    const f = buildCashFlowForecast([], rec, TODAY);
    expect(f.recurring.map(r => r.date)).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"]);
    expect(f.totalOutflow).toBe(180);
  });
});
