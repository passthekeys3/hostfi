import { NextRequest, NextResponse, after } from 'next/server';
import { parseBillFromText, parseBillFromAttachment } from '@/lib/email-parser';
import { createRateLimiter } from '@/lib/rate-limit';
import { fireWebhookEvent } from '@/lib/integrations/webhooks';
import { verifyPostmarkRequest } from '@/lib/postmark-auth';
import { normalizeReceivedAt } from '@/lib/inbound-date';
import { checkMonthlyLimit, claimMonthlyUse, releaseAiClaim } from '@/lib/ai-limits';
import { getServiceClient } from '@/lib/supabase/service';
import type { Plan } from '@/lib/feature-gates';

// Longest email body kept for "Parse now" on unparsed inbox items
const MAX_STORED_BODY_CHARS = 20_000;

const isRateLimited = createRateLimiter('email-inbound', 60, 60_000); // 60 emails per minute

// Postmark inbound webhook payload types
interface PostmarkAttachment {
  Name: string;
  Content: string; // base64
  ContentType: string;
  ContentLength: number;
}

interface PostmarkInboundPayload {
  From: string;
  FromName: string;
  To: string;
  Subject: string;
  TextBody: string;
  HtmlBody: string;
  Date: string;
  MessageID: string;
  Attachments: PostmarkAttachment[];
  OriginalRecipient: string;
}

function extractInboundAddress(to: string): string | null {
  // Extract the local part from "user@in.hostfi.ai" or "Something <user@in.hostfi.ai>"
  const match = to.match(/<?([^<@\s]+)@in\.hostfi\.ai>?/i);
  return match?.[1]?.toLowerCase() ?? null;
}

async function lookupUserByInboundAddress(addressPrefix: string): Promise<{ userId: string; email: string; plan: Plan } | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return null;

  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(supabaseUrl, serviceKey);

  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, plan')
    .eq('inbound_email_prefix', addressPrefix)
    .single();

  // PGRST116: nobody has this address. Any other error is ours, so ask Postmark to try again.
  if (error && error.code !== 'PGRST116') throw new InboxSaveError(error.message);
  if (!data) return null;
  return { userId: data.id, email: data.email, plan: (data.plan || 'free') as Plan };
}

/** The email isn't stored anywhere yet, so Postmark has to send it again. */
class InboxSaveError extends Error {}

async function saveToInbox(
  userId: string,
  parsed: {
    vendor_name: string;
    amount: number;
    due_date: string | null;
    category_suggestion: string;
    confidence: number;
  },
  source: {
    from: string;
    subject: string;
    receivedAt: string;
  },
  options: { status?: 'unparsed'; rawText?: string } = {}
) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) throw new InboxSaveError('database not configured');

  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(supabaseUrl, serviceKey);

  const { error } = await supabase.from('parsed_emails').insert({
    user_id: userId,
    vendor_name: parsed.vendor_name,
    amount: parsed.amount,
    due_date: parsed.due_date,
    category: parsed.category_suggestion,
    confidence: parsed.confidence,
    source_from: source.from,
    source_subject: source.subject,
    status: options.status ?? (parsed.confidence >= 0.8 ? 'ready' : 'needs_review'),
    ...(options.rawText !== undefined ? { raw_text: options.rawText } : {}),
    received_at: source.receivedAt,
  });
  if (error) {
    throw new InboxSaveError(error.message);
  }
}

function verifyPostmarkSource(req: NextRequest): boolean {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
             req.headers.get('x-real-ip') ?? '';
  return verifyPostmarkRequest(
    { authorization: req.headers.get('authorization'), ip },
    { secret: process.env.POSTMARK_WEBHOOK_SECRET, nodeEnv: process.env.NODE_ENV }
  );
}

