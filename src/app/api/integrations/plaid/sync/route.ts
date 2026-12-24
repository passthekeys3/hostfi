import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createRateLimiter } from '@/lib/rate-limit';
import { fetchAll } from '@/lib/fetch-all';
import { decryptPlaidToken, PLAID_TOKEN_ELSEWHERE } from '@/lib/integrations/plaid-crypto';
import {
  fetchAllTransactions,
  mapPlaidCategory,
  isPlaidConfigured,
  PlaidTransaction,
} from '@/lib/integrations/plaid';
import {
  orderForMatching,
  processTransaction,
  ProcessingContext,
  ProcessedTransaction,
  Expense,
  RecurringRule,
  detectRevenue,
} from '@/lib/integrations/plaid-matching';
import { getServiceClient } from '@/lib/supabase/service';

const rateLimiter = createRateLimiter('plaid-sync', 5, 60_000);

interface SyncResult {
  added: number;
  matched: number;
  skipped: number;
  revenue: number;
  errors: string[];
  needsReview: number;
  /** Transactions the database refused, which a retry won't fix. */
  rejected: number;
  /** Money in from somewhere other than a booking platform. Not imported: the host decides. */
  unknownDeposits: { name: string; amount: number; date: string }[];
  /** Card payments and transfers between the host's own accounts. Not costs, so not imported. */
  ownTransfers: { name: string; amount: number; date: string }[];
}

/**
 * POST /api/integrations/plaid/sync
 * Sync transactions from Plaid with intelligent matching and deduplication
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (rateLimiter(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
    }

    if (!isPlaidConfigured()) {
      return NextResponse.json({ error: 'Plaid not configured' }, { status: 503 });
    }

    // Get user's Plaid items
    const { data: plaidItems, error: itemsError } = await supabase
      .from('plaid_items')
      .select('*')
      .eq('user_id', auth.userId)
      .eq('status', 'active');

    if (itemsError) throw itemsError;
    if (!plaidItems?.length) {
      // Fallback to integration_connections for backwards compatibility
      return handleLegacySync(auth.userId, supabase);
    }

    // Load context data
    const [existing, ignoredRes, rulesRes, mappingsRes, propsRes] = await Promise.all([
      fetchAll<Expense>((from, to) => supabase
        .from('expenses')
        .select('id, user_id, property_id, category, description, vendor, amount, date, plaid_transaction_id, verification_status, source')
        .eq('user_id', auth.userId)
        .gte('date', getDateAgo(120)) // Covers the 90 days Plaid sends first, plus the matching window
        .order('date', { ascending: false })
        .order('id')
        .range(from, to)),
      supabase
        .from('plaid_ignored_merchants')
        .select('merchant_name')
        .eq('user_id', auth.userId),
      supabase
        .from('plaid_recurring_rules')
        .select('*')
        .eq('user_id', auth.userId),
      supabase
        .from('plaid_account_mappings')
        .select('plaid_account_id, property_id')
        .eq('user_id', auth.userId),
      supabase
        .from('properties')
        .select('id')
        .eq('user_id', auth.userId)
        .limit(1),
    ]);

    // Without this data the sync could add duplicates or use the wrong property, so stop here.
    for (const res of [ignoredRes, rulesRes, mappingsRes, propsRes]) check(res);
    const existingExpenses = existing.rows;
    const ignoredMerchants = (ignoredRes.data || []).map(i => i.merchant_name);
    const recurringRules = (rulesRes.data || []) as RecurringRule[];
    const accountMappings: Record<string, string> = {};
    for (const m of mappingsRes.data || []) {
      if (m.property_id) accountMappings[m.plaid_account_id] = m.property_id;
    }
    const defaultPropertyId = propsRes.data?.[0]?.id;
    if (!defaultPropertyId) {
      // Nothing can be saved yet. Leave the bank's bookmark alone so nothing is lost.
      return NextResponse.json({ error: 'Add a property first, then sync your transactions.', code: 'no_property' }, { status: 409 });
    }

    const results: SyncResult = {
      added: 0,
      matched: 0,
      skipped: 0,
      revenue: 0,
      errors: [],
      needsReview: 0,
      rejected: 0,
      unknownDeposits: [],
      ownTransfers: [],
    };

    // Process each Plaid item
    for (const item of plaidItems) {
      try {
        const { added, modified, removed, nextCursor, accounts } = await fetchAllTransactions(
          decryptPlaidToken(item.access_token),
          item.sync_cursor || undefined
        );

        // Save account info if we don't have mappings yet
        await saveAccountMappings(supabase, auth.userId, accounts, accountMappings);

        // Process all transactions
        const allTransactions = orderForMatching([...added, ...modified], existingExpenses);
        const context: ProcessingContext = {
          userId: auth.userId,
          existingExpenses,
          ignoredMerchants,
          recurringRules,
          accountMappings,
          defaultPropertyId,
        };

        for (const txn of allTransactions) {
          try {
            await saveTransaction(supabase, txn, processTransaction(txn, context), context, results);
          } catch (error) {
            // A row the database will never accept can't be fixed by retrying: report it and go on.
            // Anything else stops here, before the cursor moves, so the next sync picks it up.
            if (!isRejectedRow(error)) throw error;
            console.error(`Plaid transaction ${txn.transaction_id} was rejected:`, error);
            results.rejected++;
          }
        }

        // Handle removed transactions. One that posted was already moved to its new id above, so
        // what's left here never went through: drop the expense if it was only ever our pending
        // import, and unlink it if the host logged or changed it.
        if (removed.length > 0) {
          const removedIds = removed.map(r => r.transaction_id);
          check(await supabase
            .from('expenses')
            .delete()
            .eq('user_id', auth.userId)
            .eq('source', 'plaid')
            .eq('verification_status', 'no_receipt')
            .eq('notes', PENDING_NOTE)
            .is('receipt_url', null)
            .in('plaid_transaction_id', removedIds));
          check(await supabase
            .from('revenue')
            .delete()
            .eq('user_id', auth.userId)
            .in('notes', removedIds.map(revenueNote)));
          check(await supabase
            .from('expenses')
            .update({ plaid_transaction_id: null, verification_status: 'unverified' })
            .eq('user_id', auth.userId)
            .in('plaid_transaction_id', removedIds));
        }

        // Every transaction above was saved, so move the cursor
        check(await supabase
          .from('plaid_items')
          .update({
            sync_cursor: nextCursor,
            last_synced_at: new Date().toISOString(),
          })
          .eq('id', item.id));

      } catch (error) {
        results.errors.push(`${item.institution_name || 'Your bank'}: the sync didn't finish. Try again, and reconnect the bank if it keeps failing.`);
        console.error(`Plaid sync error for item ${item.item_id}:`, error);
      }
    }

    return NextResponse.json({
      success: true,
      ...results,
    });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error(error);
    console.error('Plaid sync error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

// ──────────────────────────────────────────────
// Helper Functions
// ──────────────────────────────────────────────

type ServiceClient = NonNullable<ReturnType<typeof getServiceClient>>;

/** Returns a query's data, or throws its error (Supabase reports failures instead of throwing). */
function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code });
  return res.data;
}

