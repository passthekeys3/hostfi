"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Info, AlertCircle, Lock } from "lucide-react";
import { AddressAutocomplete, type AddressData } from "@/components/address-autocomplete";
import { createClient } from "@/lib/supabase/client";
import { type Plan } from "@/lib/feature-gates";
import {
  formatExtraPropertyPrice,
  profileHasLiveSubscription,
  propertyAllowance,
  type ExtraPropertyInterval,
  type PaidPlan,
} from "@/lib/extra-properties";

const PROPERTY_TYPES = [
  { value: "str", label: "Short-term rental" },
  { value: "ltr", label: "Long-term rental" },
  { value: "primary", label: "Primary residence" },
  { value: "arbitrage", label: "Arbitrage (rental arbitrage)" },
];

export function AddPropertyForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [atLimit, setAtLimit] = useState(false);
  const [limitInfo, setLimitInfo] = useState<{ count: number; max: number; plan: string; billable: boolean } | null>(null);
  const [extraNote, setExtraNote] = useState<string | null>(null);

  const cityRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  // Check property limit
  useEffect(() => {
    (async () => {
      try {
        const supabase = createClient();
        if (!supabase) return;
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data: profile } = await supabase
          .from("profiles")
          .select("plan, stripe_subscription_id, subscription_status")
          .eq("id", user.id)
          .single();
        const plan = (profile?.plan || "free") as Plan;
        const allowance = propertyAllowance({ plan, hasLiveSubscription: profileHasLiveSubscription(profile) });
        // The limit counts every property; billing counts only those not marked inactive.
        const [{ count }, { count: billedCount }] = await Promise.all([
          supabase.from("properties").select("id", { count: "exact", head: true }).eq("user_id", user.id),
          supabase
            .from("properties")
            .select("id", { count: "exact", head: true })
            .eq("user_id", user.id)
            .or("status.is.null,status.neq.inactive"),
        ]);
        const current = count || 0;
        setLimitInfo({ count: current, max: allowance.max, plan, billable: allowance.billable });
        if (current >= allowance.max) setAtLimit(true);

        // Subscribed accounts at or above the included count pay for the next property.
        if (allowance.billable && plan !== "free" && (billedCount || 0) >= allowance.included) {
          let interval: ExtraPropertyInterval = "month";
          let trialing = profile?.subscription_status === "trialing";
          try {
            const res = await fetch("/api/stripe/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({}),
            });
            if (res.ok) {
              const info = await res.json();
              if (info.billingInterval === "year") interval = "year";
              if (info.subscriptionStatus === "trialing") trialing = true;
            }
          } catch {
            // Fall back to the monthly price in the note
          }
          const price = formatExtraPropertyPrice(plan as PaidPlan, interval);
          const planName = plan === "business" ? "Business" : "Pro";
          setExtraNote(
            trialing
              ? `Free during your trial, then ${price}.`
              : `This property adds ${price} to your ${planName} plan.`
          );
        }
      } catch (error) {
        console.error("Failed to check property limit:", error);
      }
    })();
  }, []);

  const handleAddressSelect = (address: AddressData) => {
    if (cityRef.current) cityRef.current.value = address.city;
    if (stateRef.current) stateRef.current.value = address.state;
    if (zipRef.current) zipRef.current.value = address.zip;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const form = new FormData(e.currentTarget);
      const supabase = createClient();
      if (!supabase) { setError("Database not configured."); setLoading(false); return; }
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        setError("You must be logged in to add a property.");
        setLoading(false);
        return;
      }

      // Use server-side API route for property creation (enforces plan limits)
      const res = await fetch("/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name") as string,
          property_type: form.get("property_type") as string,
          address_line1: form.get("address_line1") as string,
          address_line2: (form.get("address_line2") as string) || null,
          city: form.get("city") as string,
          state: form.get("state") as string,
          zip: form.get("zip") as string,
          bedrooms: parseInt(form.get("bedrooms") as string) || 1,
          bathrooms: parseFloat(form.get("bathrooms") as string) || 1,
        }),
      });

      const result = await res.json();
      if (!res.ok) {
        setError(result.error || "Failed to create property");
        setLoading(false);
        return;
      }

      router.push("/dashboard/properties");
    } catch (err) {
      setError("Something went wrong. Please try again.");
      setLoading(false);
    }
  };

  const inputClass = "w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 text-sm transition-all";

  return (
    <>
      {atLimit && limitInfo && (
        <div className="max-w-xl mb-4 px-4 py-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 space-y-2">
          <div className="flex items-center gap-2 font-semibold">
            <Lock className="w-4 h-4 shrink-0" />
            Property limit reached ({limitInfo.count}/{limitInfo.max})
          </div>
          <p className="text-amber-700">
            Your {limitInfo.plan} plan supports up to {limitInfo.max} {limitInfo.max === 1 ? 'property' : 'properties'}.
            {limitInfo.billable ? ' Contact support@hostfi.ai to add more.' : ' Upgrade to add more.'}
            {!limitInfo.billable && ' Inactive properties count toward this limit; delete one you no longer need to free a slot.'}
          </p>
          {!limitInfo.billable && (
          <Link href="/dashboard/billing" className="inline-flex items-center gap-1.5 px-4 py-2 bg-gray-900 text-white text-xs font-semibold rounded-lg hover:bg-gray-800 transition-colors">
            Upgrade plan
          </Link>
          )}
        </div>
      )}
      {error && (
        <div className="max-w-xl mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-6 max-w-xl">
        <div>
          <label className="block text-sm font-medium mb-2">Property name</label>
          <input name="name" required placeholder="Venice Beach Unit" className={inputClass} />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Property type</label>
          <select name="property_type" className={inputClass}>
            {PROPERTY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Address</label>
          <AddressAutocomplete onSelect={handleAddressSelect} />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Address line 2</label>
          <input name="address_line2" placeholder="Unit A, Apt 3B, etc." className={inputClass} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium mb-2">City</label>
            <input ref={cityRef} name="city" required placeholder="Los Angeles" className={inputClass} />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">State</label>
            <input ref={stateRef} name="state" required placeholder="CA" maxLength={2} className={inputClass} />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">ZIP</label>
            <input ref={zipRef} name="zip" required placeholder="90001" className={inputClass} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-2">Bedrooms</label>
            <input name="bedrooms" type="number" required min={1} defaultValue={1} className={inputClass} />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">Bathrooms</label>
            <input name="bathrooms" type="number" required min={0.5} step={0.5} defaultValue={1} className={inputClass} />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Square footage</label>
          <input name="sqft" type="number" min={1} placeholder="Optional" className={inputClass} />
        </div>

        {extraNote && !atLimit && (
          <p className="flex items-start gap-2 text-sm text-gray-500">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            {extraNote}
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-3 pt-4">
          <button
            type="submit"
            disabled={loading || atLimit}
            className="w-full sm:w-auto min-h-[40px] px-5 py-2.5 bg-gray-900 text-white font-medium rounded-xl hover:bg-gray-800 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {atLimit ? "Limit reached" : loading ? "Adding..." : "Add property"}
          </button>
          <button
            type="button"
            onClick={() => router.back()}
            className="w-full sm:w-auto min-h-[36px] px-4 py-2 bg-gray-100 text-gray-700 font-medium rounded-xl hover:bg-gray-200 transition-all duration-200"
          >
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}