export async function POST(req: NextRequest) {
  // Verify request comes from Postmark
  if (!verifyPostmarkSource(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Rate limit by IP
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown';
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: 'Rate limited' }, { status: 429 });
  }

  try {
    const payload: PostmarkInboundPayload = await req.json();

    // Basic validation
    if (!payload.To || !payload.MessageID) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }

    // Extract the inbound address prefix
    const addressPrefix = extractInboundAddress(payload.To) 
      ?? extractInboundAddress(payload.OriginalRecipient);

    if (!addressPrefix) {
      console.error('Could not extract inbound address from:', payload.To);
      return NextResponse.json({ error: 'Invalid recipient' }, { status: 400 });
    }

    // Look up the user
    const user = await lookupUserByInboundAddress(addressPrefix);
    if (!user) {
      console.error('No user found for inbound prefix:', addressPrefix);
      // Still return 200 so Postmark doesn't retry
      return NextResponse.json({ status: 'no_user_found' }, { status: 200 });
    }

    // AI categorization limit: past it the bill is still parsed, but the category is left as "other".
    // Checked before the parse is reserved, because the reservation itself counts as a categorization.
    const usageDb = getServiceClient();
    const categorizations = await checkMonthlyLimit(usageDb, user.userId, user.plan, 'categorize');

    // Free plan: monthly email parse limit, reserved before parsing so simultaneous emails can't
    // all slip under it. Over it, or if the allowance can't be checked, the email is still stored
    // in the inbox but not sent to AI; the user can parse it later from the inbox.
    const claim = await claimMonthlyUse(usageDb, user.userId, user.plan, 'email_parse');
    const bodyText = (payload.TextBody || payload.HtmlBody?.replace(/<[^>]*>/g, ' ') || '').trim();
    const storeUnparsed = () => saveToInbox(
      user.userId,
      {
        vendor_name: payload.FromName || payload.From || 'Unknown sender',
        amount: 0,
        due_date: null,
        category_suggestion: 'other',
        confidence: 0,
      },
      {
        from: payload.From,
        subject: payload.Subject,
        receivedAt: normalizeReceivedAt(payload.Date),
      },
      { status: 'unparsed', rawText: bodyText.slice(0, MAX_STORED_BODY_CHARS) }
    );

    if (!claim.ok) {
      await storeUnparsed();
      return NextResponse.json({
        status: 'stored_unparsed',
        reason: claim.reason === 'limit' ? 'monthly_limit_reached' : 'limit_check_unavailable',
      });
    }

    const parseOptions = { userId: user.userId, categorize: !categorizations.limited, claimId: claim.claimId };

    // Parse the bill - try attachments first (PDFs/images are more reliable)
    let parsed = null;
    try {
      const MAX_ATTACHMENT_SIZE = 10_000_000; // 10MB
      const supportedAttachments = payload.Attachments?.filter(a =>
        (a.ContentType === 'application/pdf' || a.ContentType.startsWith('image/')) &&
        a.ContentLength <= MAX_ATTACHMENT_SIZE
      ) ?? [];

      if (supportedAttachments.length > 0) {
        // Use the first supported attachment
        const attachment = supportedAttachments[0];
        try {
          parsed = await parseBillFromAttachment(attachment.Content, attachment.ContentType, parseOptions);
        } catch (err) {
          console.error('Attachment parsing failed, falling back to text:', err);
        }
      }

      // Fall back to email body text
      if (!parsed && bodyText.length < 20) {
        if (!payload.Attachments?.length) return NextResponse.json({ status: 'no_content' }, { status: 200 });
        // The bill is in an attachment we couldn't read. Keep the email so the host knows it came.
        await storeUnparsed();
        return NextResponse.json({ status: 'stored_unparsed', reason: 'unreadable_attachment' });
      }
      if (!parsed) {
        const fullText = `From: ${payload.From}\nSubject: ${payload.Subject}\n\n${bodyText}`;
        try {
          parsed = await parseBillFromText(fullText, parseOptions);
        } catch (err) {
          console.error('Email text parsing failed, storing it unparsed:', err);
          await storeUnparsed();
          return NextResponse.json({ status: 'stored_unparsed', reason: 'parse_failed' });
        }
      }
    } finally {
      // Gives back the reserved parse only if no AI call recorded its usage.
      await releaseAiClaim(usageDb, claim.claimId);
    }

    // Save to inbox for user review
    await saveToInbox(user.userId, parsed, {
      from: payload.From,
      subject: payload.Subject,
      receivedAt: normalizeReceivedAt(payload.Date),
    });

    // Fire webhook event for receipt parsing
    after(() => fireWebhookEvent(user.userId, 'receipt.parsed', {
      vendor: parsed.vendor_name,
      amount: parsed.amount,
      due_date: parsed.due_date,
      category: parsed.category_suggestion,
      confidence: parsed.confidence,
      source_from: payload.From,
      source_subject: payload.Subject,
    }).catch(err => console.error('[email-inbound] Webhook error:', err)));

    return NextResponse.json({
      status: 'processed',
      vendor: parsed.vendor_name,
      amount: parsed.amount,
      confidence: parsed.confidence,
    });
  } catch (err) {
    console.error('Inbound email processing error:', err);
    if (err instanceof InboxSaveError) {
      return NextResponse.json({ status: 'error', message: 'Not saved' }, { status: 500 });
    }
    // Return 200 to prevent Postmark retries on our errors
    return NextResponse.json({ status: 'error', message: 'Processing failed' }, { status: 200 });
  }
}
