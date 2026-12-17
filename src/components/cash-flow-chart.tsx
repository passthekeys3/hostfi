"use client";

import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from "recharts";
import type { CashFlowDay } from "@/lib/cash-flow";
import { formatCurrency } from "@/lib/utils";

function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

function fmt(n: number) {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  return (n < 0 ? "-$" : "$") + abs;
}

/** Daily running total for the forecast window. */
export function CashFlowChart({ days, seriesLabel }: { days: CashFlowDay[]; seriesLabel: string }) {
  return (
    <div className="h-[280px]" style={{ minHeight: 200 }}>
      <ResponsiveContainer width="100%" height="100%" minHeight={200}>
        <AreaChart data={days}>
          <defs>
            <linearGradient id="cashFlowGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14B8A6" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#14B8A6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" strokeOpacity={0.8} vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} stroke="#6b7280" fontSize={11} fontWeight={500} tickLine={false} axisLine={false} dy={8} minTickGap={32} />
          <YAxis stroke="#6b7280" fontSize={11} fontWeight={500} tickFormatter={fmt} tickLine={false} axisLine={false} dx={-8} />
          <ReferenceLine y={0} stroke="#9ca3af" strokeDasharray="4 4" />
          <Tooltip
            contentStyle={{ backgroundColor: "#ffffff", border: "1px solid #e5e7eb", borderRadius: "12px", color: "#111827", padding: "12px 16px", fontSize: "13px" }}
            labelStyle={{ color: "#6b7280", fontSize: "11px", fontWeight: 500, marginBottom: "4px" }}
            labelFormatter={(label) => String(label)}
            formatter={(value) => [formatCurrency(Number(value)), seriesLabel]}
          />
          <Area type="stepAfter" dataKey="total" stroke="#14B8A6" strokeWidth={2.5} fill="url(#cashFlowGrad)" animationDuration={800} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
