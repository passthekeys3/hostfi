"use client";

import { entryErrorMessage } from "@/lib/property-status";
import { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import type { RecurringExpense } from "@/lib/types";
import { getCategoryConfig, FREQUENCY_LABELS, getCategoryColorClasses, type ExpenseCategory, type ExpenseFrequency } from "@/lib/expense-categories";
import { useDashboardData } from "@/hooks/useDashboardData";
import { ExpenseEditCommonFields, ExpenseEditFooter } from "@/components/expense-edit-shared";
import { formatCurrency, formatDate, cn, todayDateInput } from "@/lib/utils";
import { Plus, RefreshCw, X } from "lucide-react";
import { dayOfMonth, nextFrom, REPEAT_FREQUENCIES } from "@/lib/recurring";

import { PageHeader } from "@/components/page-header";
interface EditState {
  description: string;
  category: ExpenseCategory;
  amount: string;
  vendor: string;
  property_id: string;
  frequency: ExpenseFrequency;
  next_due_date: string;
  is_active: boolean;
  add_as_paid: boolean;
}

export default function RecurringExpensesPage() {
  const { properties, loading, refresh } = useDashboardData();
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  // Fetch recurring expenses from Supabase
  useEffect(() => {
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        if (!supabase) return;
        const { data, error } = await supabase.from('recurring_expenses').select('*').order('created_at', { ascending: false }).limit(200);
        if (error) throw error;
        setRecurringExpenses(data as RecurringExpense[]);
      } catch (error) {
        setLoadFailed(true);
        console.error('Failed to fetch recurring expenses:', error);
      }
    })();
  }, []);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  const activeExpenses = recurringExpenses.filter(e => e.is_active);
  const totalMonthly = activeExpenses.reduce((sum, e) => {
    switch (e.frequency) {
      case 'monthly': return sum + e.amount;
      case 'quarterly': return sum + e.amount / 3;
      case 'semi-annual': return sum + e.amount / 6;
      case 'annual': return sum + e.amount / 12;
      case 'weekly': return sum + e.amount * 4.33;
      default: return sum;
    }
  }, 0);

  const openEdit = (expense: RecurringExpense) => {
    setEditingId(expense.id);
    setEditState({
      description: expense.description || '',
      category: expense.category as ExpenseCategory,
      amount: expense.amount.toString(),
      vendor: expense.vendor || '',
      property_id: expense.property_id,
      frequency: expense.frequency as ExpenseFrequency,
      next_due_date: expense.next_due_date || '',
      is_active: expense.is_active,
      add_as_paid: expense.add_as_paid,
    });
    setShowEditModal(true);
  };

  const closeEdit = () => {
    setShowEditModal(false);
    setEditingId(null);
    setEditState(null);
  };

  const editingRule = recurringExpenses.find(e => e.id === editingId);
  // An active one can't start in the past: that would add every missed date at once.
  const dateInPast = Boolean(editState?.is_active && editState.next_due_date
    && editState.next_due_date !== editingRule?.next_due_date && editState.next_due_date < todayDateInput());

  const saveEdit = useCallback(async () => {
    if (!editState || !editingId || !editingRule) {
      closeEdit();
      return;
    }
    setSaving(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const changes = {
        description: editState.description,
        category: editState.category,
        amount: parseFloat(editState.amount),
        vendor: editState.vendor,
        property_id: editState.property_id,
        frequency: editState.frequency,
        is_active: editState.is_active,
        add_as_paid: editState.add_as_paid,
        // Sent only when changed, so saving can't undo a date the daily job just moved on.
        ...(editState.next_due_date !== (editingRule.next_due_date ?? '') && {
          next_due_date: editState.next_due_date,
          day_of_month: dayOfMonth(editState.next_due_date),
        }),
      };
      if (supabase) {
        const { error } = await supabase.from('recurring_expenses').update(changes).eq('id', editingId);
        if (error) throw error;
      }
      setRecurringExpenses(prev => prev.map(e => (e.id === editingId ? { ...e, ...changes } : e)));
      closeEdit();
      if (refresh) refresh();
    } catch (err) {
      console.error('Failed to update recurring expense:', err);
      alert(entryErrorMessage(err, 'Failed to save. Please try again.'));
    } finally {
      setSaving(false);
    }
  }, [editState, editingId, editingRule, refresh]);

  const deleteExpense = useCallback(async () => {
    if (!editingId) return;
    if (!confirm('Delete this recurring expense? HostFi stops adding it. Expenses already added stay in your list.')) return;
    
    setSaving(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) {
        setRecurringExpenses(prev => prev.filter(e => e.id !== editingId));
        closeEdit();
        return;
      }
      const { error } = await supabase.from('recurring_expenses').delete().eq('id', editingId);
      if (error) throw error;
      setRecurringExpenses(prev => prev.filter(e => e.id !== editingId));
      closeEdit();
      if (refresh) refresh();
    } catch (err) {
      console.error('Failed to delete recurring expense:', err);
      alert(entryErrorMessage(err, 'Could not delete this recurring expense. Please try again.'));
    } finally {
      setSaving(false);
    }
  }, [editingId, refresh]);

  const togglePause = useCallback(async () => {
    if (!editState || !editingRule) return;
    const { id, is_active, next_due_date, frequency, day_of_month } = editingRule;
    // Resuming carries on from today. Dates that passed while it was paused are not added.
    const today = todayDateInput();
    const skipTo = !is_active && next_due_date && next_due_date < today
      ? nextFrom(next_due_date, frequency, today, day_of_month ?? undefined)
      : null;
    const changes = { is_active: !is_active, ...(skipTo && { next_due_date: skipTo }) };
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (supabase) {
        const { error } = await supabase.from('recurring_expenses').update(changes).eq('id', id);
        if (error) throw error;
      }
      setEditState(prev => (prev ? { ...prev, ...changes } : prev));
      setRecurringExpenses(prev => prev.map(e => (e.id === id ? { ...e, ...changes } : e)));
      if (refresh) refresh();
    } catch (err) {
      console.error('Failed to toggle pause:', err);
      alert(entryErrorMessage(err, is_active ? 'Could not pause this recurring expense. Please try again.' : 'Could not resume this recurring expense. Please try again.'));
    }
  }, [editState, editingRule, refresh]);

  if (loading) {
    return (
      <div className="space-y-10 animate-pulse">
        <div className="h-8 w-48 bg-gray-200 rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {[1,2,3,4].map(i => <div key={i} className="h-32 bg-gray-100 rounded-2xl" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <PageHeader
        title="Recurring expenses"
        subtitle={`${activeExpenses.length} active · ~${formatCurrency(totalMonthly)}/mo`}
        back={{ href: "/dashboard/expenses", label: "Back to expenses" }}
        actions={
          <Link href="/dashboard/expenses/new?recurring=1" className="flex items-center gap-2 px-3 sm:px-5 py-2.5 bg-teal-600 text-white font-medium rounded-xl hover:bg-teal-700 transition-all duration-200 text-sm shadow-sm min-h-[44px] shrink-0">
            <Plus className="w-4 h-4" /> <span className="hidden sm:inline">Add recurring</span><span className="sm:hidden">Add</span>
          </Link>
        }
      />

      {loadFailed ? (
        <p role="alert" className="text-center py-16 text-sm text-gray-600 bg-white rounded-2xl border border-gray-100">Could not load your recurring expenses. Reload the page to try again.</p>
      ) : recurringExpenses.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
          <RefreshCw className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="font-medium text-gray-700">No recurring expenses yet</p>
          <p className="text-gray-500 text-sm mt-1">Add rent, insurance or a subscription once, and HostFi adds the next ones for you.</p>
          <Link href="/dashboard/expenses/new?recurring=1" className="inline-flex items-center gap-2 mt-4 px-5 py-2.5 bg-teal-600 text-white font-medium rounded-xl text-sm hover:bg-teal-700 transition-colors">
            <Plus className="w-4 h-4" /> Add Recurring Expense
          </Link>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-5">
        {recurringExpenses.map((expense) => {
          const catConfig = getCategoryConfig(expense.category);
          const colors = getCategoryColorClasses(catConfig.color);
          const property = properties.find(p => p.id === expense.property_id);

          return (
            <div
              key={expense.id}
              onClick={() => openEdit(expense)}
              className={cn(
                "bg-white rounded-xl sm:rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.08)] border border-gray-200/60 p-4 sm:p-6 flex gap-3 sm:gap-4 hover:shadow-md hover:translate-y-[-1px] transition-all duration-200 cursor-pointer",
                !expense.is_active && "opacity-50"
              )}
            >
              <span className={cn("flex items-center justify-center w-10 h-10 rounded-full shrink-0", colors.bg)}>
                <catConfig.icon className="w-5 h-5" />
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">{expense.description}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">{[property?.name, expense.vendor].filter(Boolean).join(' · ')}</p>
                  </div>
                  <p className="font-semibold text-sm whitespace-nowrap shrink-0">{formatCurrency(expense.amount)}</p>
                </div>
                <div className="flex items-center justify-between mt-3 gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 text-xs text-muted-foreground flex-wrap">
                    <span className="px-2 sm:px-2.5 py-0.5 rounded-full bg-gray-100 font-medium">{FREQUENCY_LABELS[expense.frequency]}</span>
                    <span className="hidden sm:inline">Next: {formatDate(expense.next_due_date)}</span>
                    {!expense.is_active && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">Paused</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Edit Recurring Expense Modal */}
      {showEditModal && editState && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={closeEdit}>
          <div role="dialog" aria-modal="true" className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto safe-area-bottom" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="text-base font-semibold text-gray-900">Edit recurring expense</h3>
              <button onClick={closeEdit} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <ExpenseEditCommonFields editState={editState} setEditState={setEditState} properties={properties} vendorPlaceholder="e.g. Spectrum, State Farm" descriptionPlaceholder="What is this recurring expense?" />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Amount</label>
                  <input type="number" step="0.01" value={editState.amount} onChange={e => setEditState({ ...editState, amount: e.target.value })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1.5">Frequency</label>
                  <select value={editState.frequency} onChange={e => setEditState({ ...editState, frequency: e.target.value as ExpenseFrequency })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                    {REPEAT_FREQUENCIES.map(key => (
                      <option key={key} value={key}>{FREQUENCY_LABELS[key]}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1.5">Next due date</label>
                <input type="date" value={editState.next_due_date} onChange={e => setEditState({ ...editState, next_due_date: e.target.value })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
                {dateInPast && <p role="alert" className="mt-1 text-xs text-rose-600">Choose today or a later date. Add missed ones from Add expense.</p>}
              </div>
              <div>
                <label htmlFor="recurring-add-as" className="block text-xs font-medium text-gray-700 mb-1.5">Add it as</label>
                <select id="recurring-add-as" value={editState.add_as_paid ? 'paid' : 'unpaid'} onChange={e => setEditState({ ...editState, add_as_paid: e.target.value === 'paid' })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
                  <option value="paid">Paid, on the day</option>
                  <option value="unpaid">Unpaid, a week before it&apos;s due</option>
                </select>
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={togglePause}
                  className={cn(
                    "px-4 py-2 text-sm font-medium rounded-lg transition-colors",
                    editState.is_active
                      ? "bg-amber-50 text-amber-700 hover:bg-amber-100"
                      : "bg-teal-50 text-teal-700 hover:bg-teal-100"
                  )}
                >
                  {editState.is_active ? 'Pause recurring' : 'Resume recurring'}
                </button>
              </div>
            </div>
            <ExpenseEditFooter saving={saving} saveDisabled={!editState.amount || !editState.next_due_date || dateInPast} onDelete={deleteExpense} onCancel={closeEdit} onSave={saveEdit} />
          </div>
        </div>
      )}
    </div>
  );
}
