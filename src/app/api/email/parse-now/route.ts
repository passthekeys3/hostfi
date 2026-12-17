import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { createRateLimiter } from '@/lib/rate-limit';
import { parseBillFromText } from '@/lib/email-parser';
import {
  AI_LIMIT_UNAVAILABLE_MESSAGE,
  UPGRADE_URL,
  categorizationLimitNotice,
  checkMonthlyLimit,
  claimMonthlyUse,
  emailParseLimitMessage,
  releaseAiClaim,
} from '@/lib/ai-limits';
import type { Plan } from '@/lib/feature-gates';

const isRateLimited = createRateLimiter('email-parse-now', 20, 60_000);

/**
 * POST /api/email/parse-now  { id }
 *
 * Parses an inbox item that was stored without AI because the Free monthly
 * email parse limit was used up. Works once the plan allows it (after an
 * upgrade) or in a new month.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();

    if (isRateLimited(auth.userId)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const id = body && typeof body === 'object' ? (body as { id?: unknown }).id : null;
    if (typeof id !== 'string' || !id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    const supabase = await createClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
    }

    // Row-level security limits this to the signed-in user's own items
    const { data: item } = await supabase
      .from('parsed_emails')
      .select('id, source_from, source_subject, raw_text, status')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!item) {
      return NextResponse.json({ error: 'Inbox item not found' }, { status: 404 });
    }
    if (item.status !== 'unparsed') {
      return NextResponse.json({ error: 'This email has already been parsed' }, { status: 409 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('plan')
      .eq('id', auth.userId)
      .single();
    const plan = (profile?.plan || 'free') as Plan;

    const text = (item.raw_text ?? '').trim();
    if (text.length < 20) {
      return NextResponse.json(
        { error: "This email has no readable text to parse. Forward the bill to your HostFi address again." },
        { status: 422 }
      );
    }

    // Checked before the parse is reserved: the reservation itself counts as a categorization.
    const usageDb = getServiceClient();
    const categorizations = await checkMonthlyLimit(usageDb, auth.userId, plan, 'categorize');
    const categorize = !categorizations.limited;

    // Reserve one parse so simultaneous requests can't all slip under the Free limit.
    const claim = await claimMonthlyUse(usageDb, auth.userId, plan, 'email_parse');
    if (!claim.ok) {
      return claim.reason === 'limit'
        ? NextResponse.json({ error: emailParseLimitMessage(claim.limit), upgrade_url: UPGRADE_URL }, { status: 403 })
        : NextResponse.json({ error: AI_LIMIT_UNAVAILABLE_MESSAGE }, { status: 503 });
    }

    let parsed;
    try {
      parsed = await parseBillFromText(
        `From: ${item.source_from ?? ''}\nSubject: ${item.source_subject ?? ''}\n\n${text}`,
        { userId: auth.userId, categorize, claimId: claim.claimId }
      );
    } finally {
      // Removes the reservation only if the parse never recorded its usage.
      await releaseAiClaim(usageDb, claim.claimId);
    }

    const update = {
      vendor_name: parsed.vendor_name,
      amount: parsed.amount,
      due_date: parsed.due_date,
      category: parsed.category_suggestion,
      confidence: parsed.confidence,
      status: parsed.confidence >= 0.8 ? 'ready' : 'needs_review',
    };
    const { error: updateError } = await supabase
      .from('parsed_emails')
      .update(update)
      .eq('id', id)
      .eq('user_id', auth.userId);
    if (updateError) {
      console.error('parse-now update failed:', updateError);
      return NextResponse.json({ error: 'Failed to save parsed bill' }, { status: 500 });
    }

    return NextResponse.json({
      item: { id, ...update },
      ...(categorize
        ? {}
        : { notice: categorizationLimitNotice(categorizations.limit), upgrade_url: UPGRADE_URL }),
    });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('parse-now error:', error);
    return NextResponse.json({ error: 'Failed to parse email' }, { status: 500 });
  }
}
