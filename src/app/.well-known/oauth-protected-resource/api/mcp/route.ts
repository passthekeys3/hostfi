import { NextResponse } from 'next/server';
import { mcpResourceUrl } from '@/lib/mcp/auth';

/**
 * OAuth protected-resource metadata for the MCP connector (RFC 9728). It tells a connecting app
 * that sign-in is handled by this project's Supabase Auth OAuth server.
 */
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  return NextResponse.json(
    {
      resource: mcpResourceUrl(),
      authorization_servers: [`${supabaseUrl.replace(/\/+$/, '')}/auth/v1`],
      bearer_methods_supported: ['header'],
      resource_name: 'HostFi',
    },
    { headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}
