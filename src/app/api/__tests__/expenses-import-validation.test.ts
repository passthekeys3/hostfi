import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({ authenticateRequest: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: vi.fn(() => vi.fn(() => false)) }));

import { authenticateRequest } from '@/lib/auth';
import { POST } from '@/app/api/expenses/import/route';

function post(body: unknown) {
  return POST(new NextRequest('http://localhost:3000/api/expenses/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
    body: JSON.stringify(body),
  }));
}

const row = (over: Record<string, unknown> = {}) => ({
  date: '2026-03-01', amount: 42, description: 'Supplies run', property: 'Cabin', property_id: 'p1',
  category: 'supplies', vendor: 'Store', notes: '', ...over,
});

describe('POST /api/expenses/import validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticateRequest).mockResolvedValue({ authenticated: true, userId: 'u1', email: 'u@example.com' });
  });

  it('maps an unknown category to other instead of failing the batch', async () => {
    const body = await (await post({ expenses: [row({ category: 'utilities' }), row({ description: 'Power', category: 'utility' })] })).json();
    expect(body.imported).toBe(2);
    expect(body.expenses.map((e: { category: string }) => e.category)).toEqual(['other', 'utility']);
  });

  it('skips impossible dates and non-numeric amounts', async () => {
    const body = await (await post({ expenses: [row({ date: '2026-13-45' }), row({ amount: 'NaN' }), row()] })).json();
    expect(body.imported).toBe(1);
    expect(body.skipped).toBe(2);
  });

  it('skips rows whose description is not text without failing the import', async () => {
    const res = await post({ expenses: [row({ description: 123 }), row()], existingExpenses: [{ bogus: true }] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.imported).toBe(1);
    expect(body.skipped).toBe(1);
  });
});
