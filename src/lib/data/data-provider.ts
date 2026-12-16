/**
 * Data Provider — Unified data access layer
 * 
 * All data is fetched from Supabase. No demo mode — users sign up for free.
 */

// Types
// Re-export types from the canonical types file
export type { Property, Expense } from '@/lib/types';

export interface RecurringExpense {
  id: string;
  property_id: string;
  user_id?: string;
  category: string;
  description: string;
  amount: number;
  frequency: 'monthly' | 'quarterly' | 'annual';
  next_due: string;
  vendor?: string;
  auto_pay: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface RevenueEntry {
  id: string;
  property_id: string;
  user_id?: string;
  platform?: string;
  source?: string;
  amount: number;
  payout_amount?: number;
  platform_fee?: number;
  date: string;
  check_in?: string;
  check_out?: string;
  nights?: number;
  guest_name?: string;
  confirmation_code?: string;
  payout_date?: string;
  description?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Recent calendar months for an empty report picker. Computed at call time. */
export function recentReportMonths(count = 3, now = new Date()) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return { key, label: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}` };
  });
}
