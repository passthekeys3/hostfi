"use client";

import { EXPENSE_CATEGORY_CONFIG, ALL_EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/expense-categories";
import { Loader2 } from "lucide-react";
import { selectableProperties } from "@/lib/property-status";

interface CommonEditState {
  vendor: string;
  description: string;
  category: ExpenseCategory;
  property_id: string;
}

/** Vendor, description, category and property fields shared by the expense edit modals. */
export function ExpenseEditCommonFields<T extends CommonEditState>({
  editState,
  setEditState,
  properties,
  vendorPlaceholder,
  descriptionPlaceholder,
}: {
  editState: T;
  setEditState: (state: T) => void;
  properties: { id: string; name: string; status?: string | null }[];
  vendorPlaceholder: string;
  descriptionPlaceholder: string;
}) {
  return (
    <>
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1.5">Vendor</label>
        <input type="text" value={editState.vendor} onChange={e => setEditState({ ...editState, vendor: e.target.value })} placeholder={vendorPlaceholder} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1.5">Description</label>
        <input type="text" value={editState.description} onChange={e => setEditState({ ...editState, description: e.target.value })} placeholder={descriptionPlaceholder} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1.5">Category</label>
          <select value={editState.category} onChange={e => setEditState({ ...editState, category: e.target.value as ExpenseCategory })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
            {ALL_EXPENSE_CATEGORIES.map(cat => <option key={cat} value={cat}>{EXPENSE_CATEGORY_CONFIG[cat]?.label || cat}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1.5">Property</label>
          <select value={editState.property_id} onChange={e => setEditState({ ...editState, property_id: e.target.value })} className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white">
            {selectableProperties(properties, editState.property_id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
    </>
  );
}

/** Delete / Cancel / Save footer shared by the expense edit modals. */
export function ExpenseEditFooter({
  saving,
  saveDisabled,
  onDelete,
  onCancel,
  onSave,
}: {
  saving: boolean;
  saveDisabled: boolean;
  onDelete: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between">
      <button onClick={onDelete} disabled={saving} className="px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50">
        Delete
      </button>
      <div className="flex gap-2">
        <button onClick={onCancel} className="px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
        <button onClick={onSave} disabled={saving || saveDisabled} className="px-4 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors flex items-center gap-2">
          {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : 'Save changes'}
        </button>
      </div>
    </div>
  );
}
