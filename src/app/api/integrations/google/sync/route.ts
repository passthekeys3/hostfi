import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createRateLimiter } from '@/lib/rate-limit';
import { syncExpensesToSheets, getSpreadsheetUrl } from '@/lib/integrations/google-sync';

const isRateLimited = createRateLimiter('google-sync', 10, 60_000);

const ERRORS = {
  not_connected: 'Google Sheets needs to be connected again. Disconnect it, then connect it on the Integrations page.',
  no_tab: 'Your spreadsheet has no tab named "Expenses". Add one, or choose another spreadsheet.',
  failed: 'Google Sheets did not accept the sync. Please try again.',
};

/**
 * POST /api/integrations/google/sync: add every expense that isn't in the host's spreadsheet yet
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) return NextResponse.json({ error: 'Too many requests. Wait a minute, then try again.' }, { status: 429 });

    const result = await syncExpensesToSheets(auth.userId);
    if (!result.ok) {
      return NextResponse.json({ error: ERRORS[result.reason] }, { status: result.reason === 'failed' ? 502 : 400 });
    }
    return NextResponse.json({ success: true, added: result.added });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error(error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

/**
 * GET /api/integrations/google/sync — Get spreadsheet URL
 */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    const url = await getSpreadsheetUrl(auth.userId);

    if (!url) {
      return NextResponse.json({ connected: false });
    }

    return NextResponse.json({ connected: true, spreadsheet_url: url });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error(error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
