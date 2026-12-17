import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripe } from '@/lib/stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { reconcileExtraProperties } from '@/lib/extra-properties';
import { countBilledProperties } from '@/lib/property-billing';
import {
  extractStripeId,
  isLiveSubscriptionStatus,
  mapSubscriptionToProfileState,
  parsePaidPlanId,
  pickBestActiveSubscription,
  updateProfileByIdentity,
} from '@/lib/stripe-sync';

async function findFallbackActiveSubscription(
  customerId: string | null,
  excludeSubscriptionId: string
): Promise<Stripe.Subscription | null> {
  if (!stripe || !customerId) return null;
  try {
    const subs = await stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 20,
    });
    return pickBestActiveSubscription(subs.data, excludeSubscriptionId);
  } catch (err) {
    console.error('Failed to check remaining customer subscriptions:', err);
    return null;
  }
}

async function getCustomerEmail(customerId: string | null): Promise<string | null> {
  if (!stripe || !customerId) return null;
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if ('deleted' in customer && customer.deleted) return null;
    return customer.email || null;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const signature = request.headers.get('stripe-signature');

  if (!signature) {
    return NextResponse.json({ error: 'No signature' }, { status: 400 });
  }

  if (!stripe) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET is not configured');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('Webhook signature verification failed:', message);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // Must use the service-role client: Stripe webhooks have no user session cookies,
  // so the cookie/anon client is blocked by profiles RLS and silently updates 0 rows.
  const supabase = getServiceClient();
  if (!supabase) {
    console.error('Supabase service client not configured — cannot process Stripe webhook');
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;

        if (session.mode !== 'subscription') {
          break;
        }

        if (
          event.type === 'checkout.session.completed' &&
          session.payment_status === 'unpaid'
        ) {
          console.info(`Checkout session ${session.id} is unpaid — waiting for async payment confirmation`);
          break;
        }

        const subscriptionId = extractStripeId(session.subscription);
        const customerId = extractStripeId(session.customer);
        const userId = session.metadata?.userId || session.client_reference_id || null;
        const fallbackPlan = parsePaidPlanId(session.metadata?.plan) ?? 'pro';
        const customerEmail = session.customer_email || session.customer_details?.email || null;

        let plan: 'free' | 'pro' | 'business' = fallbackPlan;
        let subscriptionStatus: 'active' | 'past_due' | 'canceled' | 'trialing' = 'active';

        if (subscriptionId) {
          try {
            const sub = await stripe.subscriptions.retrieve(subscriptionId);
            const state = mapSubscriptionToProfileState(sub, fallbackPlan);
            if (!state.shouldUpdate) {
              console.info(`Subscription ${subscriptionId} status=${sub.status} — skipping profile upgrade`);
              break;
            }
            plan = state.plan;
            subscriptionStatus = state.subscriptionStatus;
          } catch (err) {
            console.error(`Failed to retrieve subscription ${subscriptionId} during checkout webhook:`, err);
          }
        }

        const patch: Record<string, unknown> = {
          plan,
          subscription_status: subscriptionStatus,
        };
        if (customerId) patch.stripe_customer_id = customerId;
        if (subscriptionId) patch.stripe_subscription_id = subscriptionId;

        const result = await updateProfileByIdentity(
          supabase,
          { userId, subscriptionId, customerId, email: customerEmail },
          patch
        );

        if (result.error) {
          console.error('Failed to update profile after checkout:', result.error);
          return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
        }

        if (!result.updated) {
          console.error(`Checkout completed (${session.id}) but no matching HostFi profile was found`);
          if (userId) {
            return NextResponse.json({ error: 'Profile not found' }, { status: 500 });
          }
        } else {
          console.info(`Profile updated after checkout: plan=${plan}, status=${subscriptionStatus}`);
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        const subscriptionId = subscription.id;
        const customerId = extractStripeId(subscription.customer);
        const userId = subscription.metadata?.userId || null;

        const state = mapSubscriptionToProfileState(subscription);
        if (!state.shouldUpdate) {
          console.info(`Subscription ${subscriptionId} status=${subscription.status} — no profile update`);
          break;
        }

        // If this subscription ended, check whether the customer still has another live subscription
        // (e.g. when cleaning up an accidental duplicate subscription) before downgrading to free.
        if (state.plan === 'free') {
          const remaining = await findFallbackActiveSubscription(customerId, subscriptionId);
          if (remaining) {
            const remainingState = mapSubscriptionToProfileState(remaining);
            const result = await updateProfileByIdentity(
              supabase,
              { userId, subscriptionId, customerId },
              {
                plan: remainingState.plan,
                subscription_status: remainingState.subscriptionStatus,
                stripe_subscription_id: remaining.id,
                ...(customerId ? { stripe_customer_id: customerId } : {}),
              }
            );
            if (result.error) {
              console.error('Failed to switch profile to remaining active subscription:', result.error);
              return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
            }
            break;
          }

          // Only downgrade if this ended subscription is actually the profile's active subscription
          // (prevents canceling a duplicate subscription on a second Stripe customer from wiping out the valid one).
          const { error } = await supabase
            .from('profiles')
            .update({
              plan: 'free',
              subscription_status: 'canceled',
              stripe_subscription_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_subscription_id', subscriptionId);

          if (error) {
            console.error('Failed to downgrade profile for ended subscription:', error);
            return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
          }

          console.info(`Processed ended subscription ${subscriptionId} (status=${subscription.status})`);
          break;
        }

        const patch: Record<string, unknown> = {
          plan: state.plan,
          subscription_status: state.subscriptionStatus,
          stripe_subscription_id: state.stripeSubscriptionId,
        };
        if (customerId) patch.stripe_customer_id = customerId;

        let result = await updateProfileByIdentity(
          supabase,
          { userId, subscriptionId, customerId },
          patch
        );

        if (!result.error && !result.updated) {
          const email = await getCustomerEmail(customerId);
          if (email) {
            result = await updateProfileByIdentity(supabase, { email }, patch);
          }
        }

        if (result.error) {
          console.error('Failed to update subscription status:', result.error);
          return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
        }

        console.info(`Subscription ${event.type}: status=${subscription.status}, updated=${result.updated}`);

        // Keep the extra-property line item in step with the property count. This is a no-op when
        // already correct, so the subscription.updated event our own update triggers does nothing.
        // Events can arrive late or out of order, so reconcile against the subscription as it is now,
        // not the event's snapshot. A failure returns 500 (via the outer catch) so Stripe retries.
        if (result.updated && result.userId && isLiveSubscriptionStatus(subscription.status)) {
          const current = await stripe.subscriptions.retrieve(subscriptionId);
          if (isLiveSubscriptionStatus(current.status)) {
            const propertyCount = await countBilledProperties(supabase, result.userId);
            const currentPlan = mapSubscriptionToProfileState(current).plan;
            const reconciled = await reconcileExtraProperties(stripe, current, currentPlan, propertyCount);
            if (reconciled.action !== 'none') {
              console.info(
                `Extra properties ${reconciled.action}: ${reconciled.previousQuantity} -> ${reconciled.quantity} on ${subscriptionId}`
              );
            }
          }
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const subscriptionId = subscription.id;
        const customerId = extractStripeId(subscription.customer);
        const userId = subscription.metadata?.userId || null;

        // If the customer still has another live subscription (for instance after canceling a duplicate),
        // point their profile at the remaining live subscription instead of downgrading them to free.
        const remaining = await findFallbackActiveSubscription(customerId, subscriptionId);
        if (remaining) {
          const remainingState = mapSubscriptionToProfileState(remaining);
          const result = await updateProfileByIdentity(
            supabase,
            { userId, subscriptionId, customerId },
            {
              plan: remainingState.plan,
              subscription_status: remainingState.subscriptionStatus,
              stripe_subscription_id: remaining.id,
              ...(customerId ? { stripe_customer_id: customerId } : {}),
            }
          );
          if (result.error) {
            console.error('Failed to keep remaining subscription active after duplicate deletion:', result.error);
            return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
          }
          console.info(`Kept remaining active subscription ${remaining.id} after deleting ${subscriptionId}`);
          break;
        }

        // Only downgrade the profile if this deleted subscription is actually its active subscription
        // (avoids downgrading when an older duplicate subscription on a second Stripe customer is deleted).
        const { error } = await supabase
          .from('profiles')
          .update({
            plan: 'free',
            subscription_status: 'canceled',
            stripe_subscription_id: null,
            updated_at: new Date().toISOString(),
          })
          .eq('stripe_subscription_id', subscriptionId);

        if (error) {
          console.error('Failed to downgrade user after subscription deletion:', error);
          return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
        }

        console.info(`Processed subscription deletion for ${subscriptionId}`);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const subscriptionId = extractStripeId(
          invoice.parent?.subscription_details?.subscription as string | { id: string } | null | undefined
        );
        const customerId = extractStripeId(invoice.customer);

        if (subscriptionId || customerId) {
          const result = await updateProfileByIdentity(
            supabase,
            { subscriptionId, customerId },
            { subscription_status: 'past_due' }
          );

          if (result.error) {
            console.error('Failed to mark subscription as past_due:', result.error);
            return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
          }
        }
        break;
      }

      default:
        console.info(`Unhandled webhook event: ${event.type}`);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Webhook handler error:', error);
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 });
  }
}
