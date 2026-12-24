import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createRateLimiter } from '@/lib/rate-limit';
import { syncExpensesToSheets } from '@/lib/integrations/google-sync';

const isRateLimited = createRateLimiter('google-sync-expense', 30, 60_000);

/**
 * POST /api/integrations/google/sync-expense
 * Add one saved expense to Google Sheets (fire-and-forget from client)
 * Body: { expense_id }
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const auth = await authenticateRequest();

    const { expense_id } = (await request.json()) as { expense_id?: unknown };
    if (typeof expense_id !== 'string' || !expense_id) {
      return NextResponse.json({ error: 'Missing expense_id' }, { status: 400 });
    }

    await syncExpensesToSheets(auth.userId, expense_id);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('sync-expense error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