/** Postgres class 22 (bad value) and 23 (broken constraint): the row itself is the problem. */
function isRejectedRow(error: unknown): boolean {
  return /^2[23]/.test(String((error as { code?: unknown } | null)?.code ?? ''));
}

/** Note on an expense imported while the bank still showed it as pending. */
const PENDING_NOTE = 'Pending transaction';

/** Note that ties an imported deposit to its bank transaction. */
const revenueNote = (transactionId: string) => `Imported from Plaid (${transactionId})`;

function getDateAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

async function saveAccountMappings(
  supabase: ServiceClient,
  userId: string,
  accounts: Array<{ account_id: string; name: string; mask: string | null }>,
  existingMappings: Record<string, string>
) {
  for (const acc of accounts) {
    if (!existingMappings[acc.account_id]) {
      await supabase
        .from('plaid_account_mappings')
        .upsert({
          user_id: userId,
          plaid_account_id: acc.account_id,
          account_name: acc.name,
          account_mask: acc.mask,
        }, { onConflict: 'user_id,plaid_account_id' });
    }
  }
}

/** Save one processed transaction. Throws if a write fails. */
async function saveTransaction(
  supabase: ServiceClient,
  txn: PlaidTransaction,
  result: ProcessedTransaction,
  context: ProcessingContext,
  results: SyncResult
) {
  const propertyId = result.property_id || context.defaultPropertyId;

  switch (result.action) {
    case 'skip_ignored':
      results.skipped++;
      return;

    case 'skip_duplicate':
      // A charge can change while it is still pending (a tip, a gas pre-authorization).
      check(await supabase
        .from('expenses')
        .update({ amount: Math.abs(txn.amount), date: txn.date })
        .eq('id', result.expense_id)
        .eq('source', 'plaid')
        .eq('notes', PENDING_NOTE));
      results.skipped++;
      return;

    case 'unknown_deposit':
      results.skipped++;
      if (txn.amount < 0) {
        results.unknownDeposits.push({ name: txn.name || txn.merchant_name || 'Deposit', amount: Math.abs(txn.amount), date: txn.date });
      }
      return;

    case 'own_transfer':
      results.skipped++;
      // The other side of the same payment (money arriving on the card) needs no mention.
      if (txn.amount > 0) {
        results.ownTransfers.push({ name: txn.name || txn.merchant_name || 'Transfer', amount: txn.amount, date: txn.date });
      }
      return;

    case 'matched': {
      const expense = result.matched_expense!;
      check(await supabase
        .from('expenses')
        .update({
          plaid_transaction_id: txn.transaction_id,
          verification_status: 'verified',
          // The bank shows it was paid, so an unpaid bill stops being due.
          ...(!result.needs_review && { status: 'paid' }),
        })
        .eq('id', expense.id));
      expense.plaid_transaction_id = txn.transaction_id;
      results.matched++;
      if (result.needs_review) results.needsReview++;
      return;
    }

    case 'pending_update': {
      const expense = result.matched_expense!;
      // Bank figures replace our own import. An expense the host logged keeps theirs.
      const ours = expense.source === 'plaid';
      if (!txn.pending) {
        check(await supabase
          .from('expenses')
          .update({ notes: null })
          .eq('id', expense.id)
          .eq('notes', PENDING_NOTE));
      }
      check(await supabase
        .from('expenses')
        .update({
          plaid_transaction_id: txn.transaction_id,
          ...(ours && { amount: Math.abs(txn.amount), date: txn.date }),
        })
        .eq('id', expense.id));
      expense.plaid_transaction_id = txn.transaction_id;
      results.matched++;
      return;
    }

    case 'revenue':
      if (propertyId && await createRevenue(supabase, context.userId, txn, propertyId)) results.revenue++;
      else results.skipped++;
      return;

    case 'created':
      if (txn.amount > 0 && propertyId) {
        check(await supabase.from('expenses').insert({
          user_id: context.userId,
          property_id: propertyId,
          category: result.category || mapPlaidCategory(txn),
          description: txn.name || txn.merchant_name || 'Bank transaction',
          vendor: txn.merchant_name || txn.name || null,
          amount: Math.abs(txn.amount),
          date: txn.date,
          source: 'plaid',
          status: 'paid',
          plaid_transaction_id: txn.transaction_id,
          verification_status: 'no_receipt',
          notes: txn.pending ? PENDING_NOTE : null,
        }));
        results.added++;
      }
      return;
  }
}

