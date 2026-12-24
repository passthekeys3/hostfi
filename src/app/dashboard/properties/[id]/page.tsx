"use client";

import { use, useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { notFound } from "next/navigation";
import { EXPENSE_CATEGORY_CONFIG, isCashExpense } from "@/lib/expense-categories";
import { cn, getPropertyTypeLabel, formatCurrency, plural } from "@/lib/utils";
import { MapPin, Plus, Bed, Bath, Ruler, Landmark, Mail, TrendingUp, DollarSign, Pencil, X, Trash2 } from "lucide-react";
import { PropertyExportBar } from "@/components/property-export-bar";
import { useDashboardData } from "@/hooks/useDashboardData";

import { PageHeader } from "@/components/page-header";
const PROPERTY_TYPES = [
  { value: "str", label: "Short-term rental" },
  { value: "ltr", label: "Long-term rental" },
  { value: "primary", label: "Primary residence" },
  { value: "arbitrage", label: "Rental arbitrage" },
];

function getExpensesByCategory(expenses: { category: string; amount: number }[]): Record<string, number> {
  const byCategory: Record<string, number> = {};
  for (const e of expenses) {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
  }
  return byCategory;
}

export default function PropertyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { properties, expenses, revenue, loading, refresh } = useDashboardData();

  // ALL hooks before any early returns
  const [monthlySpend, setMonthlySpend] = useState<{ months: string[]; data: number[]; max: number }>({ months: [], data: [], max: 1 });
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState("str");
  const [editAddress, setEditAddress] = useState("");
  const [editAddress2, setEditAddress2] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editZip, setEditZip] = useState("");
  const [editBedrooms, setEditBedrooms] = useState("1");
  const [editBathrooms, setEditBathrooms] = useState("1");
  const [editSqft, setEditSqft] = useState("");
  const [editStatus, setEditStatus] = useState("active");

  // Compute filtered data with stable deps
  const property = useMemo(() => properties.find(p => p.id === id), [properties, id]);
  const propertyExpenses = useMemo(() => expenses.filter(e => e.property_id === id), [expenses, id]);
  // Mortgage interest is a tax-only entry (the full payment is the cash), so spend totals leave it out.
  const cashExpenses = useMemo(() => propertyExpenses.filter(isCashExpense), [propertyExpenses]);
  const propertyRevenue = useMemo(
    () => (revenue || []).filter(r => r.property_id === id).sort((a, b) => (b.check_in || b.date || '').localeCompare(a.check_in || a.date || '')),
    [revenue, id]
  );

  // Monthly spend chart — stable deps
  useEffect(() => {
    if (!property) return;
    const now = new Date();
    const monthLabels: string[] = [];
    const spendData: number[] = [];
    for (let i = 4; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthLabels.push(d.toLocaleString('en-US', { month: 'short' }));
      const monthStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthTotal = cashExpenses
        .filter(e => e.date?.startsWith(monthStr))
        .reduce((sum, e) => sum + e.amount, 0);
      spendData.push(Math.round(monthTotal * 100) / 100);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- month labels use the client clock, to avoid a server/client mismatch
    setMonthlySpend({ months: monthLabels, data: spendData, max: Math.max(...spendData, 1) });
  }, [property, cashExpenses]);

  // Populate edit form when property loads or modal opens
  useEffect(() => {
    if (property && showEditModal) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- fills the edit form when the modal opens
      setEditName(property.name);
      setEditType(property.property_type);
      setEditAddress(property.address_line1);
      setEditAddress2(property.address_line2 || "");
      setEditCity(property.city);
      setEditState(property.state);
      setEditZip(property.zip);
      setEditBedrooms(String(property.bedrooms));
      setEditBathrooms(String(property.bathrooms));
      setEditSqft(property.sqft ? String(property.sqft) : "");
      setEditStatus(property.status || "active");
      setEditError(null);
      setDeleteError(null);
      setShowDeleteConfirm(false);
    }
  }, [property, showEditModal]);

  // EARLY RETURNS after all hooks
  if (loading) {
    return (
      <div className="space-y-10 animate-pulse">
        <div className="h-8 w-64 bg-gray-200 rounded-lg" />
        <div className="h-40 bg-gray-100 rounded-2xl" />
        <div className="grid grid-cols-3 gap-5">
          {[1,2,3].map(i => <div key={i} className="h-24 bg-gray-100 rounded-2xl" />)}
        </div>
      </div>
    );
  }

  if (!property) return notFound();

  const expensesByCategory = getExpensesByCategory(cashExpenses);
  const totalExpenses = cashExpenses.reduce((sum, e) => sum + e.amount, 0);
  const totalRevenue = propertyRevenue.reduce((sum, r) => sum + (r.amount ?? 0), 0);
  const totalNetRevenue = propertyRevenue.reduce((sum, r) => sum + (r.payout_amount ?? r.amount ?? 0), 0);
  const netProfit = totalNetRevenue - totalExpenses;
  const { months, data: spendData, max: maxSpend } = monthlySpend;
  const topCategories = Object.entries(expensesByCategory).sort(([, a], [, b]) => b - a).slice(0, 3);

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditLoading(true);
    setEditError(null);
    try {
      // Saved through the API so a status change also updates extra-property billing
      // (inactive properties are not billed).
      const res = await fetch("/api/properties", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name: editName,
          property_type: editType,
          address_line1: editAddress,
          address_line2: editAddress2 || null,
          city: editCity,
          state: editState,
          zip: editZip,
          bedrooms: parseInt(editBedrooms) || 1,
          bathrooms: parseFloat(editBathrooms) || 1,
          sqft: editSqft ? parseInt(editSqft) : null,
          status: editStatus,
        }),
      });

      if (!res.ok) {
        const result = await res.json().catch(() => ({}));
        setEditError(result.error || "Failed to save.");
        setEditLoading(false);
        return;
      }
      refresh?.();
      setShowEditModal(false);
    } catch {
      setEditError("Something went wrong.");
    } finally {
      setEditLoading(false);
    }
  };

  const handleDelete = async () => {
    setDeleteLoading(true);
    setDeleteError(null);
    try {
      // Delete through the API so extra-property billing is updated server-side.
      const res = await fetch(`/api/properties?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) {
        const result = await res.json().catch(() => ({}));
        setDeleteError(result.error || "Failed to delete.");
        setDeleteLoading(false);
        return;
      }
      router.push("/dashboard/properties");
    } catch {
      setDeleteError("Failed to delete.");
      setDeleteLoading(false);
    }
  };

  const inputClass = "w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 text-sm transition-all";

  return (
    <div className="space-y-10">
      <PageHeader
        title={property.name}
        back={{ href: "/dashboard/properties", label: "Back to properties" }}
        subtitle={
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className={cn("w-2 h-2 rounded-full", property.status === 'active' ? 'bg-teal-500' : 'bg-gray-300')} />
              <span className="text-xs text-muted-foreground capitalize">{property.status}</span>
            </div>
            <div className="flex items-start gap-1.5 text-muted-foreground text-sm">
              <MapPin className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{property.address_line1}{property.address_line2 ? `, ${property.address_line2}` : ''}, {property.city}, {property.state} {property.zip}</span>
            </div>
          </div>
        }
        actions={
          <button
            onClick={() => setShowEditModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors min-h-[44px]"
          >
            <Pencil className="w-4 h-4" aria-hidden="true" /> Edit property
          </button>
        }
      />

      {/* Property Details */}
      <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-4">Property details</p>
        <div className="flex flex-wrap gap-6">
          <div className="flex items-center gap-2 text-sm">
            <Bed className="w-4 h-4 text-muted-foreground" />
            <span className="font-semibold">{property.bedrooms}</span>
            <span className="text-muted-foreground">bed</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Bath className="w-4 h-4 text-muted-foreground" />
            <span className="font-semibold">{property.bathrooms}</span>
            <span className="text-muted-foreground">bath</span>
          </div>
          {property.sqft && (
            <div className="flex items-center gap-2 text-sm">
              <Ruler className="w-4 h-4 text-muted-foreground" />
              <span className="font-semibold">{property.sqft.toLocaleString()}</span>
              <span className="text-muted-foreground">sqft</span>
            </div>
          )}
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Type:</span>
            <span className="font-semibold">{getPropertyTypeLabel(property.property_type)}</span>
          </div>
        </div>
      </div>

      {/* Export & Share */}
      <PropertyExportBar
        property={property}
        expenses={cashExpenses}
        expensesByCategory={expensesByCategory}
        totalExpenses={totalExpenses}
      />

      {/* Stats row — no duplicate Type, replaced with Bookings */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-5">
        <div className="bg-white rounded-xl sm:rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-4 sm:p-6">
          <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-muted-foreground">Bookings</p>
          <p className="text-base sm:text-lg font-semibold mt-1">{propertyRevenue.length}</p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-4 sm:p-6">
          <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-muted-foreground">Revenue</p>
          <p className="text-base sm:text-lg font-semibold mt-1">{formatCurrency(totalNetRevenue)}</p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-4 sm:p-6">
          <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-muted-foreground">Expenses</p>
          <p className="text-base sm:text-lg font-semibold mt-1">{formatCurrency(totalExpenses)}</p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-4 sm:p-6">
          <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-muted-foreground">Net profit</p>
          <p className={cn("text-base sm:text-lg font-semibold mt-1", netProfit >= 0 ? "text-teal-600" : "text-rose-600")}>{netProfit >= 0 ? '' : '-'}{formatCurrency(Math.abs(netProfit))}</p>
        </div>
      </div>

      {/* Revenue Summary */}
      {propertyRevenue.length > 0 && (
        <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-gray-500 flex items-center gap-2">
              <TrendingUp className="w-4 h-4" /> Revenue
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-gray-100">
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Gross revenue</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{formatCurrency(totalRevenue)}</p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Net payouts</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{formatCurrency(totalNetRevenue)}</p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Bookings</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{propertyRevenue.length}</p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Net profit</p>
              <p className={cn("text-lg font-bold mt-1", netProfit >= 0 ? "text-teal-600" : "text-rose-600")}>
                {netProfit >= 0 ? '' : '-'}{formatCurrency(Math.abs(netProfit))}
              </p>
            </div>
          </div>
          <div className="divide-y divide-gray-50">
            {propertyRevenue.slice(0, 10).map((r, i) => (
              <div key={r.id || i} className="px-6 py-3.5 flex items-center justify-between hover:bg-gray-50/50 transition-colors">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 truncate">{r.guest_name || 'Guest'}</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs text-gray-500">
                      {r.check_in ? new Date(r.check_in + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}
                      {r.check_out ? ` → ${new Date(r.check_out + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
                    </span>
                    {r.platform && r.platform !== 'other' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 capitalize">{r.platform === 'booking_com' ? 'Booking.com' : r.platform}</span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0 ml-4">
                  <p className="text-sm font-semibold text-gray-900">{formatCurrency(r.amount ?? 0)}</p>
                  {(r.platform_fee ?? 0) > 0 && (
                    <p className="text-[11px] text-gray-500">-{formatCurrency(r.platform_fee ?? 0)} fees</p>
                  )}
                </div>
              </div>
            ))}
            {propertyRevenue.length > 10 && (
              <div className="px-6 py-3 text-center">
                <Link href="/dashboard/revenue" className="text-xs font-medium text-teal-600 hover:text-teal-700">View all {plural(propertyRevenue.length, "booking")} →</Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Expenses */}
      {propertyExpenses.length > 0 && (
        <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-gray-500 flex items-center gap-2">
              <DollarSign className="w-4 h-4" /> Expenses
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-px bg-gray-100">
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Total expenses</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{formatCurrency(totalExpenses)}</p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Transactions</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{propertyExpenses.length}</p>
            </div>
            <div className="bg-white p-4 col-span-2 sm:col-span-1">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500">Top category</p>
              <p className="text-lg font-bold text-gray-900 mt-1">{topCategories.length > 0 ? (EXPENSE_CATEGORY_CONFIG[topCategories[0][0] as keyof typeof EXPENSE_CATEGORY_CONFIG]?.label || topCategories[0][0]) : '—'}</p>
            </div>
          </div>
          {topCategories.length > 0 && (
            <div className="px-6 py-3 border-b border-gray-100 flex flex-wrap gap-3">
              {topCategories.map(([cat, amount]) => {
                const config = EXPENSE_CATEGORY_CONFIG[cat as keyof typeof EXPENSE_CATEGORY_CONFIG];
                const CatIcon = config?.icon;
                return (
                  <div key={cat} className="flex items-center gap-1.5 text-xs">
                    {CatIcon && <CatIcon className="w-3.5 h-3.5 text-gray-400" />}
                    <span className="text-gray-500">{config?.label}:</span>
                    <span className="font-semibold text-gray-700">{formatCurrency(amount)}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="divide-y divide-gray-50">
            {propertyExpenses.slice(0, 10).map((e, i) => {
              const config = EXPENSE_CATEGORY_CONFIG[e.category as keyof typeof EXPENSE_CATEGORY_CONFIG];
              const CatIcon = config?.icon;
              return (
                <div key={e.id || i} className="px-6 py-3.5 flex items-center justify-between hover:bg-gray-50/50 transition-colors">
                  <div className="min-w-0 flex-1 flex items-center gap-3">
                    {CatIcon && (
                      <div className="w-8 h-8 rounded-lg bg-gray-50 flex items-center justify-center shrink-0">
                        <CatIcon className="w-4 h-4 text-gray-400" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{e.vendor || e.description}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-xs text-gray-500">
                          {e.date ? new Date(e.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 capitalize">{config?.label || e.category}</span>
                      </div>
                    </div>
                  </div>
                  <p className="text-sm font-semibold text-gray-900 shrink-0 ml-4">{formatCurrency(e.amount)}</p>
                </div>
              );
            })}
            {propertyExpenses.length > 10 && (
              <div className="px-6 py-3 text-center">
                <Link href="/dashboard/expenses" className="text-xs font-medium text-teal-600 hover:text-teal-700">View all {plural(propertyExpenses.length, "expense")} →</Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Monthly spend chart */}
      {spendData.some(v => v > 0) && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-gray-500">Monthly spend</h2>
            <span className="text-[11px] text-gray-500">Last 5 months</span>
          </div>
          <div className="flex items-end gap-4" style={{ height: 200 }}>
            {months.map((month, i) => {
              const isCurrent = i === months.length - 1;
              const barHeight = Math.max(Math.round((spendData[i] / maxSpend) * 140), 24);
              return (
                <div key={month} className="flex-1 flex flex-col items-center justify-end h-full">
                  <span className={cn("text-xs font-semibold tabular-nums mb-2", isCurrent ? "text-gray-900" : "text-gray-500")}>
                    {formatCurrency(spendData[i])}
                  </span>
                  <div className={cn("w-full max-w-[52px] rounded-t-lg", isCurrent ? "bg-teal-500" : "bg-teal-200")} style={{ height: barHeight }} />
                  <span className={cn("text-xs font-medium mt-3", isCurrent ? "text-teal-600" : "text-gray-500")}>{month}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Data Sources */}
      <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-gray-500">Data sources</h2>
          <Link href="/dashboard/integrations" className="text-xs text-accent hover:underline font-medium">Manage →</Link>
        </div>
        <p className="text-sm text-muted-foreground mb-4">Connect integrations to automatically track expenses for this property.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard/integrations" className="inline-flex items-center gap-2 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-100 transition-colors min-h-[44px]">
            <Landmark className="w-3.5 h-3.5" /> Connect Bank
          </Link>
          <Link href="/dashboard/settings" className="inline-flex items-center gap-2 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-100 transition-colors min-h-[44px]">
            <Mail className="w-3.5 h-3.5" /> Forward Bills
          </Link>
          <Link href="/dashboard/expenses/new" className="inline-flex items-center gap-2 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-100 transition-colors min-h-[44px]">
            <Plus className="w-3.5 h-3.5" /> Add Manually
          </Link>
        </div>
      </div>

      {/* Edit Modal */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowEditModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Edit property</h2>
              <button onClick={() => setShowEditModal(false)} className="p-2 hover:bg-gray-100 rounded-lg min-w-[36px] min-h-[36px] flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{editError}</div>
            )}

            <form onSubmit={handleEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1.5">Property name</label>
                <input value={editName} onChange={e => setEditName(e.target.value)} required className={inputClass} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">Type</label>
                <select value={editType} onChange={e => setEditType(e.target.value)} className={inputClass}>
                  {PROPERTY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">Status</label>
                <select value={editStatus} onChange={e => setEditStatus(e.target.value)} className={inputClass}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Inactive properties keep their history and are not billed as extra properties. They still count toward your plan&apos;s property limit.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">Address</label>
                <input value={editAddress} onChange={e => setEditAddress(e.target.value)} required className={inputClass} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">Address line 2</label>
                <input value={editAddress2} onChange={e => setEditAddress2(e.target.value)} placeholder="Unit, Apt, etc." className={inputClass} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1.5">City</label>
                  <input value={editCity} onChange={e => setEditCity(e.target.value)} required className={inputClass} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">State</label>
                  <input value={editState} onChange={e => setEditState(e.target.value)} required maxLength={2} className={inputClass} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">ZIP</label>
                  <input value={editZip} onChange={e => setEditZip(e.target.value)} required className={inputClass} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Beds</label>
                  <input type="number" min={1} value={editBedrooms} onChange={e => setEditBedrooms(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">Baths</label>
                  <input type="number" min={1} step={0.5} value={editBathrooms} onChange={e => setEditBathrooms(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">Sqft</label>
                  <input type="number" min={1} value={editSqft} onChange={e => setEditSqft(e.target.value)} placeholder="Optional" className={inputClass} />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button type="submit" disabled={editLoading} className="flex-1 px-4 py-2.5 bg-teal-600 text-white font-medium rounded-xl hover:bg-teal-700 transition-colors min-h-[44px] disabled:opacity-50">
                  {editLoading ? "Saving..." : "Save changes"}
                </button>
                <button type="button" onClick={() => setShowDeleteConfirm(true)} className="px-4 py-2.5 bg-red-50 text-red-600 font-medium rounded-xl hover:bg-red-100 transition-colors min-h-[44px] flex items-center gap-2">
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              </div>
            </form>

            {showDeleteConfirm && (
              <div className="border-t border-gray-200 pt-4 mt-2">
                <p className="text-sm text-red-600 font-medium mb-3">
                  Delete &ldquo;{property.name}&rdquo;? This can&apos;t be undone. A property with expenses, revenue or other records can&apos;t be deleted; set its status to Inactive instead.
                </p>
                {deleteError && (
                  <div role="alert" className="mb-3 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{deleteError}</div>
                )}
                <div className="flex gap-3">
                  <button onClick={handleDelete} disabled={deleteLoading} className="px-4 py-2.5 bg-red-600 text-white font-medium rounded-xl hover:bg-red-700 transition-colors min-h-[44px] disabled:opacity-50">
                    {deleteLoading ? "Deleting..." : "Yes, delete"}
                  </button>
                  <button onClick={() => setShowDeleteConfirm(false)} className="px-4 py-2.5 bg-gray-100 text-gray-700 font-medium rounded-xl hover:bg-gray-200 transition-colors min-h-[44px]">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
