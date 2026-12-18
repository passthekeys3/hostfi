"use client";

import { useEffect, useRef, useState } from "react";
import { X, Loader2 } from "lucide-react";
import { PERMIT_TYPES, permitTypeLabel } from "@/lib/permits";
import type { PermitType, Property, PropertyPermit } from "@/lib/types";
import { selectableProperties } from "@/lib/property-status";

export interface PermitFormValues {
  id?: string;
  property_id: string;
  jurisdiction: string;
  permit_type: PermitType;
  permit_number: string;
  issued_on: string;
  expires_on: string;
  renewal_fee: string;
  renewal_url: string;
  notes: string;
}

export function emptyPermitForm(propertyId: string): PermitFormValues {
  return {
    property_id: propertyId,
    jurisdiction: "",
    permit_type: "STR permit",
    permit_number: "",
    issued_on: "",
    expires_on: "",
    renewal_fee: "",
    renewal_url: "",
    notes: "",
  };
}

export function formFromPermit(permit: PropertyPermit): PermitFormValues {
  return {
    id: permit.id,
    property_id: permit.property_id,
    jurisdiction: permit.jurisdiction,
    permit_type: permit.permit_type,
    permit_number: permit.permit_number ?? "",
    issued_on: permit.issued_on ?? "",
    expires_on: permit.expires_on ?? "",
    renewal_fee: permit.renewal_fee === null ? "" : String(permit.renewal_fee),
    renewal_url: permit.renewal_url ?? "",
    notes: permit.notes ?? "",
  };
}

interface Props {
  initial: PermitFormValues;
  properties: Property[];
  saving: boolean;
  error: string | null;
  onSubmit: (values: PermitFormValues) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

const inputClass = "w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-teal-500/20 focus:outline-none bg-white";
const labelClass = "block text-xs font-medium text-gray-700 mb-1.5";

/** Add / edit dialog for one permit. Delete is offered when editing. */
export function PermitForm({ initial, properties, saving, error, onSubmit, onDelete, onCancel }: Props) {
  const [values, setValues] = useState<PermitFormValues>(initial);
  const dialogRef = useRef<HTMLFormElement>(null);
  const cancelRef = useRef(onCancel);

  useEffect(() => { cancelRef.current = onCancel; });

  const set = <K extends keyof PermitFormValues>(key: K, value: PermitFormValues[K]) =>
    setValues(prev => ({ ...prev, [key]: value }));

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>("select, input")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const title = values.id ? "Edit permit" : "Add permit";

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/40 backdrop-blur-sm" onClick={onCancel}>
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto safe-area-bottom"
        onClick={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault();
          onSubmit(values);
        }}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h3 className="text-base font-semibold text-gray-900">{title}</h3>
          <button type="button" onClick={onCancel} aria-label="Close" className="p-2.5 hover:bg-gray-100 rounded-lg transition-colors">
            <X className="w-4 h-4 text-gray-400" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label htmlFor="permit-property" className={labelClass}>Property</label>
            <select id="permit-property" value={values.property_id} onChange={e => set("property_id", e.target.value)} className={inputClass} required>
              <option value="">Select property...</option>
              {selectableProperties(properties, initial.id ? initial.property_id : null).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="permit-type" className={labelClass}>Type</label>
              <select id="permit-type" value={values.permit_type} onChange={e => set("permit_type", e.target.value as PermitType)} className={inputClass}>
                {PERMIT_TYPES.map(t => <option key={t} value={t}>{permitTypeLabel(t)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="permit-jurisdiction" className={labelClass}>City or county</label>
              <input id="permit-jurisdiction" type="text" value={values.jurisdiction} maxLength={120} onChange={e => set("jurisdiction", e.target.value)} className={inputClass} required />
            </div>
          </div>
          <div>
            <label htmlFor="permit-number" className={labelClass}>Permit or registration number</label>
            <input id="permit-number" type="text" value={values.permit_number} maxLength={80} onChange={e => set("permit_number", e.target.value)} placeholder="Optional" className={inputClass} />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="permit-issued" className={labelClass}>Issued</label>
              <input id="permit-issued" type="date" value={values.issued_on} onChange={e => set("issued_on", e.target.value)} className={inputClass} />
            </div>
            <div>
              <label htmlFor="permit-expires" className={labelClass}>Expires</label>
              <input id="permit-expires" type="date" value={values.expires_on} min={values.issued_on || undefined} onChange={e => set("expires_on", e.target.value)} className={inputClass} />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="permit-fee" className={labelClass}>Renewal fee</label>
              <input id="permit-fee" type="number" inputMode="decimal" min="0" step="0.01" value={values.renewal_fee} onChange={e => set("renewal_fee", e.target.value)} placeholder="Optional" className={inputClass} />
            </div>
            <div>
              <label htmlFor="permit-url" className={labelClass}>Renewal link</label>
              <input id="permit-url" type="url" value={values.renewal_url} maxLength={500} onChange={e => set("renewal_url", e.target.value)} placeholder="https://" className={inputClass} />
            </div>
          </div>
          <div>
            <label htmlFor="permit-notes" className={labelClass}>Notes</label>
            <textarea id="permit-notes" value={values.notes} maxLength={1000} rows={2} onChange={e => set("notes", e.target.value)} className={inputClass} />
          </div>
          {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex items-center gap-2">
          {onDelete && (
            <button type="button" onClick={onDelete} disabled={saving} className="px-4 py-2.5 text-sm font-medium text-rose-700 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-50">
              Delete
            </button>
          )}
          <div className="flex-1" />
          <button type="button" onClick={onCancel} className="px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
          <button type="submit" disabled={saving || !values.property_id} className="px-4 py-2.5 text-sm font-medium text-white bg-teal-500 hover:bg-teal-600 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors flex items-center gap-2">
            {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : values.id ? "Save changes" : "Add permit"}
          </button>
        </div>
      </form>
    </div>
  );
}
