"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import { 
  DollarSign, TrendingUp, Upload, Plus, Building2, 
  ArrowUpRight, ArrowDownRight, FileSpreadsheet, X,
  Download, Check, Loader2, AlertCircle, Lock, Search,
  ChevronUp, ChevronDown, ChevronLeft, ChevronRight
} from "lucide-react";
import { cn, formatCurrency, formatDate, plural } from "@/lib/utils";
import { isCashExpense } from "@/lib/expense-categories";
import { netPayout } from "@/lib/profit";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { REVENUE_SOURCES, getRevenueBySource, type RevenueEntry, type RevenueSource } from "@/lib/revenue";
import { parseRevenueCSV, SAMPLE_CSV } from "@/lib/revenue-csv-parser";
import { StatCard } from "@/components/stat-card";
import { downloadFile } from "@/lib/tax-export";
import { buildPropertyPnL, pnlPeriodLabel } from "@/lib/property-pnl";
import { usePlan } from "@/hooks/usePlan";
import { canAccessFeature } from "@/lib/feature-gates";
import Link from "next/link";
import { entryErrorMessage, selectableProperties } from "@/lib/property-status";

import { PageHeader } from "@/components/page-header";
type ModalView = null | 'add' | 'csv' | 'edit';
type SortColumn = 'check_in' | 'amount' | 'guest_name' | 'platform';
type SortDirection = 'asc' | 'desc';

const ITEMS_PER_PAGE = 20;

interface ImportApiResult {
  imported: number;
  skipped: number;
  duplicates: number;
  notices: string[];
}

