"use client";

import { useMemo } from "react";
import dynamic from "next/dynamic";
import { ArrowDownRight, ArrowUpRight, CalendarClock, TrendingDown, Wallet } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { useDashboardData } from "@/hooks/useDashboardData";
import { buildCashFlowForecast, FORECAST_DAYS } from "@/lib/cash-flow";
import { PLATFORM_LABELS } from "@/lib/types";
import { formatCurrency, formatDate, todayDateInput } from "@/lib/utils";

const CashFlowChart = dynamic(() => import("@/components/cash-flow-chart").then(m => m.CashFlowChart), {
  ssr: false,
  loading: () => <div className="h-64 bg-gray-100 rounded-xl animate-pulse" />,
});

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-2xl p-4 sm:p-6 border border-gray-200 shadow-sm min-w-0">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500 mb-4">{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-gray-500">{children}</p>;
}

export default function CashFlowPage() {
  const { properties, expenses, revenue, loading } = useDashboardData();

  const forecast = useMemo(() => {
    return buildCashFlowForecast(
      revenue.map(r => ({
        id: r.id,
        propertyId: r.property_id,
        platform: r.platform,
        guestName: r.guest_name,
        date: r.date,
        checkIn: r.check_in,
        payoutDate: r.payout_date,
        amount: r.amount,
        payoutAmount: r.payout_amount,
        platformFee: r.platform_fee,
        notes: r.notes,
      })),
      expenses.map(e => ({
        id: e.id,
        propertyId: e.property_id,
        category: e.category,
        vendor: e.vendor,
        description: e.description,
        amount: e.amount,
        date: e.date,
        dueDate: e.due_date,
        status: e.status,
      })),
      todayDateInput(),
    );
  }, [revenue, expenses]);

  const propertyName = useMemo(() => {
    const names = new Map(properties.map(p => [p.id, p.name]));
    return (id: string) => names.get(id) || "Unknown property";
  }, [properties]);

  if (loading) {
    return (
      <div className="space-y-6 sm:space-y-10 animate-pulse">
        <div>
          <div className="h-8 w-36 bg-gray-200 rounded-lg" />
          <div className="h-4 w-64 bg-gray-100 rounded mt-2" />
        </div>
        <div className="bg-white rounded-xl border border-gray-100 p-6 h-72">
          <div className="h-52 bg-gray-50 rounded-lg" />
        </div>
      </div>
    );
  }

  const totalLabel = forecast.hasBalance ? "Projected balance" : "Net change";
  const nothing = forecast.inflows.length === 0 && forecast.bills.length === 0 && forecast.recurring.length === 0;
  const lowestNegative = forecast.lowest.amount < 0;

  return (
    <div className="space-y-6 sm:space-y-10">
      <PageHeader
        title="Cash flow"
        subtitle={`What is expected to come in and go out over the next ${FORECAST_DAYS} days, ${formatDate(forecast.startDate)} to ${formatDate(forecast.endDate)}.`}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
        <StatCard title="Expected in" value={formatCurrency(forecast.totalInflow)} subtitle={`${forecast.inflows.length} upcoming payout${forecast.inflows.length === 1 ? "" : "s"}`} icon={ArrowDownRight} accent="teal" />
        <StatCard title="Expected out" value={formatCurrency(forecast.totalOutflow)} subtitle={`${forecast.bills.length} bill${forecast.bills.length === 1 ? "" : "s"} · ${forecast.recurring.length} recurring`} icon={ArrowUpRight} accent="amber" />
        <StatCard title={forecast.hasBalance ? "Ending balance" : "Net change"} value={formatCurrency(forecast.hasBalance ? forecast.endingTotal : forecast.net)} subtitle={`By ${formatDate(forecast.endDate)}`} icon={Wallet} accent={forecast.net < 0 ? "rose" : "blue"} />
        <StatCard title="Lowest point" value={formatCurrency(forecast.lowest.amount)} subtitle={formatDate(forecast.lowest.date)} icon={TrendingDown} accent={lowestNegative ? "rose" : "teal"} />
      </div>

      {nothing && (
        <div className="text-center py-12 bg-white rounded-2xl border border-gray-100">
          <CalendarClock className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 text-sm">Nothing is scheduled in the next {FORECAST_DAYS} days</p>
          <p className="text-gray-500 text-xs mt-1">Upcoming bookings, unpaid bills with due dates and regular bills will show up here.</p>
        </div>
      )}

      <Card title={forecast.hasBalance ? "Projected balance by day" : "Running net change by day"}>
        <CashFlowChart days={forecast.days} seriesLabel={totalLabel} />
        {!forecast.hasBalance && (
          <p className="text-xs text-gray-500 mt-3">
            HostFi does not have your bank balance, so the line starts at $0 and shows the net change since today.
          </p>
        )}
      </Card>

      <Card title="Week by week">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                <th scope="col" className="py-2 pr-2 font-medium">Week</th>
                <th scope="col" className="py-2 px-2 font-medium text-right">In</th>
                <th scope="col" className="py-2 px-2 font-medium text-right">Out</th>
                <th scope="col" className="py-2 px-2 font-medium text-right">Net</th>
                <th scope="col" className="py-2 pl-2 font-medium text-right">{forecast.hasBalance ? "Ending balance" : "Running net change"}</th>
              </tr>
            </thead>
            <tbody>
              {forecast.weeks.map(week => (
                <tr key={week.start} className="border-b border-gray-50 last:border-0">
                  <td className="py-2 pr-2 whitespace-nowrap">{formatDate(week.start)} to {formatDate(week.end)}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{formatCurrency(week.inflow)}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{formatCurrency(week.outflow)}</td>
                  <td className={`py-2 px-2 text-right tabular-nums ${week.net < 0 ? "text-rose-600" : ""}`}>{formatCurrency(week.net)}</td>
                  <td className={`py-2 pl-2 text-right font-medium tabular-nums ${week.endingTotal < 0 ? "text-rose-600" : ""}`}>{formatCurrency(week.endingTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card title="Expected payouts">
          {forecast.inflows.length === 0 ? (
            <Empty>No upcoming bookings or payouts.</Empty>
          ) : (
            <>
              <ul className="divide-y divide-gray-100">
                {forecast.inflows.map(item => (
                  <li key={item.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 truncate">{item.guestName || PLATFORM_LABELS[item.platform] || item.platform}</p>
                      <p className="text-xs text-gray-500">
                        {formatDate(item.date)} · {propertyName(item.propertyId)} · {item.basis === "payout_date" ? "payout date" : "check-in date"}
                      </p>
                    </div>
                    <span className="font-medium tabular-nums text-emerald-700 shrink-0">{formatCurrency(item.amount)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-gray-500 mt-3">
                Payouts use the payout date when it is recorded, otherwise the check-in date. Past dates are treated as already received.
              </p>
            </>
          )}
        </Card>

        <Card title="Bills due">
          {forecast.bills.length === 0 ? (
            <Empty>No unpaid bills with a due date.</Empty>
          ) : (
            <ul className="divide-y divide-gray-100">
              {forecast.bills.map(item => (
                <li key={item.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 truncate">{item.label}</p>
                    <p className="text-xs text-gray-500">
                      {item.overdue ? <span className="text-rose-600">Overdue, was due {formatDate(item.dueDate)}</span> : <>Due {formatDate(item.dueDate)}</>} · {propertyName(item.propertyId)}
                    </p>
                  </div>
                  <span className="font-medium tabular-nums shrink-0">{formatCurrency(item.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {forecast.undatedBills.count > 0 && (
            <p className="text-xs text-gray-500 mt-3">
              {forecast.undatedBills.count} unpaid bill{forecast.undatedBills.count === 1 ? "" : "s"} ({formatCurrency(forecast.undatedBills.total)}) have no due date and are not in the forecast.
            </p>
          )}
        </Card>

        <Card title="Regular bills projected">
          {forecast.recurring.length === 0 ? (
            <Empty>No recurring expenses found. A vendor counts as recurring when it was billed in at least 3 of the last 4 months for similar amounts.</Empty>
          ) : (
            <>
              <ul className="divide-y divide-gray-100">
                {forecast.recurring.map(item => (
                  <li key={`${item.key}-${item.date}`} className="py-2 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 truncate">{item.label}</p>
                      <p className="text-xs text-gray-500">{formatDate(item.date)} · {propertyName(item.propertyId)}</p>
                    </div>
                    <span className="font-medium tabular-nums shrink-0">{formatCurrency(item.amount)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-gray-500 mt-3">
                Projected from your history: same vendor and category in at least 3 of the last 4 months, amounts within 15%. Each is placed on its usual day of the month at the median amount.
              </p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
