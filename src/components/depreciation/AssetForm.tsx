"use client";

import { useEffect, useMemo, useState } from "react";
import { Info } from "lucide-react";
import {
  ASSET_CLASSES,
  ASSET_CLASS_LABELS,
  allowedRecoveryYears,
  bonusAvailable,
  bonusPercentFor,
  defaultRecoveryYears,
  type AssetClass,
} from "@/lib/depreciation";
import type { DepreciationAsset, Property } from "@/lib/types";
import { selectableProperties } from "@/lib/property-status";

export interface AssetFormValues {
  id?: string;
  property_id: string;
  expense_id: string | null;
  name: string;
  asset_class: AssetClass;
  cost_basis: string;
  land_value: string;
  placed_in_service: string;
  recovery_years: number;
  bonus: boolean;
  disposed_on: string;
  notes: string;
}

export function emptyAssetForm(propertyId: string, buildingLife: 27.5 | 39): AssetFormValues {
  return {
    property_id: propertyId,
    expense_id: null,
    name: "",
    asset_class: "furniture_appliances",
    cost_basis: "",
    land_value: "",
    placed_in_service: "",
    recovery_years: defaultRecoveryYears("furniture_appliances", buildingLife),
    bonus: false,
    disposed_on: "",
    notes: "",
  };
}

export function formFromAsset(asset: DepreciationAsset): AssetFormValues {
  return {
    id: asset.id,
    property_id: asset.property_id,
    expense_id: asset.expense_id,
    name: asset.name,
    asset_class: asset.asset_class,
    cost_basis: String(asset.cost_basis),
    land_value: asset.land_value ? String(asset.land_value) : "",
    placed_in_service: asset.placed_in_service,
    recovery_years: asset.recovery_years,
    bonus: asset.bonus,
    disposed_on: asset.disposed_on ?? "",
    notes: asset.notes ?? "",
  };
}

interface Props {
  initial: AssetFormValues;
  properties: Property[];
  /** Suggested building life per property id. */
  buildingLife: Record<string, 27.5 | 39>;
  saving: boolean;
  error: string | null;
  onSubmit: (values: AssetFormValues) => void;
  onCancel: () => void;
}

const inputClass = "mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg";

