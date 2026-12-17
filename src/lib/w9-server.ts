import { getServiceClient } from '@/lib/supabase/service';
import { hashW9Token, isPlausibleW9Token, isW9LinkUsable, w9HostDisplayName } from '@/lib/w9';

type ServiceClient = NonNullable<ReturnType<typeof getServiceClient>>;

export interface OpenW9Request {
  id: string;
  user_id: string;
  vendor_name: string;
}

/**
 * Finds the request for a link token by its hash. Returns null for every kind of
 * bad link (unknown, expired, cancelled, already received) so callers cannot leak which.
 */
export async function findOpenW9Request(service: ServiceClient, token: string): Promise<OpenW9Request | null> {
  if (!isPlausibleW9Token(token)) return null;
  const { data } = await service
    .from('vendor_w9_requests')
    .select('id, user_id, vendor_name, status, expires_at')
    .eq('token_hash', hashW9Token(token))
    .maybeSingle();
  if (!data || !isW9LinkUsable(data)) return null;
  return { id: data.id, user_id: data.user_id, vendor_name: data.vendor_name };
}

/** The name shown to the vendor and used in the owner's emails. Never the owner's email. */
export async function w9HostName(service: ServiceClient, userId: string): Promise<string> {
  const [{ data: profile }, { data: property }] = await Promise.all([
    service.from('profiles').select('full_name').eq('id', userId).maybeSingle(),
    service.from('properties').select('name').eq('user_id', userId).order('created_at', { ascending: true }).limit(1).maybeSingle(),
  ]);
  return w9HostDisplayName(profile?.full_name, property?.name);
}
