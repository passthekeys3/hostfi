import { fetchAll } from '@/lib/fetch-all';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import { decryptPlaidToken } from '@/lib/integrations/plaid-crypto';
import { fetchAllTransactions, mapPlaidCategory, PlaidTransaction } from '@/lib/integrations/plaid';
import {
  orderForMatching,
  processTransaction,
  ProcessingContext,
  ProcessedTransaction,
  Expense,
  RecurringRule,
  detectRevenue,
} from '@/lib/integrations/plaid-matching';
import type { getServiceClient } from '@/lib/supabase/service';

/** A bank transaction a sync didn't import, kept so the host can check it. */
export interface LeftOut {
  /** The bank's transaction id. */
  id: string;
  /** deposit: money in from somewhere other than a booking platform. transfer: a card payment or a move between the host's own accounts, so not a cost. */
  kind: 'deposit' | 'transfer';
  name: string;
  amount: number;
  date: string;
}

interface SyncResult {
  added: number;
  matched: number;
  skipped: number;
  revenue: number;
  errors: string[];
  needsReview: number;
  /** Transactions the database refused, which a retry won't fix. */
  rejected: number;
}

interface PlaidItemRow {
  id: string;
  item_id: string;
  access_token: string;
  institution_name: string | null;
  sync_cursor: string | null;
  left_out: LeftOut[] | null;
}

export type SyncOutcome =
  | { status: 'done'; results: SyncResult }
  /** No bank is linked and working. */
  | { status: 'no_bank' }
  /** Another sync is running for this host. */
  | { status: 'busy' }
  | { status: 'no_property' };

/** A sync that hasn't finished after this long has crashed. Longer than a function can run. */
const STALE_AFTER_MS = 10 * 60_000;

/**
 * Imports a host's new bank transactions. `automatic` (the daily job) leaves out banks that haven't
 * had their first import: the host starts that one, after choosing a property for each account.
 */
export async function syncBanks(supabase: ServiceClient, userId: string, { automatic = false } = {}): Promise<SyncOutcome> {
  // Mark the banks as syncing in one step, so two syncs can't import the same transactions.
  const now = Date.now();
  let claim = supabase
    .from('plaid_items')
    .update({ sync_started_at: new Date(now).toISOString() })
    .eq('user_id', userId)
    .eq('status', 'active')
    .or(`sync_started_at.is.null,sync_started_at.lt.${new Date(now - STALE_AFTER_MS).toISOString()}`);
  if (automatic) claim = claim.not('sync_cursor', 'is', null);
  const items = check(await claim.select('id, item_id, access_token, institution_name, sync_cursor, left_out')) as PlaidItemRow[] | null;

  if (!items?.length) {
    const active = check(await supabase.from('plaid_items').select('id').eq('user_id', userId).eq('status', 'active').limit(1));
    return { status: active?.length ? 'busy' : 'no_bank' };
  }

  try {
    return await syncItems(supabase, userId, items);
  } finally {
    const { error } = await supabase.from('plaid_items').update({ sync_started_at: null }).in('id', items.map(i => i.id));
    if (error) console.error('Could not mark the bank sync as finished:', error.message);
  }
}

