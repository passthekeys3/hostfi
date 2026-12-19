"use client";

import { useState, useMemo } from "react";
import { UpgradeGate } from "@/components/upgrade-gate";
import { 
  FileText, 
  Mail, 
  Printer, 
  TrendingUp, 
  TrendingDown, 
  Minus,
  DollarSign,
  Building2,
  Lightbulb,
  AlertTriangle,
  Calendar,
  ChevronDown,
  Loader2,
} from "lucide-react";
import { recentReportMonths } from "@/lib/data";
import { useDashboardData } from "@/hooks/useDashboardData";
import { getCategoryConfig, isCashExpense } from "@/lib/expense-categories";
import type { MonthlyReportData, PropertySummary, ReportInsight, ReportAnomaly, Expense, Property } from "@/lib/types";
import { cn, formatCurrency, parseDateOnly } from "@/lib/utils";
import { annualSpendProjection } from "@/lib/report-projection";

import { PageHeader } from "@/components/page-header";
// Generate monthly report from real data
function generateMonthlyReport(monthKey: string, allExpenses: Expense[], properties: Property[]): MonthlyReportData | null {
  // Mortgage interest is a tax-only entry (the full payment is the cash), so spend leaves it out.
  const expenses = allExpenses.filter(isCashExpense);
  if (expenses.length === 0 || properties.length === 0) return null;
  
  const [year, month] = monthKey.split('-').map(Number);
  const inMonth = (value: string, y: number, m: number) => {
    const parsed = parseDateOnly(value);
    return parsed != null && parsed.getFullYear() === y && parsed.getMonth() + 1 === m;
  };
  const currentMonthExpenses = expenses.filter(e => inMonth(e.date, year, month));
  
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonthExpenses = expenses.filter(e => inMonth(e.date, prevYear, prevMonth));
  
  const totalSpend = currentMonthExpenses.reduce((s, e) => s + e.amount, 0);
  const prevTotalSpend = prevMonthExpenses.reduce((s, e) => s + e.amount, 0);
  const momChange = prevTotalSpend > 0 ? Math.round(((totalSpend - prevTotalSpend) / prevTotalSpend) * 100) : 0;
  const momDirection: 'up' | 'down' | 'flat' = momChange > 5 ? 'up' : momChange < -5 ? 'down' : 'flat';
  
  const propertySummaries: PropertySummary[] = properties.map(prop => {
    const propExpenses = currentMonthExpenses.filter(e => e.property_id === prop.id);
    const prevPropExpenses = prevMonthExpenses.filter(e => e.property_id === prop.id);
    const propTotal = propExpenses.reduce((s, e) => s + e.amount, 0);
    const prevPropTotal = prevPropExpenses.reduce((s, e) => s + e.amount, 0);
    const propMomChange = prevPropTotal > 0 ? Math.round(((propTotal - prevPropTotal) / prevPropTotal) * 100) : 0;
    
    // Get top category
    const byCategory: Record<string, number> = {};
    propExpenses.forEach(e => { byCategory[e.category] = (byCategory[e.category] || 0) + e.amount; });
    const topCat = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
    
    return {
      property: prop,
      totalSpend: propTotal,
      topCategory: topCat?.[0] || 'none',
      topCategoryAmount: topCat?.[1] || 0,
      momChange: Math.abs(propMomChange),
      momDirection: (propMomChange > 5 ? 'up' : propMomChange < -5 ? 'down' : 'flat') as 'up' | 'down' | 'flat',
    };
  }).filter(s => s.totalSpend > 0);
  
  const insights: ReportInsight[] = [];
  if (momDirection === 'down') {
    insights.push({ type: 'positive', message: `Total spending decreased ${Math.abs(momChange)}% from last month.` });
  } else if (momDirection === 'up') {
    insights.push({ type: 'warning', message: `Total spending increased ${momChange}% from last month.` });
  }
  
  const anomalies: ReportAnomaly[] = [];
  propertySummaries.forEach(s => {
    if (s.momDirection === 'up' && s.momChange > 30) {
      anomalies.push({
        propertyName: s.property.name,
        category: s.topCategory,
        message: `Spending spike of ${s.momChange}% detected`,
        severity: s.momChange > 50 ? 'high' : 'medium',
      });
    }
  });
  
  const projection = annualSpendProjection(expenses, year);
  
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  
  return {
    month: `${monthNames[month - 1]} ${year}`,
    totalSpend,
    momChange: Math.abs(momChange),
    momDirection,
    propertySummaries,
    insights,
    anomalies,
    projectedAnnualSpend: projection.projectedAnnualSpend ?? 0,
    lastYearAnnualSpend: projection.priorYearSpend ?? 0,
    showAnnualProjection: projection.showProjection,
    showYoY: projection.showYoY,
    yoyPercent: projection.yoyPercent,
    hasPriorYear: projection.priorYearSpend != null,
  };
}

