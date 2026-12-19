import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createRateLimiter } from '@/lib/rate-limit';
import { stripe } from '@/lib/stripe';
import { isLiveSubscriptionStatus } from '@/lib/stripe-sync';
import { removeItem } from '@/lib/integrations/plaid';
import { decryptPlaidToken } from '@/lib/integrations/plaid-crypto';
import { removeUserStorageFolder } from '@/lib/storage-cleanup';
import { RECEIPT_BUCKET } from '@/lib/receipt-files';
import { W9_BUCKET } from '@/lib/w9';

const isRateLimited = createRateLimiter('account-delete', 2, 60_000);

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  try {
    const { confirmation } = await request.json();
    if (confirmation !== 'delete') {
      return NextResponse.json({ error: 'Invalid confirmation' }, { status: 400 });
    }

    const supabase = await createClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = user.id;

    // Use service role to cascade delete all user data
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
    }

    const { createClient: createAdminClient } = await import('@supabase/supabase-js');
    const admin = createAdminClient(supabaseUrl, serviceKey);

    // Cancel any active Stripe subscriptions before deleting the account
    // so deleted users are never billed after losing access.
    if (stripe) {
      const { data: profile } = await admin
        .from('profiles')
        .select('stripe_customer_id, stripe_subscription_id')
        .eq('id', userId)
        .single();

      const customerIds = new Set<string>();
      if (profile?.stripe_customer_id) {
        customerIds.add(profile.stripe_customer_id);
      }
      if (user.email) {
        try {
          const listed = await stripe.customers.list({ email: user.email, limit: 10 });
          for (const cust of listed.data) {
            if (!('deleted' in cust && cust.deleted)) {
              customerIds.add(cust.id);
            }
          }
        } catch (err) {
          console.error('Failed to list Stripe customers during account deletion:', err);
        }
      }

      const canceledSubIds = new Set<string>();
      for (const customerId of customerIds) {
        try {
          const subs = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 20 });
          for (const sub of subs.data) {
            if (isLiveSubscriptionStatus(sub.status) && !canceledSubIds.has(sub.id)) {
              await stripe.subscriptions.cancel(sub.id);
              canceledSubIds.add(sub.id);
            }
          }
        } catch (err) {
          console.error('Failed to cancel Stripe subscriptions during account deletion:', err);
          return NextResponse.json(
            { error: 'Unable to cancel active subscription before deleting account. Please cancel billing first or contact support@hostfi.ai.' },
            { status: 502 }
          );
        }
      }

      if (profile?.stripe_subscription_id && !canceledSubIds.has(profile.stripe_subscription_id)) {
        try {
          const sub = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
          if (isLiveSubscriptionStatus(sub.status)) {
            await stripe.subscriptions.cancel(sub.id);
          }
        } catch {
          // Subscription may already be deleted or canceled
        }
      }
    }

    // Revoke bank access at Plaid before deleting the tokens (best effort; never blocks deletion)
    try {
      const { data: plaidItems, error: plaidError } = await admin
        .from('plaid_items')
        .select('item_id, access_token')
        .eq('user_id', userId);
      if (plaidError) {
        console.error('Failed to load Plaid items during account deletion:', plaidError.message);
      }
      for (const item of plaidItems ?? []) {
        try {
          const accessToken = item.access_token ? decryptPlaidToken(item.access_token) : null;
          if (accessToken) {
            await removeItem(accessToken);
          }
        } catch (err) {
          console.warn(`Failed to remove Plaid item ${item.item_id} during account deletion:`, err);
        }
      }
    } catch (err) {
      console.error('Plaid revocation failed during account deletion:', err);
    }

    // Remove uploaded files (receipt images, vendor W-9 forms). Database rows
    // cascade on delete, but storage objects do not (best effort; never blocks deletion).
    for (const bucket of [RECEIPT_BUCKET, W9_BUCKET]) {
      try {
        await removeUserStorageFolder(admin, bucket, userId);
      } catch (err) {
        console.error(`Failed to remove ${bucket} files during account deletion:`, err);
      }
    }

    // Delete in dependency order (children first). expense_splits has no user_id; it cascades from expenses.
    // Include ALL user-data tables for GDPR compliance
    const tables = [
      'plaid_recurring_rules',
      'plaid_ignored_merchants',
      'plaid_account_mappings',
      'plaid_items',
      'alert_preferences',
      'anomaly_logs',
      'receipts',
      'inbound_emails',
      'parsed_emails',
      'integration_connections',
      'revenue',
      'recurring_expenses',
      'expenses',
      'properties',
      'profiles',
    ];

    for (const table of tables) {
      const column = table === 'profiles' ? 'id' : 'user_id';
      const { error } = await admin.from(table).delete().eq(column, userId);
      if (error) {
        console.error(`Failed to delete from ${table}:`, error.message);
      }
    }

    // Delete the auth user
    const { error: authError } = await admin.auth.admin.deleteUser(userId);
    if (authError) {
      console.error('Failed to delete auth user:', authError.message);
      return NextResponse.json(
        { error: 'Your data was deleted but we could not remove your login. Please contact support@hostfi.ai.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Account deletion error:', error);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
