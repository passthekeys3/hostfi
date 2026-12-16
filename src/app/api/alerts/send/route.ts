import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { sendAlertEmail, type AlertType } from '@/lib/alerts/send';

function isAuthorized(header: string | null): boolean {
  const secret = process.env.INTERNAL_API_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/alerts/send
 * Internal endpoint to fire an alert. Protected by the X-HostFi-Internal header,
 * which must equal INTERNAL_API_SECRET.
 * Body: { user_id: string, alert_type: string, data: object }
 */
export async function POST(request: NextRequest) {
  try {
    if (!isAuthorized(request.headers.get('X-HostFi-Internal'))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { user_id, alert_type, data } = body as {
      user_id: string;
      alert_type: AlertType;
      data: Record<string, unknown>;
    };

    if (!user_id || !alert_type || !data) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const result = await sendAlertEmail(user_id, alert_type, data);

    if (result.error) {
      if (result.error === 'Not configured') {
        return NextResponse.json({ error: result.error }, { status: 500 });
      }
      if (result.error.startsWith('Unknown alert type')) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('POST /api/alerts/send error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
