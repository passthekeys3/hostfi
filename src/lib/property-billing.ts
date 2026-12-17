import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Plan } from '@/lib/feature-gates';
import { stripe } from '@/lib/stripe';
import {
  profileHasLiveSubscription,
  propertyAllowance,
  reconcileExtraProperties,
  type PropertyAllowance,
  type ReconcileResult,
} from '@/lib/extra-properties';
import { isLiveSubscriptionStatus } from '@/lib/stripe-sync';

/** Server-side only. All billing reads/writes use the service-role client. */

export const BILLING_UPDATE_FAILED_MESSAGE =
  "We couldn't update your billing for the extra property. Try again.";

/**
 * True for the database's refusal when a user's property allowance is used up
 * (trigger properties_enforce_allowance, migration 20261230_property_allowance_guard.sql).
 * It backs up the app's own count check, which two simultaneous requests could both pass.
 */
export function isPropertyLimitError(error: unknown): boolean {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message.includes('hostfi_property_limit');
}

export interface UserAllowance extends PropertyAllowance {
  plan: Plan;
  subscriptionId: string | null;
}

export async function getUserAllowance(supabase: SupabaseClient, userId: string): Promise<UserAllowance> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('plan, stripe_subscription_id, subscription_status')
    .eq('id', userId)
    .single();
  const plan = (profile?.plan || 'free') as Plan;
  const hasLiveSubscription = profileHasLiveSubscription(profile);
  return {
    plan,
    subscriptionId: hasLiveSubscription ? (profile?.stripe_subscription_id as string) : null,
    ...propertyAllowance({ plan, hasLiveSubscription }),
  };
}

export async function countProperties(supabase: SupabaseClient, userId: string): Promise<number> {
  const { count } = await supabase
    .from('properties')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  return count ?? 0;
}

/**
 * Bring the Stripe extra-property line in line with the user's current property count.
 * Throws if Stripe fails; callers decide whether that is fatal.
 */
export async function reconcileBillingForUser(
  supabase: SupabaseClient,
  userId: string,
  allowance?: UserAllowance
): Promise<ReconcileResult | null> {
  const current = allowance ?? (await getUserAllowance(supabase, userId));
  if (!current.billable || !current.subscriptionId) return null;
  if (!stripe) throw new Error('Stripe not configured');

  const subscription = await stripe.subscriptions.retrieve(current.subscriptionId);
  if (!isLiveSubscriptionStatus(subscription.status)) return null;

  const count = await countProperties(supabase, userId);
  return reconcileExtraProperties(stripe, subscription as Stripe.Subscription, current.plan, count);
}

export interface InsertWithBillingResult {
  status: 'inserted' | 'limit' | 'error' | 'billing_failed';
  property?: Record<string, unknown>;
  error?: unknown;
  allowance: UserAllowance;
}

/**
 * Insert a property while enforcing the allowance, then bill for it if it is above the
 * included count.
 *
 * rollbackOnBillingFailure = true (the app's own create route): the new property is
 * deleted again and 'billing_failed' returned, so an unbilled extra never exists.
 * false (PMS webhooks): the failure is logged and the property is kept; the caller's
 * webhook retry or the next reconcile will bill it. Either way the allowance is respected.
 */
export async function insertPropertyWithBilling(
  supabase: SupabaseClient,
  userId: string,
  row: Record<string, unknown>,
  options: { rollbackOnBillingFailure: boolean }
): Promise<InsertWithBillingResult> {
  const allowance = await getUserAllowance(supabase, userId);
  const before = await countProperties(supabase, userId);
  if (before >= allowance.max) return { status: 'limit', allowance };

  const { data, error } = await supabase
    .from('properties')
    .insert({ user_id: userId, ...row })
    .select()
    .single();
  if (error) {
    return isPropertyLimitError(error) ? { status: 'limit', allowance } : { status: 'error', error, allowance };
  }

  if (allowance.billable && before + 1 > allowance.included) {
    try {
      await reconcileBillingForUser(supabase, userId, allowance);
    } catch (billingError) {
      console.error('Extra-property billing update failed:', billingError);
      if (options.rollbackOnBillingFailure) {
        const { error: rollbackError } = await supabase
          .from('properties')
          .delete()
          .eq('id', (data as { id: string }).id)
          .eq('user_id', userId);
        if (rollbackError) console.error('Failed to roll back unbilled property:', rollbackError);
        return { status: 'billing_failed', error: billingError, allowance };
      }
      return { status: 'inserted', property: data, error: billingError, allowance };
    }
  }

  return { status: 'inserted', property: data, allowance };
}

/** Best effort, logged. For user-triggered deletes and other flows that must not fail on billing. */
export async function reconcileBillingBestEffort(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    await reconcileBillingForUser(supabase, userId);
  } catch (err) {
    console.error('Extra-property billing reconcile failed (will retry on next subscription event):', err);
  }
}