export default function RevenuePage() {
  const { plan } = usePlan();
  const canExportPDF = canAccessFeature(plan, 'pnl-pdf');
  const { properties: realProperties, expenses: realExpenses, revenue: dashRevenue, loading: dashLoading, refresh } = useDashboardData();
  
  // Use dashboard hook data
  const revenue = useMemo<RevenueEntry[]>(() => (dashRevenue as RevenueEntry[]) || [], [dashRevenue]);
  const revenueLoaded = !dashLoading;
  const [modal, setModal] = useState<ModalView>(null);
  const addModalRef = useFocusTrap(modal === 'add');
  const editModalRef = useFocusTrap(modal === 'edit');
  const csvModalRef = useFocusTrap(modal === 'csv');
  const [filterProperty, setFilterProperty] = useState<string>('all');
  const [filterSource, setFilterSource] = useState<string>('all');
  const [pnlYear, setPnlYear] = useState<number | "all">("all");
  const [pnlMonthChoice, setPnlMonthChoice] = useState<number | "all">("all");
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState<ReturnType<typeof parseRevenueCSV> | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportApiResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  
  // Sorting state
  const [sortColumn, setSortColumn] = useState<SortColumn>('check_in');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  
  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);

  // Reset to page 1 when filters/search/sort change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- go back to page 1 when filters, search or sort change
    setCurrentPage(1);
  }, [searchQuery, filterProperty, filterSource, sortColumn, sortDirection]);

  // Handle column sort click
  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection(column === 'check_in' ? 'desc' : 'asc');
    }
  };

  // Manual add form
  const [form, setForm] = useState({
    property_id: '',
    source: 'airbnb' as RevenueSource,
    guest_name: '',
    amount: '',
    platform_fee: '',
    check_in: '',
    check_out: '',
    confirmation_code: '',
    payout_date: '',
  });

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    property_id: '', source: 'airbnb' as RevenueSource, guest_name: '',
    amount: '', platform_fee: '', check_in: '', check_out: '',
    confirmation_code: '', payout_date: '',
  });
  const [editSaving, setEditSaving] = useState(false);

  const openEdit = (r: RevenueEntry) => {
    setEditingId(r.id);
    setEditForm({
      property_id: r.property_id || '',
      source: (r.platform || r.source || 'other') as RevenueSource,
      guest_name: r.guest_name || '',
      amount: String(r.amount ?? ''),
      platform_fee: String(r.platform_fee ?? ''),
      check_in: r.check_in || '',
      check_out: r.check_out || '',
      confirmation_code: r.confirmation_code || '',
      payout_date: r.payout_date || '',
    });
    setModal('edit');
  };

  const handleEditSave = useCallback(async () => {
    if (!editingId) return;
    setEditSaving(true);
    try {
      const res = await fetch('/api/revenue/update', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId,
          property_id: editForm.property_id,
          platform: editForm.source,
          guest_name: editForm.guest_name || null,
          amount: parseFloat(editForm.amount) || 0,
          payout_amount: (parseFloat(editForm.amount) || 0) - (parseFloat(editForm.platform_fee) || 0),
          platform_fee: parseFloat(editForm.platform_fee) || 0,
          check_in: editForm.check_in,
          check_out: editForm.check_out,
          confirmation_code: editForm.confirmation_code || null,
          payout_date: editForm.payout_date || null,
          date: editForm.check_in,
          nights: Math.max(1, Math.round((new Date(editForm.check_out).getTime() - new Date(editForm.check_in).getTime()) / 86400000)),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        alert(body?.error || 'Failed to save changes. Please try again.');
        setEditSaving(false);
        return;
      }
      if (refresh) refresh();
    } catch (error) {
      console.error('Failed to save revenue edit:', error);
      alert('Failed to save changes. Please try again.');
    }
    setEditSaving(false);
    setModal(null);
    setEditingId(null);
  }, [editingId, editForm, refresh]);

  const handleDelete = useCallback(async () => {
    if (!editingId || !confirm('Delete this revenue entry?')) return;
    setEditSaving(true);
    try {
      const res = await fetch('/api/revenue/update', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editingId }),
      });
      if (res.ok && refresh) refresh();
    } catch (error) {
      console.error('Failed to delete revenue entry:', error);
      alert('Failed to delete. Please try again.');
    }
    setEditSaving(false);
    setModal(null);
    setEditingId(null);
  }, [editingId, refresh]);

  // Filter, search, sort, and paginate revenue
  const { paginatedRevenue, totalFilteredCount, totalPages } = useMemo(() => {
    // Step 1: Apply filters
    let result = revenue.filter(r => {
      if (filterProperty !== 'all' && r.property_id !== filterProperty) return false;
      if (filterSource !== 'all' && (r.platform || r.source) !== filterSource) return false;
      return true;
    });

    // Step 2: Apply search
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim();
      result = result.filter((r) => {
        const guestName = (r.guest_name || '').toLowerCase();
        const description = (r.description || '').toLowerCase();
        const confirmationCode = (r.confirmation_code || '').toLowerCase();
        const platform = (r.platform || r.source || '').toLowerCase();
        return guestName.includes(query) || description.includes(query) || confirmationCode.includes(query) || platform.includes(query);
      });
    }

    // Step 3: Apply sorting
    result = [...result].sort((a, b) => {
      let comparison = 0;
      
      switch (sortColumn) {
        case 'check_in':
          comparison = new Date(a.check_in || a.date || '').getTime() - new Date(b.check_in || b.date || '').getTime();
          break;
        case 'amount':
          comparison = (a.amount ?? 0) - (b.amount ?? 0);
          break;
        case 'guest_name':
          comparison = (a.guest_name || '').localeCompare(b.guest_name || '');
          break;
        case 'platform':
          comparison = (a.platform || a.source || '').localeCompare(b.platform || b.source || '');
          break;
      }
      
      return sortDirection === 'asc' ? comparison : -comparison;
    });

    const totalFilteredCount = result.length;
    const totalPages = Math.ceil(totalFilteredCount / ITEMS_PER_PAGE);
    
    // Step 4: Apply pagination
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const paginatedRevenue = result.slice(startIndex, startIndex + ITEMS_PER_PAGE);

    return { paginatedRevenue, totalFilteredCount, totalPages };
  }, [revenue, filterProperty, filterSource, searchQuery, sortColumn, sortDirection, currentPage]);

  // Sort indicator component
  const renderSortIndicator = (column: SortColumn) => {
    if (sortColumn !== column) return null;
    return sortDirection === 'asc' 
      ? <ChevronUp className="w-3 h-3 inline-block ml-1" />
      : <ChevronDown className="w-3 h-3 inline-block ml-1" />;
  };

  // Sortable header component
  const renderSortableHeader = (column: SortColumn, children: React.ReactNode, align: 'left' | 'right' = 'left') => (
    <th 
      onClick={() => handleSort(column)}
      className={cn(
        "text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-5 py-3 bg-gray-50/80 cursor-pointer hover:bg-gray-100/80 transition-colors select-none",
        align === 'right' ? 'text-right' : 'text-left'
      )}
    >
      {children}
      {renderSortIndicator(column)}
    </th>
  );

  // Pagination range calculation
  const getPaginationRange = () => {
    const range: (number | 'ellipsis')[] = [];
    
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) range.push(i);
    } else {
      range.push(1);
      
      if (currentPage > 3) range.push('ellipsis');
      
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      
      for (let i = start; i <= end; i++) range.push(i);
      
      if (currentPage < totalPages - 2) range.push('ellipsis');
      
      range.push(totalPages);
    }
    
    return range;
  };

  // Stats
  const totalGross = useMemo(() => revenue.reduce((s, r) => s + (r.amount ?? 0), 0), [revenue]);
  const totalNet = useMemo(() => revenue.reduce((s, r) => s + netPayout(r), 0), [revenue]);
  const totalFees = useMemo(() => revenue.reduce((s, r) => s + (r.platform_fee ?? 0), 0), [revenue]);
  const allExpenses = realExpenses;
  const allProperties = realProperties;
  const totalExpenses = useMemo(() => allExpenses.filter(isCashExpense).reduce((s, e) => s + e.amount, 0), [allExpenses]);
  const netProfit = totalNet - totalExpenses;
  const totalBookings = revenue.length;

  const pnlYears = useMemo(() => {
    const years = new Set<number>();
    for (const row of revenue) {
      const date = row.check_in || row.date;
      if (date) years.add(Number(date.slice(0, 4)));
    }
    for (const row of allExpenses) {
      if (row.date) years.add(Number(row.date.slice(0, 4)));
    }
    return [...years].filter(year => Number.isInteger(year) && year > 1900).sort((a, b) => b - a);
  }, [revenue, allExpenses]);

  const pnlMonth = pnlYear === "all" ? "all" : pnlMonthChoice;
  const propertyPnL = useMemo(() => buildPropertyPnL(
    allProperties,
    revenue,
    allExpenses,
    pnlYear,
    pnlMonth
  ), [revenue, allProperties, allExpenses, pnlYear, pnlMonth]);
  const pnlTotals = useMemo(() => propertyPnL.reduce((sum, row) => ({
    bookings: sum.bookings + row.bookings,
    gross: sum.gross + row.gross,
    fees: sum.fees + row.fees,
    net: sum.net + row.net,
    expenses: sum.expenses + row.expenses,
    profit: sum.profit + row.profit,
  }), { bookings: 0, gross: 0, fees: 0, net: 0, expenses: 0, profit: 0 }), [propertyPnL]);
  const pnlLabel = pnlPeriodLabel(pnlYear, pnlMonth);

  const bySource = useMemo(() => getRevenueBySource(revenue), [revenue]);

  // P&L Export functions
  const handlePnLCSV = useCallback(() => {
    const rows = [
      ['Property', 'Bookings', 'Gross revenue', 'Platform fees', 'Net payouts', 'Expenses', 'Profit', 'Margin %'],
      ...propertyPnL.map(row => [
        row.property.name,
        row.bookings,
        row.gross.toFixed(2),
        (row.gross - row.net).toFixed(2),
        row.net.toFixed(2),
        row.expenses.toFixed(2),
        row.profit.toFixed(2),
        row.net > 0 ? ((row.profit / row.net) * 100).toFixed(1) : '0.0',
      ]),
      [],
      ['TOTAL', pnlTotals.bookings, pnlTotals.gross.toFixed(2), pnlTotals.fees.toFixed(2), pnlTotals.net.toFixed(2), pnlTotals.expenses.toFixed(2), pnlTotals.profit.toFixed(2), pnlTotals.net > 0 ? ((pnlTotals.profit / pnlTotals.net) * 100).toFixed(1) : '0.0'],
    ];
    const csv = rows.map(r => Array.isArray(r) && r.length > 0 ? r.map(c => `"${c}"`).join(',') : '').join('\n');
    const slug = pnlLabel.toLowerCase().replace(/\s+/g, '-');
    downloadFile(csv, `hostfi-pnl-${slug}.csv`, 'text/csv');
  }, [propertyPnL, pnlTotals, pnlLabel]);

  const handlePnLPDF = useCallback(() => {
    const html = `<!DOCTYPE html><html><head><title>HostFi P&L Report</title><style>
      body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:40px;color:#111}
      h1{font-size:20px;margin-bottom:4px} .sub{color:#666;font-size:13px;margin-bottom:24px}
      table{width:100%;border-collapse:collapse;font-size:13px}
      th{text-align:left;padding:8px 12px;border-bottom:2px solid #e5e7eb;font-size:11px;text-transform:uppercase;color:#666;letter-spacing:0.05em}
      td{padding:8px 12px;border-bottom:1px solid #f3f4f6}
      .right{text-align:right} .bold{font-weight:600}
      .green{color:#0d9488} .red{color:#e11d48}
      .total{background:#f9fafb;font-weight:600;border-top:2px solid #e5e7eb}
      .footer{margin-top:32px;font-size:11px;color:#999}
    </style></head><body>
      <h1>Profit & loss by property</h1>
      <div class="sub">Generated by HostFi — ${pnlLabel}</div>
      <table>
        <thead><tr>
          <th>Property</th><th class="right">Bookings</th><th class="right">Gross revenue</th>
          <th class="right">Platform fees</th><th class="right">Net payouts</th>
          <th class="right">Expenses</th><th class="right">Profit</th><th class="right">Margin</th>
        </tr></thead>
        <tbody>
          ${propertyPnL.map(row => {
            const margin = row.net > 0 ? ((row.profit / row.net) * 100) : 0;
            const profitClass = row.profit >= 0 ? 'green' : 'red';
            return `<tr>
              <td class="bold">${row.property.name}</td>
              <td class="right">${row.bookings}</td>
              <td class="right">${formatCurrency(row.gross)}</td>
              <td class="right">-${formatCurrency(row.gross - row.net)}</td>
              <td class="right">${formatCurrency(row.net)}</td>
              <td class="right">-${formatCurrency(row.expenses)}</td>
              <td class="right ${profitClass}">${row.profit >= 0 ? '' : '-'}${formatCurrency(Math.abs(row.profit))}</td>
              <td class="right ${profitClass}">${margin.toFixed(1)}%</td>
            </tr>`;
          }).join('')}
          <tr class="total">
            <td>Total</td>
            <td class="right">${propertyPnL.reduce((s, r) => s + r.bookings, 0)}</td>
            <td class="right">${formatCurrency(pnlTotals.gross)}</td>
            <td class="right">-${formatCurrency(pnlTotals.fees)}</td>
            <td class="right">${formatCurrency(pnlTotals.net)}</td>
            <td class="right">-${formatCurrency(pnlTotals.expenses)}</td>
            <td class="right ${pnlTotals.profit >= 0 ? 'green' : 'red'}">${pnlTotals.profit >= 0 ? '' : '-'}${formatCurrency(Math.abs(pnlTotals.profit))}</td>
            <td class="right ${pnlTotals.profit >= 0 ? 'green' : 'red'}">${pnlTotals.net > 0 ? ((pnlTotals.profit / pnlTotals.net) * 100).toFixed(1) : '0.0'}%</td>
          </tr>
        </tbody>
      </table>
      <div class="footer">hostfi.ai</div>
    </body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); w.onload = () => { w.print(); }; }
  }, [propertyPnL, pnlTotals, pnlLabel]);

  // Build monthly summary client-side only (avoids hydration mismatch from Date())
  const [monthlyData, setMonthlyData] = useState<{ month: string; label: string; gross: number; net: number; fees: number; bookings: number }[]>([]);
  useEffect(() => {
    const map: Record<string, { gross: number; net: number; fees: number; bookings: number }> = {};
    // Seed current month
    const now = new Date();
    const cm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    map[cm] = { gross: 0, net: 0, fees: 0, bookings: 0 };
    // Aggregate revenue
    for (const r of revenue) {
      const m = (r.check_in || r.date || r.created_at || '').substring(0, 7);
      if (!m) continue;
      if (!map[m]) map[m] = { gross: 0, net: 0, fees: 0, bookings: 0 };
      map[m].gross += r.amount ?? 0;
      map[m].net += r.payout_amount ?? r.amount ?? 0;
      map[m].fees += r.platform_fee ?? 0;
      map[m].bookings++;
    }
    // Sort descending and add labels
    const sorted = Object.entries(map)
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, data]) => ({
        month,
        label: new Date(month + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        ...data,
      }));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- monthly summary uses the client clock, to avoid a server/client mismatch
    setMonthlyData(sorted);
  }, [revenue]);

  const handleAddManual = useCallback(async () => {
    const amount = parseFloat(form.amount) || 0;
    const fee = parseFloat(form.platform_fee) || 0;
    const checkIn = form.check_in;
    const checkOut = form.check_out;
    const nights = Math.max(1, Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000));

    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (supabase) {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { error } = await supabase.from("revenue").insert({
            user_id: user.id,
            property_id: form.property_id,
            platform: form.source,
            source: 'manual',
            date: checkIn,
            description: 'Manual entry',
            guest_name: form.guest_name || null,
            amount,
            payout_amount: amount - fee,
            platform_fee: fee,
            check_in: checkIn,
            check_out: checkOut,
            nights,
            payout_date: form.payout_date || checkOut,
            confirmation_code: form.confirmation_code || null,
          });
          if (error) {
            console.error("Revenue insert error:", error.message);
            alert(entryErrorMessage(error, 'Failed to add revenue. Please try again.'));
            return;
          } else if (refresh) { refresh(); setModal(null); setForm({ property_id: '', source: 'airbnb', guest_name: '', amount: '', platform_fee: '', check_in: '', check_out: '', confirmation_code: '', payout_date: '' }); return; }
        }
      }
    } catch (error) {
      console.error("Revenue insert failed:", error);
    }

    if (refresh) refresh();
    setModal(null);
    setForm({ property_id: '', source: 'airbnb', guest_name: '', amount: '', platform_fee: '', check_in: '', check_out: '', confirmation_code: '', payout_date: '' });
  }, [form, refresh]);

  const handleCSVParse = useCallback(() => {
    const result = parseRevenueCSV(csvText, allProperties);
    setCsvResult(result);
  }, [csvText, allProperties]);

  const handleCSVImport = useCallback(async () => {
    if (!csvResult) return;
    
    setIsImporting(true);
    setImportError(null);
    setImportResult(null);
    
    const validEntries = csvResult.entries.filter(e => e.property_id);
    
    try {
      const response = await fetch('/api/revenue/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          entries: validEntries,
          existingEntries: revenue.map(r => ({
            confirmation_code: r.confirmation_code,
            check_in: r.check_in,
            check_out: r.check_out,
            amount: r.amount,
            property_id: r.property_id,
          })),
        }),
      });

      if (!response.ok) {
        throw new Error('Import failed');
      }

      const result = await response.json();
      
      if (result.success) {
        if (refresh) refresh();
        setImportResult({
          imported: result.imported,
          skipped: result.skipped,
          duplicates: result.duplicates,
          notices: Array.isArray(result.notices) ? result.notices : [],
        });
      } else {
        throw new Error(result.error || 'Import failed');
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'An error occurred during import');
    } finally {
      setIsImporting(false);
    }
  }, [csvResult, revenue, refresh]);

  const handleCSVFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCsvText(ev.target?.result as string || '');
      setCsvResult(null);
    };
    reader.readAsText(file);
  }, []);

  // Show empty state for real users with no revenue data
  const showEmptyState = revenue.length === 0 && revenueLoaded;

  if (dashLoading) {
    return (
      <div className="space-y-8 animate-pulse">
        <div className="h-8 w-48 bg-gray-200 rounded-lg" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1,2,3,4].map(i => <div key={i} className="h-28 bg-gray-100 rounded-2xl" />)}
        </div>
        <div className="h-64 bg-gray-100 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-24 lg:pb-6">
      {/* Header */}
      <PageHeader
        title="Revenue"
        subtitle={<span className="tabular-nums">{plural(revenue.length, "entry", "entries")}</span>}
        actions={
          <>
            <button onClick={() => setModal('csv')} className="flex items-center gap-2 px-4 sm:px-5 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors min-h-[44px]">
              <Upload className="w-4 h-4" /> <span className="hidden sm:inline">Import CSV</span><span className="sm:hidden">CSV</span>
            </button>
            <button onClick={() => setModal('add')} className="flex items-center gap-2 px-4 sm:px-5 py-2.5 bg-gray-900 text-white font-medium rounded-xl text-sm min-h-[44px] transition-colors hover:bg-gray-800">
              <Plus className="w-4 h-4" /> <span className="hidden sm:inline">Add revenue</span><span className="sm:hidden">Add</span>
            </button>
          </>
        }
      />

      {/* Empty State */}
      {showEmptyState && (
        <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
          <DollarSign className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-600 text-sm">No revenue tracked yet</p>
          <p className="text-gray-600 text-xs mt-1 max-w-md mx-auto">Track rental income from Airbnb, VRBO, direct bookings and more.</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mt-4">
            <button onClick={() => setModal('csv')} className="inline-flex items-center gap-2 px-5 py-2.5 bg-white text-gray-700 font-medium rounded-xl text-sm border border-gray-200 hover:bg-gray-50 transition-colors">
              <Upload className="w-4 h-4" /> Import CSV
            </button>
            <button onClick={() => setModal('add')} className="inline-flex items-center gap-2 px-5 py-2.5 bg-gray-900 text-white font-medium rounded-xl text-sm hover:bg-gray-800 transition-colors">
              <Plus className="w-4 h-4" /> Add Your First Entry
            </button>
          </div>
        </div>
      )}

      {/* Main content - hidden when empty */}
      {!showEmptyState && (
      <>
      {/* Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
        <StatCard title="Gross revenue" value={formatCurrency(totalGross)} accent="teal" icon={DollarSign} subtitle={plural(totalBookings, "booking")} />
        <StatCard title="Net payouts" value={formatCurrency(totalNet)} accent="blue" icon={TrendingUp} subtitle={`${formatCurrency(totalFees)} in fees`} />
        <StatCard title="Total expenses" value={formatCurrency(totalExpenses)} accent="amber" icon={ArrowDownRight} subtitle="All properties" />
        <StatCard title="Net profit" value={formatCurrency(netProfit)} accent={netProfit >= 0 ? 'teal' : 'rose'} icon={netProfit >= 0 ? ArrowUpRight : ArrowDownRight} subtitle={totalNet > 0 ? `${((netProfit / totalNet) * 100).toFixed(1)}% margin` : "No revenue yet"} />
      </div>

      {/* Property P&L */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-gray-100 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-gray-900 flex items-center flex-wrap gap-x-2 gap-y-0.5">
            <span className="flex items-center gap-2"><Building2 className="w-4 h-4 text-gray-400" /> Profit & loss by property</span>
            <span className="font-normal text-gray-500">· {pnlLabel}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <label className="sr-only" htmlFor="pnl-year">P&L year</label>
            <select
              id="pnl-year"
              value={pnlYear}
              onChange={e => {
                const next = e.target.value === "all" ? "all" : Number(e.target.value);
                setPnlYear(next);
                if (next === "all") setPnlMonthChoice("all");
              }}
              className="flex-1 min-w-[7.5rem] sm:min-w-0 sm:flex-none px-2 py-2 sm:py-1.5 text-xs border border-gray-200 rounded-lg bg-white"
            >
              <option value="all">All years</option>
              {pnlYears.map(year => <option key={year} value={year}>{year}</option>)}
            </select>
            <label className="sr-only" htmlFor="pnl-month">P&L month</label>
            <select
              id="pnl-month"
              value={pnlMonthChoice}
              disabled={pnlYear === "all"}
              onChange={e => setPnlMonthChoice(e.target.value === "all" ? "all" : Number(e.target.value))}
              className="flex-1 min-w-[7.5rem] sm:min-w-0 sm:flex-none px-2 py-2 sm:py-1.5 text-xs border border-gray-200 rounded-lg bg-white disabled:opacity-40"
            >
              <option value="all">All months</option>
              {["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].map((name, index) => (
                <option key={name} value={index + 1}>{name}</option>
              ))}
            </select>
            <button onClick={handlePnLCSV} className="flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg transition-colors border border-gray-200">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            {canExportPDF ? (
              <button onClick={handlePnLPDF} className="flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg transition-colors border border-gray-200">
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
            ) : (
              <Link href="/dashboard/billing" className="flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium text-gray-500 bg-gray-50 rounded-lg border border-gray-200 hover:text-gray-600 transition-colors" title="Upgrade to Pro for PDF export">
                <Lock className="w-3.5 h-3.5" /> PDF
              </Link>
            )}
          </div>
        </div>
        {/* Mobile card view */}
        <div className="sm:hidden p-4 space-y-3">
          {propertyPnL.map(row => (
            <div key={row.property.id} className="bg-gray-50 rounded-xl border border-gray-100 p-4">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <p className="font-medium text-sm text-gray-900">{row.property.name}</p>
                  <p className="text-xs text-gray-500">{plural(row.bookings, "booking")}</p>
                </div>
                <span className={cn("text-sm font-bold", row.profit >= 0 ? "text-teal-600" : "text-rose-600")}>
                  {row.profit >= 0 ? '' : '-'}{formatCurrency(Math.abs(row.profit))}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-gray-500">
                <div>Revenue: {formatCurrency(row.net)}</div>
                <div>Expenses: {formatCurrency(row.expenses)}</div>
              </div>
            </div>
          ))}
          {/* Total card */}
          <div className="bg-gray-900 rounded-xl p-4 text-white">
            <div className="flex items-center justify-between mb-2">
              <p className="font-semibold text-sm">Total</p>
              <span className={cn("text-sm font-bold", pnlTotals.profit >= 0 ? "text-teal-400" : "text-rose-400")}>
                {pnlTotals.profit >= 0 ? '' : '-'}{formatCurrency(Math.abs(pnlTotals.profit))}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-gray-500">
              <div>Revenue: {formatCurrency(pnlTotals.net)}</div>
              <div>Expenses: {formatCurrency(pnlTotals.expenses)}</div>
            </div>
          </div>
        </div>
        {/* Desktop table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider border-b border-gray-100">
                <th className="px-5 py-3">Property</th>
                <th className="px-5 py-3 text-right">Gross revenue</th>
                <th className="px-5 py-3 text-right hidden md:table-cell">Platform fees</th>
                <th className="px-5 py-3 text-right">Net payouts</th>
                <th className="px-5 py-3 text-right">Expenses</th>
                <th className="px-5 py-3 text-right">Profit</th>
                <th className="px-5 py-3 text-right hidden md:table-cell">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {propertyPnL.map(row => {
                const margin = row.net > 0 ? ((row.profit / row.net) * 100) : 0;
                return (
                  <tr key={row.property.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="px-5 py-3">
                      <p className="font-medium text-gray-900">{row.property.name}</p>
                      <p className="text-xs text-gray-500">{plural(row.bookings, "booking")}</p>
                    </td>
                    <td className="px-5 py-3 text-right text-gray-700">{formatCurrency(row.gross)}</td>
                    <td className="px-5 py-3 text-right text-gray-500 hidden md:table-cell">-{formatCurrency(row.gross - row.net)}</td>
                    <td className="px-5 py-3 text-right text-gray-700">{formatCurrency(row.net)}</td>
                    <td className="px-5 py-3 text-right text-gray-700">-{formatCurrency(row.expenses)}</td>
                    <td className={cn("px-5 py-3 text-right font-semibold", row.profit >= 0 ? "text-teal-600" : "text-rose-600")}>
                      {row.profit >= 0 ? '' : '-'}{formatCurrency(Math.abs(row.profit))}
                    </td>
                    <td className={cn("px-5 py-3 text-right hidden md:table-cell", margin >= 0 ? "text-teal-600" : "text-rose-600")}>
                      {margin.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr><td colSpan={7} className="h-3 border-t border-gray-200" /></tr>
              <tr className="bg-gray-50/50 font-semibold text-sm">
                <td className="px-5 py-3">Total</td>
                <td className="px-5 py-3 text-right">{formatCurrency(pnlTotals.gross)}</td>
                <td className="px-5 py-3 text-right hidden md:table-cell text-gray-500">-{formatCurrency(pnlTotals.fees)}</td>
                <td className="px-5 py-3 text-right">{formatCurrency(pnlTotals.net)}</td>
                <td className="px-5 py-3 text-right">-{formatCurrency(pnlTotals.expenses)}</td>
                <td className={cn("px-5 py-3 text-right", pnlTotals.profit >= 0 ? "text-teal-600" : "text-rose-600")}>
                  {pnlTotals.profit >= 0 ? '' : '-'}{formatCurrency(Math.abs(pnlTotals.profit))}
                </td>
                <td className={cn("px-5 py-3 text-right hidden md:table-cell", pnlTotals.profit >= 0 ? "text-teal-600" : "text-rose-600")}>
                  {pnlTotals.net > 0 ? `${((pnlTotals.profit / pnlTotals.net) * 100).toFixed(1)}%` : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Revenue by Source */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-5">
        <h2 className="text-sm font-semibold text-gray-900 mb-4">Revenue by platform</h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {REVENUE_SOURCES.map(src => {
            const amount = bySource[src.value] || 0;
            const pct = totalNet > 0 ? ((amount / totalNet) * 100) : 0;
            return (
              <div key={src.value} className="p-3 rounded-lg border border-gray-100 hover:border-gray-200 transition-colors">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: src.color }} />
                  <span className="text-xs font-medium text-gray-600">{src.label}</span>
                </div>
                <p className="text-lg font-bold text-gray-900">{formatCurrency(amount)}</p>
                <p className="text-xs text-gray-500">{pct.toFixed(1)}% of net</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Monthly Breakdown */}
      {monthlyData.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-4">Monthly summary</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {monthlyData.map((d) => (
              <div key={d.month} className="p-4 rounded-lg border border-gray-100">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-gray-700">{d.label}</span>
                  <span className="text-xs text-gray-500">{plural(d.bookings, "booking")}</span>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500">Gross</span>
                    <span className="font-medium text-gray-900">{formatCurrency(d.gross)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500">Fees</span>
                    <span className="text-gray-500">-{formatCurrency(d.fees)}</span>
                  </div>
                  <div className="flex justify-between text-sm pt-1 border-t border-gray-50">
                    <span className="text-gray-500 font-medium">Net</span>
                    <span className="font-semibold text-teal-600">{formatCurrency(d.net)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search and Filters */}
      <div className="flex flex-wrap gap-3">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search guest, confirmation code, platform..."
            className="w-full pl-9 pr-9 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-600 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        
        <select value={filterProperty} onChange={e => setFilterProperty(e.target.value)} className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-sm w-full sm:w-auto">
          <option value="all">All properties</option>
          {allProperties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select value={filterSource} onChange={e => setFilterSource(e.target.value)} className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-sm w-full sm:w-auto">
          <option value="all">All platforms</option>
          {REVENUE_SOURCES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>

      {totalFilteredCount === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
          <DollarSign className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 text-sm">
            {searchQuery || filterProperty !== 'all' || filterSource !== 'all'
              ? "No revenue entries match your filters"
              : "No revenue entries yet"
            }
          </p>
          {!searchQuery && filterProperty === 'all' && filterSource === 'all' && (
            <button onClick={() => setModal('add')} className="inline-flex items-center gap-2 mt-4 px-5 py-2.5 bg-gray-900 text-white font-medium rounded-xl text-sm hover:bg-gray-800">
              <Plus className="w-4 h-4" /> Add Your First Entry
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden lg:block bg-white rounded-2xl overflow-hidden border border-gray-100 shadow-sm">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200">
                  {renderSortableHeader('check_in', 'Date')}
                  <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-5 py-3 bg-gray-50/80">Property</th>
                  {renderSortableHeader('guest_name', 'Guest')}
                  {renderSortableHeader('platform', 'Platform')}
                  <th className="text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-5 py-3 bg-gray-50/80">Nights</th>
                  {renderSortableHeader('amount', 'Amount', 'right')}
                  <th className="text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-5 py-3 bg-gray-50/80">Payout</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRevenue.map((r, index) => {
                  const prop = allProperties.find(p => p.id === r.property_id);
                  const src = REVENUE_SOURCES.find(s => s.value === (r.platform || r.source));
                  return (
                    <tr key={r.id} onClick={() => openEdit(r)} className={cn("group transition-colors duration-150 hover:bg-gray-50/60 cursor-pointer", index !== paginatedRevenue.length - 1 && "border-b border-gray-100")}>
                      <td className="px-5 py-3 text-sm text-muted-foreground">{formatDate(r.check_in || r.date || r.created_at || "")}</td>
                      <td className="px-5 py-3">
                        <p className="font-medium text-sm truncate max-w-[150px]">{prop?.name || 'Unmatched'}</p>
                      </td>
                      <td className="px-5 py-3 text-sm text-muted-foreground">{r.guest_name || '—'}</td>
                      <td className="px-5 py-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: src?.color || '#6B7280' }} />
                          {src?.label || r.source}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right text-sm text-muted-foreground">{r.nights || (r.check_in && r.check_out ? Math.max(1, Math.round((new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000)) : '—')}</td>
                      <td className="px-5 py-3 text-right font-semibold text-sm tabular-nums">{formatCurrency(r.amount)}</td>
                      <td className="px-5 py-3 text-right font-semibold text-sm tabular-nums text-teal-600">{formatCurrency(r.payout_amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="lg:hidden space-y-3">
            {paginatedRevenue.map((r) => {
              const prop = allProperties.find(p => p.id === r.property_id);
              const src = REVENUE_SOURCES.find(s => s.value === (r.platform || r.source));

              return (
                <div key={r.id} onClick={() => openEdit(r)} className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm cursor-pointer hover:bg-gray-50/60 transition-colors">
                  <div className="flex items-center gap-3">
                    <span className="flex items-center justify-center w-10 h-10 rounded-xl text-sm border bg-gray-50 border-gray-100 shrink-0">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: src?.color || '#6B7280' }} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm truncate">{r.guest_name || prop?.name || 'Revenue entry'}</p>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">{prop?.name} · {formatDate(r.check_in || r.date || r.created_at || "")}</p>
                    </div>
                    <div className="text-right shrink-0 pl-2">
                      <p className="font-semibold text-sm tabular-nums text-teal-600">{formatCurrency(r.payout_amount)}</p>
                      <span className="inline-flex items-center text-[10px] font-medium text-muted-foreground mt-1">{src?.label || r.source}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4">
              <p className="text-sm text-gray-500">
                Showing <span className="font-medium tabular-nums">{totalFilteredCount > 0 ? (currentPage - 1) * ITEMS_PER_PAGE + 1 : 0}</span>-<span className="font-medium tabular-nums">{Math.min(currentPage * ITEMS_PER_PAGE, totalFilteredCount)}</span> of <span className="font-medium tabular-nums">{totalFilteredCount}</span> entries
              </p>
              
              <div className="flex items-center gap-1">
                {/* Previous button */}
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="p-2.5 sm:p-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                
                {/* Page numbers */}
                {totalPages > 3 && (
                  <div className="hidden sm:flex items-center gap-1">
                    {getPaginationRange().map((page, index) => (
                      page === 'ellipsis' ? (
                        <span key={`ellipsis-${index}`} className="px-2 text-gray-500">…</span>
                      ) : (
                        <button
                          key={page}
                          onClick={() => setCurrentPage(page)}
                          className={cn(
                            "min-w-[36px] h-9 px-3 rounded-lg text-sm font-medium transition-colors",
                            currentPage === page
                              ? "bg-gray-900 text-white"
                              : "text-gray-600 hover:bg-gray-100"
                          )}
                        >
                          {page}
                        </button>
                      )
                    ))}
                  </div>
                )}
                
                {/* Mobile page indicator */}
                <span className="sm:hidden px-3 text-sm text-gray-600">
                  Page {currentPage} of {totalPages}
                </span>
                
                {/* Next button */}
                <button
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="p-2.5 sm:p-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      </>
      )}

      {/* Add Revenue Modal */}
      {modal === 'add' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={() => setModal(null)}>
          <div ref={addModalRef} role="dialog" aria-modal="true" className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto safe-area-bottom" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="text-base font-semibold text-gray-900">Add revenue</h3>
              <button onClick={() => setModal(null)} className="p-2.5 hover:bg-gray-100 rounded-lg transition-colors">
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1.5">Property</label>
                <select value={form.property_id} onChange={e => setForm(f => ({ ...f, property_id: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                  <option value="">Select property...</option>
                  {selectableProperties(allProperties).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Platform</label>
                  <select value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value as RevenueSource }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                    {REVENUE_SOURCES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Guest name</label>
                  <input type="text" value={form.guest_name} onChange={e => setForm(f => ({ ...f, guest_name: e.target.value }))} placeholder="Optional" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Total amount</label>
                  <input type="number" step="0.01" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="$0.00" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Platform fee</label>
                  <input type="number" step="0.01" value={form.platform_fee} onChange={e => setForm(f => ({ ...f, platform_fee: e.target.value }))} placeholder="$0.00" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Check-in</label>
                  <input type="date" value={form.check_in} onChange={e => setForm(f => ({ ...f, check_in: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Check-out</label>
                  <input type="date" value={form.check_out} onChange={e => setForm(f => ({ ...f, check_out: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Payout date</label>
                  <input type="date" value={form.payout_date} onChange={e => setForm(f => ({ ...f, payout_date: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Confirmation code</label>
                  <input type="text" value={form.confirmation_code} onChange={e => setForm(f => ({ ...f, confirmation_code: e.target.value }))} placeholder="Optional" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
              <button onClick={() => setModal(null)} className="px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleAddManual} disabled={!form.property_id || !form.amount || !form.check_in || !form.check_out} className="px-4 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors">Add revenue</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Revenue Modal */}
      {modal === 'edit' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={() => { setModal(null); setEditingId(null); }}>
          <div ref={editModalRef} role="dialog" aria-modal="true" className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto safe-area-bottom" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="text-base font-semibold text-gray-900">Edit revenue</h3>
              <button onClick={() => { setModal(null); setEditingId(null); }} className="p-2.5 hover:bg-gray-100 rounded-lg transition-colors">
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1.5">Property</label>
                <select value={editForm.property_id} onChange={e => setEditForm(f => ({ ...f, property_id: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                  <option value="">Select property...</option>
                  {selectableProperties(allProperties, editForm.property_id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Platform</label>
                  <select value={editForm.source} onChange={e => setEditForm(f => ({ ...f, source: e.target.value as RevenueSource }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                    {REVENUE_SOURCES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Guest name</label>
                  <input type="text" value={editForm.guest_name} onChange={e => setEditForm(f => ({ ...f, guest_name: e.target.value }))} placeholder="Optional" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Total amount</label>
                  <input type="number" step="0.01" value={editForm.amount} onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Platform fee</label>
                  <input type="number" step="0.01" value={editForm.platform_fee} onChange={e => setEditForm(f => ({ ...f, platform_fee: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Check-in</label>
                  <input type="date" value={editForm.check_in} onChange={e => setEditForm(f => ({ ...f, check_in: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Check-out</label>
                  <input type="date" value={editForm.check_out} onChange={e => setEditForm(f => ({ ...f, check_out: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Payout date</label>
                  <input type="date" value={editForm.payout_date} onChange={e => setEditForm(f => ({ ...f, payout_date: e.target.value }))} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Confirmation code</label>
                  <input type="text" value={editForm.confirmation_code} onChange={e => setEditForm(f => ({ ...f, confirmation_code: e.target.value }))} placeholder="Optional" className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between">
              <button onClick={handleDelete} disabled={editSaving} className="px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50">
                Delete
              </button>
              <div className="flex gap-2">
                <button onClick={() => { setModal(null); setEditingId(null); }} className="px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
                <button onClick={handleEditSave} disabled={editSaving || !editForm.property_id || !editForm.amount || !editForm.check_in || !editForm.check_out} className="px-4 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors flex items-center gap-2">
                  {editSaving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : 'Save changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {modal === 'csv' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={() => { if (!isImporting) { setModal(null); setCsvResult(null); setCsvText(''); setImportResult(null); setImportError(null); } }}>
          <div ref={csvModalRef} role="dialog" aria-modal="true" className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto safe-area-bottom" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="text-base font-semibold text-gray-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-teal-500" /> Import CSV
              </h3>
              <button onClick={() => { if (!isImporting) { setModal(null); setCsvResult(null); setCsvText(''); setImportResult(null); setImportError(null); } }} className="p-2.5 hover:bg-gray-100 rounded-lg transition-colors" disabled={isImporting}>
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              {/* Success state */}
              {importResult && (
                <div className="text-center py-6">
                  <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-teal-100 flex items-center justify-center">
                    <Check className="w-7 h-7 text-teal-600" />
                  </div>
                  <h4 className="text-lg font-semibold text-gray-900 mb-2">Import complete!</h4>
                  <p className="text-gray-600 mb-1">
                    {importResult.imported} revenue {importResult.imported === 1 ? 'entry' : 'entries'} imported successfully
                  </p>
                  {importResult.notices.map((n, i) => (
                    <p key={i} className="text-sm text-amber-700 mb-1">{n}</p>
                  ))}
                  {(importResult.skipped > 0 || importResult.duplicates > 0) && (
                    <p className="text-sm text-gray-500">
                      {importResult.skipped > 0 && `${importResult.skipped} skipped`}
                      {importResult.skipped > 0 && importResult.duplicates > 0 && ' • '}
                      {importResult.duplicates > 0 && `${importResult.duplicates} duplicates`}
                    </p>
                  )}
                  <button
                    onClick={() => { setModal(null); setCsvResult(null); setCsvText(''); setImportResult(null); }}
                    className="mt-4 px-6 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 rounded-lg transition-colors"
                  >
                    Done
                  </button>
                </div>
              )}

              {/* Loading state */}
              {isImporting && !importResult && (
                <div className="text-center py-8">
                  <Loader2 className="w-10 h-10 text-teal-500 animate-spin mx-auto mb-4" />
                  <p className="text-gray-600">Importing revenue entries...</p>
                </div>
              )}

              {/* Normal state */}
              {!isImporting && !importResult && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1.5">Upload CSV file or paste data</label>
                    <input type="file" accept=".csv" onChange={handleCSVFile} className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100 mb-3" />
                    <textarea
                      value={csvText}
                      onChange={e => { setCsvText(e.target.value); setCsvResult(null); setImportError(null); }}
                      placeholder="Or paste CSV data here..."
                      rows={6}
                      className="w-full px-3 py-2.5 text-xs font-mono border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none resize-none"
                    />
                  </div>

                  <button onClick={() => setCsvText(SAMPLE_CSV)} className="text-xs text-teal-600 hover:text-teal-700 font-medium">
                    Load sample Airbnb CSV
                  </button>

                  {importError && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {importError}
                    </div>
                  )}

                  {!csvResult && csvText && (
                    <button onClick={handleCSVParse} className="w-full py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 rounded-lg transition-colors">
                      Parse CSV
                    </button>
                  )}

                  {csvResult && (
                    <div className="space-y-3">
                      <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-sm">
                        <p className="font-medium text-gray-900">Detected: {REVENUE_SOURCES.find(s => s.value === csvResult.platform)?.label || csvResult.platform}</p>
                        <p className="text-gray-600">{plural(csvResult.entries.length, "entry", "entries")} found</p>
                        {csvResult.unmatchedCount > 0 && (
                          <p className="text-amber-600 mt-1">{plural(csvResult.unmatchedCount, "entry", "entries")} could not be matched to a property (will be skipped)</p>
                        )}
                        {csvResult.errors.length > 0 && (
                          <div className="mt-2 text-rose-600">{csvResult.errors.map((e, i) => <p key={i}>{e}</p>)}</div>
                        )}
                      </div>

                      {csvResult.entries.length > 0 && (
                        <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200">
                          <table className="w-full text-xs">
                            <thead className="bg-gray-50 sticky top-0">
                              <tr>
                                <th className="px-3 py-2 text-left text-gray-500">Status</th>
                                <th className="px-3 py-2 text-left text-gray-500">Guest</th>
                                <th className="px-3 py-2 text-left text-gray-500">Property</th>
                                <th className="px-3 py-2 text-right text-gray-500">Amount</th>
                                <th className="px-3 py-2 text-right text-gray-500">Payout</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                              {csvResult.entries.map((e, i) => {
                                const prop = allProperties.find(p => p.id === e.property_id);
                                return (
                                  <tr key={i} className={!e.property_id ? 'opacity-40' : ''}>
                                    <td className="px-3 py-2">
                                      {e.property_id ? (
                                        <span className="inline-flex items-center gap-1 text-green-600">
                                          <Check className="w-3 h-3" />
                                          <span>Ready</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-amber-600">
                                          <AlertCircle className="w-3 h-3" />
                                          <span>Skip</span>
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-gray-700">{e.guest_name || '—'}</td>
                                    <td className="px-3 py-2 text-gray-700">{prop?.name || 'No match'}</td>
                                    <td className="px-3 py-2 text-right">{formatCurrency(e.amount || 0)}</td>
                                    <td className="px-3 py-2 text-right text-teal-600">{formatCurrency(e.payout_amount || 0)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      <button
                        onClick={handleCSVImport}
                        disabled={csvResult.entries.filter(e => e.property_id).length === 0}
                        className="w-full py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors flex items-center justify-center gap-2"
                      >
                        <Check className="w-4 h-4" />
                        Confirm import ({csvResult.entries.filter(e => e.property_id).length} entries)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
