"use client";

import { useMemo, useState } from "react";
import { Download, Wallet } from "lucide-react";
import { StatCard } from "@/components/stat-card";
import { formatCurrency, todayDateInput } from "@/lib/utils";
import { downloadFile } from "@/lib/tax-export";
import {
  bookingEconomicsCsv,
  computeBookingEconomics,
  type BookingEconomics,
} from "@/lib/booking-economics";
import type { Property, Expense, RevenueEntry } from "@/lib/data/data-provider";

type SortKey = "checkIn" | "property" | "nights" | "grossRent" | "netPayout" | "allocatedCosts" | "netProfit" | "profitPerNight";

const selectClass = "w-full sm:w-auto bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 min-h-[44px] transition-all duration-200";

const money = (v: number | null) => (v == null ? "—" : (v < 0 ? "-" : "") + formatCurrency(Math.abs(v)));

function rangeFor(months: number): { rangeStart: string; rangeEnd: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - months, now.getDate() + 1);
  return { rangeStart: todayDateInput(start), rangeEnd: todayDateInput(now) };
}

export function BookingEconomicsView({
  properties,
  expenses,
  revenue,
}: {
  properties: Property[];
  expenses: Expense[];
  revenue: RevenueEntry[];
}) {
  const [months, setMonths] = useState("12");
  const [propertyId, setPropertyId] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("checkIn");
  const [sortDesc, setSortDesc] = useState(true);

  const names = useMemo(() => Object.fromEntries(properties.map(p => [p.id, p.name])), [properties]);

  const result = useMemo(
    () =>
      computeBookingEconomics(revenue, expenses, {
        ...rangeFor(parseInt(months)),
        propertyId: propertyId === "all" ? undefined : propertyId,
      }),
    [revenue, expenses, months, propertyId]
  );

  const sorted = useMemo(() => {
    const value = (b: BookingEconomics): string | number | null =>
      sortKey === "property" ? names[b.propertyId] || "" : sortKey === "checkIn" ? b.checkIn : b[sortKey];
    return [...result.bookings].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1; // missing values always last
      if (bv == null) return -1;
      const cmp = typeof av === "string" ? av.localeCompare(String(bv)) : av - Number(bv);
      return sortDesc ? -cmp : cmp;
    });
  }, [result.bookings, sortKey, sortDesc, names]);

  const unallocatedTotal = result.unallocated.reduce((s, u) => s + u.amount, 0);

  const header = (key: SortKey, label: string, right = true) => (
    <th className={`py-2 pr-3 ${right ? "text-right" : ""}`} aria-sort={sortKey === key ? (sortDesc ? "descending" : "ascending") : "none"}>
      <button
        type="button"
        className="uppercase tracking-wider text-[10px] text-gray-500 hover:text-gray-900"
        onClick={() => {
          if (sortKey === key) setSortDesc(d => !d);
          else { setSortKey(key); setSortDesc(true); }
        }}
      >
        {label}{sortKey === key ? (sortDesc ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row flex-wrap gap-3">
        <select className={selectClass} value={months} onChange={e => setMonths(e.target.value)} aria-label="Date range">
          <option value="3">Last 3 months</option>
          <option value="6">Last 6 months</option>
          <option value="12">Last 12 months</option>
        </select>
        <select className={selectClass} value={propertyId} onChange={e => setPropertyId(e.target.value)} aria-label="Filter by property">
          <option value="all">All properties</option>
          {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>

      <p className="text-xs text-gray-500">
        Allocated costs are an estimate. Cleaning and supplies expenses for each calendar month are spread evenly over that
        property&apos;s booked nights in the month, and each booking gets its nights times that rate. Bookings are listed by check-in
        date. Bank deposits are not bookings and are left out. A dash means the field is not recorded for that booking
        (cleaning fee and processing fee are not stored at all).
      </p>

      {result.summaries.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-gray-100 text-sm text-gray-500">
          No bookings with check-in dates in this range.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {result.summaries.map(s => (
              <div key={s.propertyId} className="bg-white rounded-xl border border-gray-100 p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold text-sm truncate">{names[s.propertyId] || "Unknown property"}</h3>
                  <span className="text-xs text-gray-500">{s.bookings} booking{s.bookings === 1 ? "" : "s"} · {s.bookedNights} nights</span>
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-sm">
                  <div><dt className="text-xs text-gray-500">ADR</dt><dd className="font-semibold">{money(s.adr)}</dd></div>
                  <div><dt className="text-xs text-gray-500">Occupancy</dt><dd className="font-semibold">{(s.occupancy * 100).toFixed(1)}%</dd></div>
                  <div><dt className="text-xs text-gray-500">RevPAR</dt><dd className="font-semibold">{money(s.revPar)}</dd></div>
                  <div><dt className="text-xs text-gray-500">Avg profit / booking</dt><dd className="font-semibold">{money(s.avgNetProfitPerBooking)}</dd></div>
                  <div><dt className="text-xs text-gray-500">Avg profit / night</dt><dd className="font-semibold">{money(s.avgNetProfitPerNight)}</dd></div>
                </dl>
                {(s.undatedBookings > 0 || s.bookingsWithoutProfit > 0) && (
                  <p className="text-xs text-amber-700">
                    {s.bookingsWithoutProfit} booking{s.bookingsWithoutProfit === 1 ? "" : "s"} without a recorded payout or fee
                    {s.undatedBookings > 0 ? `, ${s.undatedBookings} without stay length` : ""} are left out of the averages.
                  </p>
                )}
              </div>
            ))}
          </div>

          {result.unallocated.length > 0 && (
            <StatCard
              title="Unallocated costs"
              value={formatCurrency(unallocatedTotal)}
              subtitle={`Cleaning and supplies in ${result.unallocated.length} month${result.unallocated.length === 1 ? "" : "s"} with no booked nights, not assigned to any booking`}
              icon={Wallet}
              accent="amber"
            />
          )}

          <div className="bg-white rounded-xl border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">Bookings</h3>
              <button
                type="button"
                onClick={() => downloadFile(bookingEconomicsCsv(sorted, names), `hostfi-booking-economics-${todayDateInput()}.csv`, "text/csv")}
                className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-200 rounded-xl hover:bg-gray-50 min-h-[44px]"
              >
                <Download className="w-4 h-4" aria-hidden="true" /> Download CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left border-b border-gray-200">
                    {header("checkIn", "Stay", false)}
                    {header("property", "Property", false)}
                    {header("nights", "Nights")}
                    {header("grossRent", "Gross")}
                    <th className="py-2 pr-3 text-right text-[10px] uppercase tracking-wider text-gray-500">Platform fee</th>
                    {header("netPayout", "Net payout")}
                    {header("allocatedCosts", "Est. costs")}
                    {header("netProfit", "Net profit")}
                    {header("profitPerNight", "Per night")}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map(b => (
                    <tr key={b.id} className="border-b border-gray-50">
                      <td className="py-2 pr-3 whitespace-nowrap">{b.checkIn || "—"}{b.checkOut ? ` → ${b.checkOut}` : ""}</td>
                      <td className="py-2 pr-3">{names[b.propertyId] || "Unknown"}</td>
                      <td className="py-2 pr-3 text-right">{b.nights ?? "—"}</td>
                      <td className="py-2 pr-3 text-right">{money(b.grossRent)}</td>
                      <td className="py-2 pr-3 text-right">{money(b.platformFee)}</td>
                      <td className="py-2 pr-3 text-right">{money(b.netPayout)}</td>
                      <td className="py-2 pr-3 text-right">{money(b.allocatedCosts)}</td>
                      <td className={`py-2 pr-3 text-right font-medium ${b.netProfit != null && b.netProfit < 0 ? "text-rose-600" : ""}`}>{money(b.netProfit)}</td>
                      <td className="py-2 pr-3 text-right">{money(b.profitPerNight)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