async function syncItems(supabase: ServiceClient, userId: string, items: PlaidItemRow[]): Promise<SyncOutcome> {
  // Load context data
  const [existing, ignoredRes, rulesRes, mappingsRes, propsRes] = await Promise.all([
    fetchAll<Expense>((from, to) => supabase
      .from('expenses')
      .select('id, user_id, property_id, category, description, vendor, amount, date, plaid_transaction_id, verification_status, source')
      .eq('user_id', userId)
      .gte('date', getDateAgo(120)) // Covers the 90 days Plaid sends first, plus the matching window
      .order('date', { ascending: false })
      .order('id')
      .range(from, to)),
    supabase
      .from('plaid_ignored_merchants')
      .select('merchant_name')
      .eq('user_id', userId),
    supabase
      .from('plaid_recurring_rules')
      .select('*')
      .eq('user_id', userId),
    supabase
      .from('plaid_account_mappings')
      .select('plaid_account_id, property_id')
      .eq('user_id', userId),
    supabase
      .from('properties')
      .select('id')
      .eq('user_id', userId)
      .order('created_at') // The same property every time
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
    return { status: 'no_property' };
  }

  const results: SyncResult = {
    added: 0,
    matched: 0,
    skipped: 0,
    revenue: 0,
    errors: [],
    needsReview: 0,
    rejected: 0,
  };

  // Process each bank
  for (const item of items) {
    const leftOut: LeftOut[] = [];
    try {
      const { added, modified, removed, nextCursor, accounts } = await fetchAllTransactions(
        decryptPlaidToken(item.access_token),
        item.sync_cursor || undefined
      );

      // Save account info if we don't have mappings yet
      await saveAccountMappings(supabase, userId, accounts, accountMappings);

      // Process all transactions
      const allTransactions = orderForMatching([...added, ...modified], existingExpenses);
      const context: ProcessingContext = {
        userId,
        existingExpenses,
        ignoredMerchants,
        recurringRules,
        accountMappings,
        defaultPropertyId,
      };

      for (const txn of allTransactions) {
        try {
          await saveTransaction(supabase, txn, processTransaction(txn, context), context, results, leftOut);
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
          .eq('user_id', userId)
          .eq('source', 'plaid')
          .eq('verification_status', 'no_receipt')
          .eq('notes', PENDING_NOTE)
          .is('receipt_url', null)
          .in('plaid_transaction_id', removedIds));
        check(await supabase
          .from('revenue')
          .delete()
          .eq('user_id', userId)
          .in('notes', removedIds.map(revenueNote)));
        check(await supabase
          .from('expenses')
          .update({ plaid_transaction_id: null, verification_status: 'unverified' })
          .eq('user_id', userId)
          .in('plaid_transaction_id', removedIds));
      }

      // Every transaction above was saved, so move the cursor
      check(await supabase
        .from('plaid_items')
        .update({
          sync_cursor: nextCursor,
          last_synced_at: new Date().toISOString(),
          left_out: mergeLeftOut(item.left_out, leftOut, removed.map(r => r.transaction_id)),
        })
        .eq('id', item.id));

    } catch (error) {
      results.errors.push(`${item.institution_name || 'Your bank'}: the sync didn't finish. Try again, and reconnect the bank if it keeps failing.`);
      console.error(`Plaid sync error for item ${item.item_id}:`, error);
    }
  }

  return { status: 'done', results };
}

export interface DailySyncSummary {
  /** Hosts whose banks were synced. */
  synced: number;
  /** Hosts left alone: no paid plan, no property, or a sync already running. */
  skipped: number;
  /** Hosts with a bank that failed; the next run tries again. */
  failed: number;
  /** Hosts there was no time for. They go first in the next run. */
  postponed: number;
}

/** Syncs every host's banks, those waiting longest first. Stops starting new ones after `budgetMs`. */
export async function syncAllBanks(supabase: ServiceClient, budgetMs: number): Promise<DailySyncSummary> {
  const summary: DailySyncSummary = { synced: 0, skipped: 0, failed: 0, postponed: 0 };
  const deadline = Date.now() + budgetMs;
  const { rows } = await fetchAll<{ user_id: string }>((from, to) => supabase
    .from('plaid_items')
    .select('user_id')
    .eq('status', 'active')
    .not('sync_cursor', 'is', null)
    .order('last_synced_at', { nullsFirst: true })
    .order('id')
    .range(from, to));

  for (const userId of new Set(rows.map(r => r.user_id))) {
    if (Date.now() >= deadline) {
      summary.postponed++;
      continue;
    }
    try {
      const profile = check(await supabase.from('profiles').select('plan').eq('id', userId).maybeSingle());
      if (!canAccessFeature((profile?.plan ?? 'free') as Plan, 'integrations')) {
        summary.skipped++;
        continue;
      }
      const outcome = await syncBanks(supabase, userId, { automatic: true });
      if (outcome.status !== 'done') summary.skipped++;
      else if (outcome.results.errors.length > 0) summary.failed++;
      else summary.synced++;
    } catch (error) {
      console.error(`Daily bank sync failed for host ${userId}:`, error);
      summary.failed++;
    }
  }
  return summary;
}

// ──────────────────────────────────────────────
// Helper Functions
// ──────────────────────────────────────────────

export type ServiceClient = NonNullable<ReturnType<typeof getServiceClient>>;

/** Returns a query's data, or throws its error (Supabase reports failures instead of throwing). */
export function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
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

/** What to show the host: the last 90 days (as far back as a first import goes), newest first, without transactions the bank took back. */
function mergeLeftOut(saved: LeftOut[] | null, found: LeftOut[], removedIds: string[]): LeftOut[] {
  const byId = new Map([...(saved ?? []), ...found].map(t => [t.id, t]));
  for (const id of removedIds) byId.delete(id);
  const oldest = getDateAgo(90);
  return [...byId.values()]
    .filter(t => t.date >= oldest)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 200);
}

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
  results: SyncResult,
  leftOut: LeftOut[]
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
        leftOut.push({ id: txn.transaction_id, kind: 'deposit', name: txn.name || txn.merchant_name || 'Deposit', amount: Math.abs(txn.amount), date: txn.date });
      }
      return;

    case 'own_transfer':
      results.skipped++;
      // The other side of the same payment (money arriving on the card) needs no mention.
      if (txn.amount > 0) {
        leftOut.push({ id: txn.transaction_id, kind: 'transfer', name: txn.name || txn.merchant_name || 'Transfer', amount: txn.amount, date: txn.date });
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
