import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { createAsyncRateLimiter } from '@/lib/rate-limit';
import { sendEmail } from '@/lib/email';
import { findOpenW9Request } from '@/lib/w9-server';
import {
  appBaseUrl,
  hashW9Token,
  sanitizeW9FileName,
  validateW9Upload,
  w9ReceivedEmail,
  w9StoragePath,
  W9_BUCKET,
  W9_INVALID_LINK_MESSAGE,
  W9_MAX_BYTES,
  W9_TOO_LARGE_MESSAGE,
} from '@/lib/w9';

const HOUR_MS = 60 * 60 * 1000;
const LINK_LIFETIME_MS = 30 * 24 * HOUR_MS;
const isIpLimited = createAsyncRateLimiter('w9-upload-ip', 10, HOUR_MS);
// Five attempts per link for its whole lifetime, including rejected files.
const isTokenLimited = createAsyncRateLimiter('w9-upload-token', 5, LINK_LIFETIME_MS);

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const invalidLink = () => NextResponse.json({ error: W9_INVALID_LINK_MESSAGE }, { status: 404, headers: NO_STORE });
const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: NO_STORE });

/** POST /api/w9/[token] — public W-9 upload for a vendor. No auth; the link is the credential. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (await isIpLimited(ip)) return reply({ error: 'Too many uploads. Try again later.' }, 429);

    const service = getServiceClient();
    if (!service) return reply({ error: 'Uploads are unavailable right now.' }, 503);

    const found = await findOpenW9Request(service, token);
    if (!found) return invalidLink();

    if (await isTokenLimited(hashW9Token(token))) {
      return reply({ error: 'Too many upload attempts for this link.' }, 429);
    }

    // Refuse oversized bodies before buffering them (multipart adds a little overhead).
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > W9_MAX_BYTES + 64 * 1024) return reply({ error: W9_TOO_LARGE_MESSAGE }, 413);

    let file: FormDataEntryValue | null;
    try {
      file = (await request.formData()).get('file');
    } catch {
      return reply({ error: 'Choose a file to upload.' }, 400);
    }
    if (!file || typeof file === 'string') return reply({ error: 'Choose a file to upload.' }, 400);

    const bytes = new Uint8Array(await file.arrayBuffer());
    const checked = validateW9Upload(bytes);
    if (!checked.ok) return reply({ error: checked.error }, checked.error === W9_TOO_LARGE_MESSAGE ? 413 : 400);

    const path = w9StoragePath(found.user_id, found.id, checked.type.ext);
    const { error: uploadError } = await service.storage
      .from(W9_BUCKET)
      .upload(path, bytes, { contentType: checked.type.mime, upsert: false });
    if (uploadError) {
      console.error('W-9 upload error:', uploadError);
      return reply({ error: 'The upload failed. Please try again.' }, 500);
    }

    // The status guard makes a second concurrent upload lose cleanly.
    const { data: updated, error: updateError } = await service
      .from('vendor_w9_requests')
      .update({
        status: 'received',
        file_path: path,
        file_name: sanitizeW9FileName(file.name),
        received_at: new Date().toISOString(),
      })
      .eq('id', found.id)
      .eq('status', 'requested')
      .select('id');
    if (updateError || !updated || updated.length === 0) {
      await service.storage.from(W9_BUCKET).remove([path]);
      if (updateError) {
        console.error('W-9 status update error:', updateError);
        return reply({ error: 'The upload failed. Please try again.' }, 500);
      }
      return invalidLink();
    }

    // Best effort: tell the host. No file is attached.
    try {
      const { data: profile } = await service.from('profiles').select('email').eq('id', found.user_id).maybeSingle();
      if (profile?.email) {
        const email = w9ReceivedEmail({ vendorName: found.vendor_name, dashboardUrl: `${appBaseUrl()}/dashboard/nec` });
        await sendEmail({ to: profile.email, subject: email.subject, html: email.html, tag: 'w9-received' });
      }
    } catch (error) {
      console.error('W-9 notice email failed:', error);
    }

    return reply({ success: true }, 200);
  } catch (error) {
    console.error('W-9 upload API error:', error);
    return reply({ error: 'The upload failed. Please try again.' }, 500);
  }
}
