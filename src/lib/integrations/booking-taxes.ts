import type { SupabaseClient } from '@supabase/supabase-js';

export interface BookingExpense {
  property_id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  source: 'pms_sync';
  status?: 'paid';
}

const taxDescription = (code: string) => `Taxes — Booking ${code}`;

/** Adds up provider amounts, which are in cents. */
export const sumCents = (items: Array<{ amount: number }> | undefined) =>
  (items ?? []).reduce((sum, item) => sum + (item.amount || 0), 0);

/**
 * The expense for occupancy taxes a booking platform paid out to the host, who then sends them on.
 * Those taxes are inside the payout HostFi counts as income, so without this the host's income is
 * too high. Taxes the platform kept were never income, and an expense for them would take them out
 * twice. Providers list both kinds, so compare the payout with the rest of the booking: the tax is
 * recorded only when the payout is closer to the total with it than without it.
 */
export function bookingTaxExpense({ payout, beforeTax, taxes, code, propertyId, date }: {
  /** All amounts in cents. `beforeTax` is null when the provider sent no breakdown. */
  payout: number;
  beforeTax: number | null;
  taxes: number;
  code: string;
  propertyId: string;
  date: string;
}): BookingExpense[] {
  if (!payout || beforeTax === null || taxes <= 0) return [];
  if (payout - beforeTax <= taxes / 2) return [];
  return [{
    property_id: propertyId,
    category: 'taxes',
    description: taxDescription(code),
    amount: Math.round(taxes) / 100,
    date,
    source: 'pms_sync',
    status: 'paid',
  }];
}

/** Removes a cancelled booking's tax expense. `code` is the confirmation code, or the booking id without one. */
export async function removeBookingTaxExpense(supabase: SupabaseClient, userId: string, code: string) {
  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('user_id', userId)
    .eq('source', 'pms_sync')
    .eq('description', taxDescription(code));
  if (error) console.error('Could not remove the tax expense of a cancelled booking:', error.message);
}