function TrendIndicator({ change, direction }: { change: number; direction: 'up' | 'down' | 'flat' }) {
  if (direction === 'flat') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-gray-500">
        <Minus className="w-3 h-3" />
        <span>No change</span>
      </span>
    );
  }
  
  const isUp = direction === 'up';
  return (
    <span className={cn(
      "inline-flex items-center gap-1 text-xs font-medium",
      isUp ? "text-rose-600" : "text-teal-600"
    )}>
      {isUp ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      <span>{Math.abs(change)}% MoM</span>
    </span>
  );
}

function InsightCard({ insight }: { insight: { type: 'positive' | 'warning' | 'negative'; message: string } }) {
  const borderColor = {
    positive: 'border-l-teal-500',
    warning: 'border-l-amber-500',
    negative: 'border-l-rose-500',
  }[insight.type];
  
  const bgColor = {
    positive: 'bg-teal-50/50',
    warning: 'bg-amber-50/50',
    negative: 'bg-rose-50/50',
  }[insight.type];

  return (
    <div className={cn(
      "border-l-4 rounded-r-lg p-4",
      borderColor,
      bgColor
    )}>
      <p className="text-sm text-gray-700 leading-relaxed">{insight.message}</p>
    </div>
  );
}

export default function ReportsPage() {
  const { properties, expenses, loading } = useDashboardData();
  
  // Generate available months from actual expense data
  const months = useMemo(() => {
    if (expenses.length === 0) return recentReportMonths();
    const monthSet = new Set<string>();
    expenses.forEach(e => {
      const date = parseDateOnly(e.date);
      if (!date) return;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      monthSet.add(key);
    });
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return [...monthSet].sort().reverse().slice(0, 12).map(key => {
      const [y, m] = key.split('-').map(Number);
      return { key, label: `${monthNames[m - 1]} ${y}` };
    });
  }, [expenses]);
  
  const [pickedMonth, setSelectedMonth] = useState('');
  // The month list changes once data loads, so fall back to the newest month in
  // the list whenever the picked month isn't in it (or nothing is picked yet).
  const selectedMonth = months.some(m => m.key === pickedMonth) ? pickedMonth : (months[0]?.key || '');

  const report = useMemo(() => {
    if (!selectedMonth) return null;
    return generateMonthlyReport(selectedMonth, expenses, properties);
  }, [selectedMonth, expenses, properties]);

  const handlePrint = () => {
    window.print();
  };

  const [emailState, setEmailState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [emailError, setEmailError] = useState('');
  const handleEmailReport = async () => {
    if (emailState === 'sending') return;
    setEmailState('sending');
    setEmailError('');
    try {
      // Only the month is sent; the server recomputes every number from the database.
      const res = await fetch('/api/email/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'monthly', month: selectedMonth }),
      });
      if (res.ok) {
        setEmailState('sent');
        setTimeout(() => setEmailState('idle'), 4000);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setEmailError(typeof data?.error === 'string' ? data.error : 'Failed to send the report. Please try again.');
      setEmailState('error');
    } catch (error) {
      console.error('Failed to send report email:', error);
      setEmailError('Failed to send the report. Please try again.');
      setEmailState('error');
    }
  };
  const emailLabel = { idle: 'Email report', sending: 'Sending...', sent: 'Sent to your email', error: 'Try again' }[emailState];

  if (loading) {
    return (
      <div className="space-y-8 animate-pulse">
        <div className="h-8 w-48 bg-gray-200 rounded-lg" />
        <div className="h-64 bg-gray-100 rounded-2xl" />
      </div>
    );
  }

  if (!report) {
    return (
      <div className="space-y-8">
        <PageHeader title="Reports" subtitle="Monthly AI-generated financial summaries for your portfolio" />
        <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
          <FileText className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 text-sm">No reports yet. Add properties and expenses to generate reports.</p>
        </div>
      </div>
    );
  }

  return (
    <UpgradeGate feature="reports">
    <div className="space-y-8 sm:space-y-10 print:space-y-6">
      {/* Header */}
      <div className="print:hidden">
      <PageHeader
        title="Reports"
        subtitle="Monthly AI-generated financial summaries for your portfolio"
        actions={
          <>
          {/* Month Selector */}
          <div className="relative">
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="appearance-none w-full sm:w-auto px-4 py-2.5 pr-10 bg-white border border-gray-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 min-h-[44px] transition-all duration-200"
              style={{ boxShadow: '0 1px 2px rgba(0, 0, 0, 0.03)' }}
            >
              {months.map((month) => (
                <option key={month.key} value={month.key}>{month.label}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
          </div>
          
          {/* Print Button */}
          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2.5 bg-white text-foreground font-medium rounded-xl text-sm border border-gray-200 min-h-[44px] transition-all duration-200 hover:bg-gray-100 hover:border-gray-200/80"
            style={{ boxShadow: '0 1px 2px rgba(0, 0, 0, 0.03)' }}
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Print</span>
          </button>
          
          {/* Email Button */}
          <button
            onClick={handleEmailReport}
            disabled={emailState === 'sending'}
            className="flex items-center gap-2 px-4 sm:px-5 py-2.5 bg-gray-900 text-white font-medium rounded-xl text-sm min-h-[44px] transition-colors hover:bg-gray-800 disabled:opacity-60"
          >
            {emailState === 'sending' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            <span className="hidden sm:inline">{emailLabel}</span>
            <span className="sm:hidden">{emailState === 'idle' ? 'Email' : emailLabel}</span>
          </button>
          </>
        }
      />
      {emailState === 'error' && emailError && (
        <p role="alert" className="mt-3 text-sm text-rose-600">{emailError}</p>
      )}
      <span className="sr-only" role="status" aria-live="polite">{emailState === 'sent' ? 'Report sent to your email.' : ''}</span>
      </div>

      {/* Print Header (only visible when printing) */}
      <div className="hidden print:block">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 bg-teal-500 rounded-lg flex items-center justify-center text-lg font-bold text-white">
            P
          </div>
          <div>
            <h1 className="text-2xl font-bold">HostFi monthly report</h1>
            <p className="text-sm text-gray-500">{report.month}</p>
          </div>
        </div>
      </div>

      {/* Summary Card */}
      <div 
        className="bg-white rounded-2xl p-6 sm:p-8 border border-gray-200 print:border print:border-gray-200"
        style={{ boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04), 0 4px 6px rgba(0, 0, 0, 0.02)' }}
      >
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-teal-50 flex items-center justify-center">
            <FileText className="w-5 h-5 text-teal-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{report.month} Summary</h2>
            <p className="text-sm text-muted-foreground">Portfolio overview</p>
          </div>
        </div>

        {/* Total Spend */}
        <div className="mb-8">
          <div className="flex items-baseline gap-3 flex-wrap">
            <span className="text-4xl sm:text-5xl font-bold tracking-tight tabular-nums">
              {formatCurrency(report.totalSpend)}
            </span>
            <TrendIndicator change={report.momChange} direction={report.momDirection} />
          </div>
          <p className="text-sm text-muted-foreground mt-2">Total spend across all properties</p>
        </div>

        {/* Per-Property Breakdown */}
        <div className="border-t border-gray-100 pt-6">
          <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-4">
            By property
          </h3>
          <div className="space-y-4">
            {report.propertySummaries.map((summary) => {
              const catConfig = getCategoryConfig(summary.topCategory);
              return (
                <div 
                  key={summary.property.id}
                  className="flex items-center justify-between p-4 rounded-xl bg-gray-50 border border-gray-200 print:bg-gray-50"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-white border border-gray-200 flex items-center justify-center shrink-0">
                      <Building2 className="w-4 h-4 text-gray-500" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-sm truncate">{summary.property.name}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Top: {catConfig.label} ({formatCurrency(summary.topCategoryAmount)})
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 pl-4">
                    <p className="font-semibold tabular-nums">{formatCurrency(summary.totalSpend)}</p>
                    <TrendIndicator change={summary.momChange} direction={summary.momDirection} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Insights Section */}
      <div 
        className="bg-white rounded-2xl p-6 sm:p-8 border border-gray-200 print:border print:border-gray-200"
        style={{ boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04), 0 4px 6px rgba(0, 0, 0, 0.02)' }}
      >
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center">
            <Lightbulb className="w-5 h-5 text-amber-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">AI insights</h2>
            <p className="text-sm text-muted-foreground">Key observations from your data</p>
          </div>
        </div>

        <div className="space-y-3">
          {report.insights.map((insight, index) => (
            <InsightCard key={index} insight={insight} />
          ))}
        </div>
      </div>

      {/* Anomalies Section (only show if there are anomalies) */}
      {report.anomalies.length > 0 && (
        <div 
          className="bg-white rounded-2xl p-6 sm:p-8 border border-gray-200 print:border print:border-gray-200"
          style={{ boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04), 0 4px 6px rgba(0, 0, 0, 0.02)' }}
        >
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-rose-600" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">Anomaly alerts</h2>
              <p className="text-sm text-muted-foreground">Unusual patterns detected</p>
            </div>
          </div>

          <div className="space-y-3">
            {report.anomalies.map((anomaly, index) => (
              <div 
                key={index}
                className={cn(
                  "p-4 rounded-xl border",
                  anomaly.severity === 'high' 
                    ? "bg-rose-50/50 border-rose-200"
                    : anomaly.severity === 'medium'
                    ? "bg-amber-50/50 border-amber-200"
                    : "bg-gray-50 border-gray-200"
                )}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-medium text-sm">{anomaly.propertyName}</span>
                  <span className="text-xs text-muted-foreground">-</span>
                  <span className="text-xs text-muted-foreground">{anomaly.category}</span>
                </div>
                <p className="text-sm text-gray-600">{anomaly.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tax Impact Note */}
      {report.taxImpact && (
        <div 
          className="bg-gradient-to-r from-teal-50 to-cyan-50 rounded-2xl p-6 sm:p-8 border border-teal-100/80 print:border print:border-teal-200"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center">
              <DollarSign className="w-5 h-5 text-teal-600" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-teal-900">Tax impact note</h2>
              <p className="text-sm text-teal-700/70">Consult your CPA</p>
            </div>
          </div>
          <p className="text-sm text-teal-800 leading-relaxed">{report.taxImpact.message}</p>
        </div>
      )}

      {/* Annual Projection */}
      <div 
        className="bg-white rounded-2xl p-6 sm:p-8 border border-gray-200 print:border print:border-gray-200"
        style={{ boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04), 0 4px 6px rgba(0, 0, 0, 0.02)' }}
      >
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center">
            <Calendar className="w-5 h-5 text-indigo-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">Annual projection</h2>
            <p className="text-sm text-muted-foreground">Based on current spending pace</p>
          </div>
        </div>

        {report.showAnnualProjection ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="p-4 rounded-xl bg-gray-50 border border-gray-200">
            <p className="text-sm text-muted-foreground mb-1">Projected annual spend</p>
            <p className="text-2xl font-bold tabular-nums">{formatCurrency(report.projectedAnnualSpend)}</p>
          </div>
          <div className="p-4 rounded-xl bg-gray-50 border border-gray-200">
            <p className="text-sm text-muted-foreground mb-1">Last year total</p>
            <p className="text-2xl font-bold tabular-nums">{report.hasPriorYear ? formatCurrency(report.lastYearAnnualSpend) : "—"}</p>
            {report.showYoY && report.yoyPercent != null && (
              <p className={`text-xs mt-1 ${report.yoyPercent > 0 ? "text-rose-600" : "text-teal-700"}`}>
                {report.yoyPercent > 0 ? "+" : ""}{report.yoyPercent}% YoY
              </p>
            )}
            {!report.showYoY && (
              <p className="text-xs text-gray-500 mt-1">Not enough prior-year data for a year-over-year comparison.</p>
            )}
          </div>
        </div>
        ) : (
          <p className="text-sm text-gray-600">Not enough data yet. Annual projections start after about 3 months of expenses.</p>
        )}
      </div>

      {/* Print Styles */}
      <style jsx global>{`
        @media print {
          body {
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .print\\:hidden {
            display: none !important;
          }
          .print\\:block {
            display: block !important;
          }
        }
      `}</style>
    </div>
    </UpgradeGate>
  );
}
