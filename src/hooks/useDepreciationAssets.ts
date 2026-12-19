"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DepreciationAsset } from "@/lib/types";
import { electionsFromRows, type ConventionElections } from "@/lib/depreciation";

/** Loads the signed-in user's depreciation assets from /api/depreciation. */
export function useDepreciationAssets() {
  const [assets, setAssets] = useState<DepreciationAsset[]>([]);
  const [conventions, setConventions] = useState<ConventionElections>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch("/api/depreciation");
      const body = await res.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (!res.ok) {
        setError(typeof body.error === "string" ? body.error : "Could not load depreciation schedules.");
        setLoading(false);
        return;
      }
      const rows = (body.assets as DepreciationAsset[]) ?? [];
      setAssets(rows.map(row => ({
        ...row,
        cost_basis: Number(row.cost_basis),
        land_value: Number(row.land_value),
        recovery_years: Number(row.recovery_years),
      })));
      setConventions(electionsFromRows(body.conventions));
      setError(null);
    } catch {
      if (mine !== seq.current) return;
      setError("Could not load depreciation schedules.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the schedules when the hook mounts
    void refresh();
    // Bumping the counter on unmount makes any load still in flight drop its result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { seq.current++; };
  }, [refresh]);

  return { assets, conventions, loading, error, refresh };
}
