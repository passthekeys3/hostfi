import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { ownsW9StoragePath, W9_BUCKET, W9_SIGNED_URL_SECONDS } from '@/lib/w9';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/nec/w9-requests/[id]/file — a 60-second signed URL for the uploaded W-9.
 * The bucket has no client policies, so this route is the only way an owner reaches the file.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'W-9 not found' }, { status: 404 });

    const auth = await authenticateRequest();
    const supabase = await createClient();
    const service = getServiceClient();
    if (!supabase || !service) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const { data: row } = await supabase
      .from('vendor_w9_requests')
      .select('id, user_id, status, file_path, file_name')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle();
    if (!row || row.user_id !== auth.userId || row.status !== 'received' || !ownsW9StoragePath(auth.userId, id, row.file_path)) {
      return NextResponse.json({ error: 'W-9 not found' }, { status: 404 });
    }

    const { data, error } = await service.storage
      .from(W9_BUCKET)
      .createSignedUrl(row.file_path as string, W9_SIGNED_URL_SECONDS);
    if (error || !data?.signedUrl) {
      console.error('W-9 signed URL error:', error);
      return NextResponse.json({ error: 'Could not open the W-9' }, { status: 500 });
    }
    return NextResponse.json(
      { url: data.signedUrl, fileName: row.file_name ?? null, expiresIn: W9_SIGNED_URL_SECONDS },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('W-9 file API error:', error);
    return NextResponse.json({ error: 'Could not open the W-9' }, { status: 500 });
  }
}
