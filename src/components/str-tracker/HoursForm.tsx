"use client";

import { useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CATEGORY_NOTES,
  PERSONS,
  PERSON_LABELS,
} from "@/lib/str-loophole";
import type { ParticipationCategory, ParticipationEntry, ParticipationPerson, Property } from "@/lib/types";
import { selectableProperties } from "@/lib/property-status";

export interface HoursFormValues {
  id?: string;
  property_id: string;
  work_date: string;
  person: ParticipationPerson;
  worker_name: string;
  hours: string;
  category: ParticipationCategory;
  description: string;
}

export function emptyHoursForm(propertyId: string, today: string): HoursFormValues {
  return {
    property_id: propertyId,
    work_date: today,
    person: "self",
    worker_name: "",
    hours: "",
    category: "guest_communication",
    description: "",
  };
}

export function formFromEntry(entry: ParticipationEntry): HoursFormValues {
  return {
    id: entry.id,
    property_id: entry.property_id,
    work_date: entry.work_date,
    person: entry.person,
    worker_name: entry.worker_name ?? "",
    hours: String(entry.hours),
    category: entry.category,
    description: entry.description ?? "",
  };
}

interface Props {
  initial: HoursFormValues;
  properties: Property[];
  /** Latest date that can be logged (YYYY-MM-DD). */
  maxDate: string;
  saving: boolean;
  error: string | null;
  onSubmit: (values: HoursFormValues) => void;
  onCancel: () => void;
}

const inputClass = "mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg";

export function HoursForm({ initial, properties, maxDate, saving, error, onSubmit, onCancel }: Props) {
  const [values, setValues] = useState<HoursFormValues>(initial);

  const set = <K extends keyof HoursFormValues>(key: K, value: HoursFormValues[K]) =>
    setValues(prev => ({ ...prev, [key]: value }));

  const note = CATEGORY_NOTES[values.category];

  return (
    <form
      className="bg-white border border-gray-200 rounded-xl p-5 space-y-4"
      onSubmit={e => {
        e.preventDefault();
        onSubmit(values);
      }}
    >
      <h2 className="text-lg font-semibold text-gray-900">{values.id ? "Edit hours" : "Log hours"}</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-xs text-gray-600 block">
          Property
          <select value={values.property_id} onChange={e => set("property_id", e.target.value)} className={inputClass} required>
            {selectableProperties(properties, initial.id ? initial.property_id : null).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 block">
          Date
          <input type="date" value={values.work_date} max={maxDate} onChange={e => set("work_date", e.target.value)} className={inputClass} required />
        </label>
        <label className="text-xs text-gray-600 block">
          Who did the work
          <select value={values.person} onChange={e => set("person", e.target.value as ParticipationPerson)} className={inputClass}>
            {PERSONS.map(p => <option key={p} value={p}>{PERSON_LABELS[p]}</option>)}
          </select>
        </label>
        {values.person === "other" && (
          <label className="text-xs text-gray-600 block">
            Name (cleaner, co-host, manager)
            <input type="text" value={values.worker_name} maxLength={100} onChange={e => set("worker_name", e.target.value)} className={inputClass} required />
          </label>
        )}
        <label className="text-xs text-gray-600 block">
          Hours
          <input type="number" inputMode="decimal" min="0.01" max="24" step="0.01" value={values.hours} onChange={e => set("hours", e.target.value)} className={inputClass} required />
        </label>
        <label className="text-xs text-gray-600 block">
          Task
          <select value={values.category} onChange={e => set("category", e.target.value as ParticipationCategory)} className={inputClass}>
            {CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>
      </div>
      {note && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{note}</p>}
      <label className="text-xs text-gray-600 block">
        Notes (what was done)
        <textarea value={values.description} maxLength={1000} rows={2} onChange={e => set("description", e.target.value)} className={inputClass} />
      </label>
      {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
          {saving ? "Saving…" : values.id ? "Save changes" : "Log hours"}
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">Cancel</button>
      </div>
    </form>
  );
}
