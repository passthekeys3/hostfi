/**
 * Gathers receipt files for the CPA package ZIP. Planning is pure; fetching
 * takes an injected downloader so it can be tested without a network.
 */
import { MAX_PACKAGE_RECEIPT_BYTES, parseReceiptPath, receiptExtension, receiptZipPath } from './receipt-files';
import type { Expense, Property } from './types';

export interface ReceiptPlanItem {
  expenseId: string;
  storagePath: string;
  /** Path relative to the package folder, e.g. receipts/Beach_house/2025-03-01_Sparkle_120.00.pdf */
  zipPath: string;
}

/**
 * Receipt files for the year's expenses, with their ZIP paths. Only values that
 * are storage paths inside the expense owner's own folder are used; anything
 * else (an old external URL, someone else's path) is left out.
 */
export function planReceiptFiles(expenses: Expense[], properties: Property[], year: number): ReceiptPlanItem[] {
  const names = new Map(properties.map(p => [p.id, p.name]));
  const used = new Set<string>();
  return expenses
    .filter(e => e.date.startsWith(`${year}-`))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .flatMap(e => {
      const parsed = parseReceiptPath(e.receipt_url);
      if (!parsed || !e.receipt_url || parsed.userId !== e.user_id) return [];
      const zipPath = receiptZipPath(
        { propertyName: names.get(e.property_id), date: e.date, vendor: e.vendor || e.description, amount: e.amount, ext: receiptExtension(parsed.fileName) },
        used
      );
      return [{ expenseId: e.id, storagePath: e.receipt_url, zipPath }];
    });
}

export interface CollectedReceipts {
  files: Array<{ plan: ReceiptPlanItem; data: Uint8Array }>;
  /** Could not be downloaded. */
  failed: ReceiptPlanItem[];
  /** Left out because the size cap was reached. */
  skippedForSize: ReceiptPlanItem[];
  totalBytes: number;
  capBytes: number;
  capHit: boolean;
}

export interface CollectOptions {
  /** Returns the file bytes, or throws / returns null when it cannot be fetched. */
  download: (storagePath: string) => Promise<Uint8Array | null>;
  maxTotalBytes?: number;
  /** Downloads in flight at once. */
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Downloads receipts in plan order. Once adding the next file would pass the
 * cap, that file and every later one are left out (not downloaded).
 */
export async function collectReceiptFiles(plan: ReceiptPlanItem[], options: CollectOptions): Promise<CollectedReceipts> {
  const capBytes = options.maxTotalBytes ?? MAX_PACKAGE_RECEIPT_BYTES;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const result: CollectedReceipts = { files: [], failed: [], skippedForSize: [], totalBytes: 0, capBytes, capHit: false };

  for (let start = 0; start < plan.length; start += concurrency) {
    if (result.capHit) {
      result.skippedForSize.push(...plan.slice(start));
      break;
    }
    const batch = plan.slice(start, start + concurrency);
    const downloaded = await Promise.all(batch.map(async item => {
      try {
        return await options.download(item.storagePath);
      } catch (error) {
        console.error('Could not download receipt for the CPA package:', item.storagePath, error);
        return null;
      }
    }));
    batch.forEach((item, i) => {
      const data = downloaded[i];
      if (result.capHit) result.skippedForSize.push(item);
      else if (!data) result.failed.push(item);
      else if (result.totalBytes + data.length > capBytes) {
        result.capHit = true;
        result.skippedForSize.push(item);
      } else {
        result.totalBytes += data.length;
        result.files.push({ plan: item, data });
      }
    });
    options.onProgress?.(Math.min(start + concurrency, plan.length), plan.length);
  }
  return result;
}

/** What the CPA package needs to know about the receipt files that went into the ZIP. */
export interface CpaReceiptInclusion {
  /** Expense id to path inside the package folder, for files that are in the ZIP. */
  zipPaths: Record<string, string>;
  failedCount: number;
  skippedForSizeCount: number;
  capHit: boolean;
  capBytes: number;
  totalBytes: number;
}

export function receiptInclusion(collected: CollectedReceipts): CpaReceiptInclusion {
  return {
    zipPaths: Object.fromEntries(collected.files.map(f => [f.plan.expenseId, f.plan.zipPath])),
    failedCount: collected.failed.length,
    skippedForSizeCount: collected.skippedForSize.length,
    capHit: collected.capHit,
    capBytes: collected.capBytes,
    totalBytes: collected.totalBytes,
  };
}
