"use client";

import { useMemo, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { PermitForm, emptyPermitForm, formFromPermit, type PermitFormValues } from "@/components/permits/PermitForm";
import { selectableProperties } from "@/lib/property-status";
import { PermitStatusBadge } from "@/components/permits/PermitStatusBadge";
import { useDashboardData } from "@/hooks/useDashboardData";
import { usePermits } from "@/hooks/usePermits";
import { formatCurrency, formatDate, todayDateInput } from "@/lib/utils";
import { groupPermitsByProperty, permitStatus, permitTypeLabel } from "@/lib/permits";
import type { PropertyPermit } from "@/lib/types";

export default function PermitsPage() {
  const { properties, loading: dataLoading } = useDashboardData();
  const { permits, loading: permitsLoading, error: permitsError, refresh } = usePermits();

  const [form, setForm] = useState<PermitFormValues | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const today = todayDateInput();
  const grouped = useMemo(() => groupPermitsByProperty(permits), [permits]);
  const needAttention = useMemo(
    () => permits.filter(p => {
      const key = permitStatus(p.expires_on, today).key;
      return key === "expired" || key === "soon30";
    }).length,
    [permits, today]
  );

  const closeForm = () => {
    setForm(null);
    setFormError(null);
  };

  const startAdd = (propertyId?: string) => {
    setForm(emptyPermitForm(propertyId ?? selectableProperties(properties)[0]?.id ?? ""));
    setFormKey(k => k + 1);
    setFormError(null);
  };

  const startEdit = (permit: PropertyPermit) => {
    setForm(formFromPermit(permit));
    setFormKey(k => k + 1);
    setFormError(null);
  };

  const submit = async (values: PermitFormValues) => {
    setSaving(true);
    setFormError(null);
    const payload = {
      property_id: values.property_id,
      jurisdiction: values.jurisdiction,
      permit_type: values.permit_type,
      permit_number: values.permit_number || null,
      issued_on: values.issued_on || null,
      expires_on: values.expires_on || null,
      renewal_fee: values.renewal_fee === "" ? null : values.renewal_fee,
      renewal_url: values.renewal_url || null,
      notes: values.notes || null,
    };
    try {
      const res = await fetch(values.id ? `/api/permits/${values.id}` : "/api/permits", {
        method: values.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(typeof body.error === "string" ? body.error : "Could not save the permit.");
      } else {
        await refresh();
        setNote(values.id ? "Saved your changes." : "Permit added.");
        closeForm();
      }
    } catch {
      setFormError("Could not save the permit. Check your connection and try again.");
    }
    setSaving(false);
  };

  const remove = async (id: string, label: string) => {
    if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch(`/api/permits/${id}`, { method: "DELETE" });
      if (res.ok) {
        await refresh();
        setNote("Permit deleted.");
        closeForm();
      } else {
        const body = await res.json().catch(() => ({}));
        setFormError(typeof body.error === "string" ? body.error : "Could not delete the permit.");
      }
    } catch {
      setFormError("Could not delete the permit. Check your connection and try again.");
    }
    setSaving(false);
  };

  const loading = dataLoading || permitsLoading;

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Permits"
        subtitle="Keep your city and county permit, license and registration numbers and renewal dates in one place. HostFi emails you 60, 30 and 7 days before one expires and on the day it does."
        actions={
          <button
            type="button"
            onClick={() => startAdd()}
            disabled={properties.length === 0}
            className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-40"
          >
            Add permit
          </button>
        }
      />

      {permitsError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{permitsError}</p>}
      {note && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{note}</p>}
      {needAttention > 0 && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {needAttention} {needAttention === 1 ? "permit is" : "permits are"} expired or expires within 30 days.
        </p>
      )}

      {form && (
        <PermitForm
          key={`${form.id ?? "new"}-${formKey}`}
          initial={form}
          properties={properties}
          saving={saving}
          error={formError}
          onSubmit={submit}
          onDelete={form.id ? () => remove(form.id as string, `the ${form.permit_type} for ${form.jurisdiction || "this property"}`) : undefined}
          onCancel={closeForm}
        />
      )}

      {loading ? (
        <p className="text-sm text-gray-500">Loading your permits…</p>
      ) : properties.length === 0 ? (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-xl p-6">Add a property to start tracking its permits.</p>
      ) : (
        properties.map(property => {
          const rows = grouped.get(property.id) ?? [];
          return (
            <section key={property.id} className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-gray-900">{property.name}</h2>
                <button type="button" onClick={() => startAdd(property.id)} className="px-3 py-1.5 text-sm font-medium border border-gray-200 rounded-lg hover:bg-gray-50">
                  Add permit
                </button>
              </div>
              {rows.length === 0 ? (
                <p className="text-sm text-gray-600">No permits recorded for this property yet.</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {rows.map(permit => (
                    <li key={permit.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium text-gray-900">
                          {permitTypeLabel(permit.permit_type)}
                          <span className="font-normal text-gray-600"> · {permit.jurisdiction}</span>
                        </p>
                        <p className="text-xs text-gray-600">
                          {permit.permit_number ? <>No. {permit.permit_number} · </> : null}
                          {permit.expires_on ? <>Expires {formatDate(permit.expires_on)}</> : <>No expiry date</>}
                          {permit.renewal_fee !== null ? <> · Renewal {formatCurrency(permit.renewal_fee)}</> : null}
                        </p>
                        {permit.notes && <p className="text-xs text-gray-500 break-words">{permit.notes}</p>}
                        {permit.renewal_url && /^https?:\/\//i.test(permit.renewal_url) && (
                          <a href={permit.renewal_url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-teal-700 hover:underline">
                            Renewal page
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <PermitStatusBadge expiresOn={permit.expires_on} today={today} />
                        <button type="button" onClick={() => startEdit(permit)} className="px-3 py-1.5 text-sm font-medium border border-gray-200 rounded-lg hover:bg-gray-50">
                          Edit
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
