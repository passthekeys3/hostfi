import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import { sendEmail } from '@/lib/email';
import { normalizeVendorKey } from '@/lib/nec-1099';
import { w9HostName } from '@/lib/w9-server';
import {
  generateW9Token,
  isValidVendorEmail,
  w9ExpiryFrom,
  w9Link,
  w9RequestEmail,
} from '@/lib/w9';

const isRateLimited = createAsyncRateLimiter('w9-request', 20, 60 * 60 * 1000);

const REQUEST_COLUMNS = 'id, vendor_key, vendor_name, vendor_email, status, requested_at, received_at, expires_at';

/** GET /api/nec/w9-requests — the signed-in user's W-9 requests (no token hash, no file path). */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data, error } = await supabase
      .from('vendor_w9_requests')
      .select(REQUEST_COLUMNS)
      .eq('user_id', auth.userId)
      .order('requested_at', { ascending: false });
    if (error) {
      console.error('W-9 request list error:', error);
      return NextResponse.json({ error: 'Failed to load W-9 requests' }, { status: 500 });
    }
    return NextResponse.json({ requests: data ?? [] });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('W-9 requests API error:', error);
    return NextResponse.json({ error: 'Failed to load W-9 requests' }, { status: 500 });
  }
}

/** POST /api/nec/w9-requests — create a request and optionally email the vendor the link. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();

    if (await isRateLimited(auth.userId)) {
      return NextResponse.json({ error: 'Too many W-9 requests. Try again later.' }, { status: 429 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const vendorName = typeof body.vendor_name === 'string' ? body.vendor_name.trim() : '';
    const vendorKey = typeof body.vendor_key === 'string' ? normalizeVendorKey(body.vendor_key) : '';
    const rawEmail = typeof body.vendor_email === 'string' ? body.vendor_email.trim() : '';
    if (!vendorKey || vendorKey.length > 200) {
      return NextResponse.json({ error: 'A vendor is required.' }, { status: 400 });
    }
    if (!vendorName || vendorName.length > 200) {
      return NextResponse.json({ error: 'A vendor name is required.' }, { status: 400 });
    }
    if (rawEmail && !isValidVendorEmail(rawEmail)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    }

    const service = getServiceClient();
    if (!service) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    // Re-requesting replaces the previous open request for this vendor.
    const { error: cancelError } = await service
      .from('vendor_w9_requests')
      .update({ status: 'cancelled' })
      .eq('user_id', auth.userId)
      .eq('vendor_key', vendorKey)
      .eq('status', 'requested');
    if (cancelError) {
      console.error('W-9 cancel previous error:', cancelError);
      return NextResponse.json({ error: 'Failed to create W-9 request' }, { status: 500 });
    }

    const now = new Date();
    const expiresAt = w9ExpiryFrom(now);
    const { token, hash } = generateW9Token();
    const { data: created, error: insertError } = await service
      .from('vendor_w9_requests')
      .insert({
        user_id: auth.userId,
        vendor_key: vendorKey,
        vendor_name: vendorName,
        vendor_email: rawEmail || null,
        token_hash: hash,
        status: 'requested',
        requested_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
      })
      .select(REQUEST_COLUMNS)
      .single();
    if (insertError || !created) {
      if (insertError?.code === '23505') {
        return NextResponse.json({ error: 'A request for this vendor was just created. Try again.' }, { status: 409 });
      }
      console.error('W-9 request insert error:', insertError);
      return NextResponse.json({ error: 'Failed to create W-9 request' }, { status: 500 });
    }

    const link = w9Link(token);
    let emailSent = false;
    if (rawEmail) {
      const email = w9RequestEmail({
        hostName: await w9HostName(service, auth.userId),
        vendorName,
        link,
        expiresAt,
      });
      emailSent = await sendEmail({ to: rawEmail, subject: email.subject, html: email.html, tag: 'w9-request' });
    }

    return NextResponse.json({ success: true, request: created, link, emailSent }, { status: 201 });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('W-9 requests API error:', error);
    return NextResponse.json({ error: 'Failed to create W-9 request' }, { status: 500 });
  }
}
