import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DELETE /api/nec/w9-requests/[id] — cancel an open request. A received W-9 is not cancelled. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Request not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data: existing } = await supabase
      .from('vendor_w9_requests')
      .select('id, status')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    if (existing.status === 'cancelled') return NextResponse.json({ success: true });
    if (existing.status !== 'requested') {
      return NextResponse.json({ error: 'This W-9 has already been received.' }, { status: 409 });
    }

    const { error } = await supabase
      .from('vendor_w9_requests')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .eq('user_id', auth.userId)
      .eq('status', 'requested');
    if (error) {
      console.error('W-9 cancel error:', error);
      return NextResponse.json({ error: 'Failed to cancel request' }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('W-9 request API error:', error);
    return NextResponse.json({ error: 'Failed to cancel request' }, { status: 500 });
  }
}