export function AssetForm({ initial, properties, buildingLife, saving, error, onSubmit, onCancel }: Props) {
  const [values, setValues] = useState<AssetFormValues>(initial);
  // Once the host picks a recovery period by hand, class/property changes stop resetting it.
  const [lifeTouched, setLifeTouched] = useState(Boolean(initial.id));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the form when a different asset is passed in
    setValues(initial);
    setLifeTouched(Boolean(initial.id));
  }, [initial]);

  const property = properties.find(p => p.id === values.property_id);
  const isArbitrage = property?.property_type === "arbitrage";
  const classes = ASSET_CLASSES.filter(c => !(isArbitrage && c === "building"));
  const lives = allowedRecoveryYears(values.asset_class);
  const suggested = buildingLife[values.property_id] ?? 27.5;

  const bonusOk = useMemo(
    () => bonusAvailable(values.recovery_years, values.placed_in_service),
    [values.recovery_years, values.placed_in_service]
  );
  const bonusPct = values.placed_in_service ? bonusPercentFor(values.placed_in_service) : null;

  const set = <K extends keyof AssetFormValues>(key: K, value: AssetFormValues[K]) =>
    setValues(prev => ({ ...prev, [key]: value }));

  const changeProperty = (propertyId: string) => {
    setValues(prev => {
      const next = { ...prev, property_id: propertyId };
      const nextProp = properties.find(p => p.id === propertyId);
      if (nextProp?.property_type === "arbitrage" && prev.asset_class === "building") next.asset_class = "improvement";
      if (!lifeTouched) next.recovery_years = defaultRecoveryYears(next.asset_class, buildingLife[propertyId] ?? 27.5);
      return next;
    });
  };

  const changeClass = (assetClass: AssetClass) => {
    setValues(prev => {
      const next = { ...prev, asset_class: assetClass };
      const allowed = allowedRecoveryYears(assetClass);
      if (!lifeTouched || !allowed.includes(prev.recovery_years as never)) {
        next.recovery_years = defaultRecoveryYears(assetClass, buildingLife[prev.property_id] ?? 27.5);
      }
      if (assetClass !== "building") next.land_value = "";
      return next;
    });
  };

  return (
    <form
      className="bg-white border border-gray-200 rounded-xl p-5 space-y-4"
      onSubmit={e => {
        e.preventDefault();
        onSubmit({ ...values, bonus: values.bonus && bonusOk });
      }}
    >
      <h2 className="text-lg font-semibold text-gray-900">{values.id ? "Edit asset" : "Add asset"}</h2>
      {values.expense_id && !values.id && (
        <p className="text-sm text-gray-700 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
          Prefilled from an improvement expense. Once saved, that expense is covered by this asset and is not deducted separately.
        </p>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-xs text-gray-600 block">
          Property
          <select value={values.property_id} onChange={e => changeProperty(e.target.value)} className={inputClass} required disabled={Boolean(values.expense_id)}>
            {selectableProperties(properties, initial.id || initial.expense_id ? initial.property_id : null).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 block">
          Asset class
          <select value={values.asset_class} onChange={e => changeClass(e.target.value as AssetClass)} className={inputClass}>
            {classes.map(c => <option key={c} value={c}>{ASSET_CLASS_LABELS[c]}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 block sm:col-span-2">
          Name
          <input value={values.name} onChange={e => set("name", e.target.value)} className={inputClass} required maxLength={200} placeholder="Roof replacement, living room sofa, back fence" />
        </label>
        <label className="text-xs text-gray-600 block">
          Cost basis ($)
          <input inputMode="decimal" value={values.cost_basis} onChange={e => set("cost_basis", e.target.value)} className={inputClass} required />
        </label>
        {values.asset_class === "building" && (
          <label className="text-xs text-gray-600 block">
            Land value ($, not depreciable)
            <input inputMode="decimal" value={values.land_value} onChange={e => set("land_value", e.target.value)} className={inputClass} placeholder="0" />
          </label>
        )}
        <label className="text-xs text-gray-600 block">
          Placed in service
          <input type="date" value={values.placed_in_service} onChange={e => set("placed_in_service", e.target.value)} className={inputClass} required />
        </label>
        <label className="text-xs text-gray-600 block">
          Recovery period
          <select
            value={values.recovery_years}
            onChange={e => { setLifeTouched(true); set("recovery_years", Number(e.target.value)); }}
            className={inputClass}
          >
            {lives.map(y => <option key={y} value={y}>{y} years{(values.asset_class === "building" || values.asset_class === "improvement") && (y === 27.5 || y === 39) && y === suggested ? " (suggested)" : ""}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 block">
          Disposed on (optional)
          <input type="date" value={values.disposed_on} onChange={e => set("disposed_on", e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs text-gray-600 block">
          Notes (optional)
          <input value={values.notes} onChange={e => set("notes", e.target.value)} className={inputClass} maxLength={2000} />
        </label>
      </div>

      <div>
        <label className={`flex items-center gap-2 text-sm ${bonusOk ? "text-gray-800" : "text-gray-400"}`}>
          <input
            type="checkbox"
            checked={values.bonus && bonusOk}
            disabled={!bonusOk}
            onChange={e => set("bonus", e.target.checked)}
          />
          Take bonus depreciation
          <span
            title="The bonus percentage depends on when you acquired the property. HostFi uses the placed-in-service date as a proxy for the acquisition date."
            aria-label="The bonus percentage depends on when you acquired the property. HostFi uses the placed-in-service date as a proxy for the acquisition date."
            className="inline-flex"
          >
            <Info className="w-3.5 h-3.5 text-gray-400" aria-hidden="true" />
          </span>
        </label>
        <p className="text-xs text-gray-500 mt-1">
          {values.recovery_years === 27.5 || values.recovery_years === 39
            ? "Bonus depreciation is not available for 27.5 and 39-year property."
            : bonusPct === null
              ? "Pick a placed-in-service date to see the bonus percentage."
              : bonusPct === 0
                ? "Bonus is not available for property placed in service before September 28, 2017."
                : `${bonusPct}% bonus applies for this date (placed-in-service date used as a proxy for the acquisition date). It is taken in the first year; the rest is depreciated normally.`}
        </p>
      </div>

      {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="px-3 py-2 text-sm font-medium text-white bg-gray-900 rounded-lg disabled:opacity-50">
          {saving ? "Saving…" : values.id ? "Save changes" : "Add asset"}
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-2 text-sm font-medium border border-gray-200 rounded-lg">
          Cancel
        </button>
      </div>
    </form>
  );
}
