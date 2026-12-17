import { describe, it, expect, vi } from 'vitest';
import { collectReceiptFiles, planReceiptFiles, receiptInclusion } from '../receipt-bundle';
import { validateZipPaths } from '../zip';
import type { Expense, Property } from '../types';

const prop = (id: string, name: string): Property => ({
  id, user_id: 'u', name, address_line1: '1 Main', city: 'Austin', state: 'TX', zip: '78701',
  property_type: 'str', bedrooms: 1, bathrooms: 1, created_at: '', updated_at: '',
});

const exp = (over: Partial<Expense>): Expense => ({
  id: 'e1', user_id: 'u', property_id: 'p1', category: 'cleaning', description: 'Turnover', vendor: 'Sparkle LLC', amount: 100,
  date: '2025-03-01', frequency: 'one-time', is_recurring: false, recurring_expense_id: null, source: 'manual',
  status: 'paid', payment_method: null, notes: null, receipt_url: null, utility_account_id: null,
  billing_period_start: null, billing_period_end: null, due_date: null, raw_email_id: null, confidence_score: null,
  created_at: '', updated_at: '', paid_at: null, ...over,
});

describe('planReceiptFiles', () => {
  const properties = [prop('p1', 'Beach house')];
  it('plans only storage paths for the year, inside the owner folder', () => {
    const plan = planReceiptFiles([
      exp({ id: 'a', receipt_url: 'u/a/1-x.pdf' }),
      exp({ id: 'b', receipt_url: 'https://x.test/r.pdf' }),
      exp({ id: 'c', receipt_url: 'other-user/c/1-x.pdf' }),
      exp({ id: 'd', receipt_url: 'u/d/1-x.pdf', date: '2024-12-31' }),
      exp({ id: 'e', receipt_url: null }),
    ], properties, 2025);
    expect(plan).toEqual([{ expenseId: 'a', storagePath: 'u/a/1-x.pdf', zipPath: 'receipts/Beach_house/2025-03-01_Sparkle_LLC_100.00.pdf' }]);
  });
  it('gives same-day same-vendor receipts different paths that pass ZIP validation', () => {
    const plan = planReceiptFiles([
      exp({ id: 'a', receipt_url: 'u/a/1-x.pdf' }),
      exp({ id: 'b', receipt_url: 'u/b/1-y.pdf' }),
    ], properties, 2025);
    expect(new Set(plan.map(p => p.zipPath)).size).toBe(2);
    expect(() => validateZipPaths(plan.map(p => `folder/${p.zipPath}`))).not.toThrow();
  });
});

const plan = (n: number) => Array.from({ length: n }, (_, i) => ({ expenseId: `e${i}`, storagePath: `u/e${i}/1-x.pdf`, zipPath: `receipts/P/${i}.pdf` }));

describe('collectReceiptFiles', () => {
  it('downloads everything under the cap', async () => {
    const download = vi.fn(async () => new Uint8Array(10));
    const out = await collectReceiptFiles(plan(5), { download, concurrency: 2 });
    expect(out.files).toHaveLength(5);
    expect(out.totalBytes).toBe(50);
    expect(out.capHit).toBe(false);
    expect(Object.keys(receiptInclusion(out).zipPaths)).toHaveLength(5);
  });
  it('stops at the cap and reports what was left out', async () => {
    const download = vi.fn(async () => new Uint8Array(40));
    const out = await collectReceiptFiles(plan(6), { download, maxTotalBytes: 100, concurrency: 1 });
    expect(out.files).toHaveLength(2);
    expect(out.capHit).toBe(true);
    expect(out.skippedForSize).toHaveLength(4);
    expect(download).toHaveBeenCalledTimes(3); // the third did not fit; the rest were not fetched
    const inclusion = receiptInclusion(out);
    expect(inclusion.skippedForSizeCount).toBe(4);
    expect(inclusion.totalBytes).toBe(80);
  });
  it('records failures without stopping', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const download = vi.fn(async (path: string) => {
      if (path.includes('e1')) throw new Error('boom');
      if (path.includes('e2')) return null;
      return new Uint8Array(1);
    });
    const out = await collectReceiptFiles(plan(4), { download });
    expect(out.files.map(f => f.plan.expenseId)).toEqual(['e0', 'e3']);
    expect(out.failed.map(f => f.expenseId)).toEqual(['e1', 'e2']);
  });
  it('reports progress', async () => {
    const seen: number[] = [];
    await collectReceiptFiles(plan(5), { download: async () => new Uint8Array(1), concurrency: 2, onProgress: done => seen.push(done) });
    expect(seen).toEqual([2, 4, 5]);
  });
});
