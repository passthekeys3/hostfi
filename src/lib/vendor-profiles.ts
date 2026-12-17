import { isNecExemptReason, type VendorTaxProfile } from "@/lib/nec-1099";

type ProfileRow = {
  vendor_key: unknown;
  w9_on_file: unknown;
  tin_last4: unknown;
  exempt_reason?: unknown;
};

interface ProfileQuery {
  from: (table: string) => {
    select: (columns: string) => PromiseLike<{ data: unknown[] | null; error: unknown }>;
  };
}

export function toVendorProfile(row: ProfileRow): VendorTaxProfile {
  return {
    vendorKey: row.vendor_key as string,
    w9OnFile: Boolean(row.w9_on_file),
    tinLast4: (row.tin_last4 as string | null) || null,
    exemptReason: isNecExemptReason(row.exempt_reason) ? row.exempt_reason : null,
  };
}

/**
 * Reads the host's vendor tax profiles. If the exempt_reason column has not been added yet,
 * falls back to the older columns so the page still works; `exemptionsAvailable` is false then.
 */
export async function fetchVendorProfiles(supabase: ProfileQuery): Promise<{
  profiles: VendorTaxProfile[];
  exemptionsAvailable: boolean;
  error: unknown;
}> {
  const full = await supabase.from("vendor_tax_profiles").select("vendor_key, w9_on_file, tin_last4, exempt_reason");
  if (!full.error) {
    return { profiles: ((full.data || []) as ProfileRow[]).map(toVendorProfile), exemptionsAvailable: true, error: null };
  }
  const legacy = await supabase.from("vendor_tax_profiles").select("vendor_key, w9_on_file, tin_last4");
  if (legacy.error) return { profiles: [], exemptionsAvailable: false, error: legacy.error };
  return { profiles: ((legacy.data || []) as ProfileRow[]).map(toVendorProfile), exemptionsAvailable: false, error: null };
}