/** Returns false when the deposit was already imported. */
async function createRevenue(
  supabase: ServiceClient,
  userId: string,
  txn: PlaidTransaction,
  propertyId: string
): Promise<boolean> {
  // Deduplicate by transaction_id in notes (exact match on formatted string)
  const note = revenueNote(txn.transaction_id);
  const existing = check(await supabase
    .from('revenue')
    .select('id')
    .eq('user_id', userId)
    .eq('notes', note)
    .limit(1));
  if (existing?.length) return false;

  // Imported while pending: move it to the posted id instead of adding it again.
  if (txn.pending_transaction_id) {
    const moved = check(await supabase
      .from('revenue')
      .update({ notes: note, amount: Math.abs(txn.amount), date: txn.date })
      .eq('user_id', userId)
      .eq('notes', revenueNote(txn.pending_transaction_id))
      .select('id'));
    if (moved?.length) return false;
  }

  check(await supabase.from('revenue').insert({
    user_id: userId,
    property_id: propertyId,
    platform: detectRevenue(txn).platform || 'other',
    description: txn.name || txn.merchant_name || 'Bank deposit',
    amount: Math.abs(txn.amount),
    date: txn.date,
    source: 'api_sync',
    notes: note,
  }));
  return true;
}

async function handleLegacySync(userId: string, supabase: ServiceClient) {
  // Check for legacy connection
  const { data: connection } = await supabase
    .from('integration_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', 'plaid')
    .eq('active', true)
    .single();

  if (!connection) {
    return NextResponse.json({
      error: 'No Plaid connection found. Connect your bank first.',
    }, { status: 404 });
  }

  // Already on plaid_items, but no bank there is active: it was disconnected or needs a new sign-in.
  if (connection.access_token === PLAID_TOKEN_ELSEWHERE) {
    return NextResponse.json({
      error: 'Your bank needs to be reconnected before it can sync.',
    }, { status: 409 });
  }

  // Migrate to plaid_items table. The token is copied as stored, so an encrypted one stays encrypted.
  const metadata = connection.metadata as Record<string, unknown>;
  check(await supabase.from('plaid_items').upsert({
    user_id: userId,
    item_id: metadata.item_id as string,
    access_token: connection.access_token,
    institution_name: metadata.institution_name as string,
    institution_id: metadata.institution_id as string,
    sync_cursor: metadata.sync_cursor as string || null,
    status: 'active',
  }, { onConflict: 'user_id,item_id' }));

  // Return success and prompt another sync
  return NextResponse.json({
    success: true,
    migrated: true,
    message: 'Migrated to new Plaid system. Please sync again.',
  });
}
