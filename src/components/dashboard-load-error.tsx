"use client";

import { AlertCircle } from "lucide-react";
import { useDashboardData } from "@/hooks/useDashboardData";

/** Shown above every dashboard page when the last load failed, so missing rows aren't read as real totals. */
export function DashboardLoadError() {
  const { error, refresh } = useDashboardData();
  if (!error) return null;
  return (
    <div role="alert" className="flex items-center gap-2.5 p-3 mb-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>We couldn&apos;t load your latest data, so numbers on this page may be missing or out of date.</span>
      <button type="button" onClick={refresh} className="ml-auto shrink-0 font-medium underline">Try again</button>
    </div>
  );
}
