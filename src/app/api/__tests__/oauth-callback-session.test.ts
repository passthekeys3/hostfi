import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({ auth: vi.fn(), upsert: vi.fn() }));
vi.mock('@/lib/auth', () => ({ authenticateRequest: h.auth }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({ upsert: h.upsert }) }) }));
vi.mock('@/lib/integrations/hospitable', () => ({ fetchUser: async () => ({ id: 'h1' }) }));

import { GET as ownerrez } from '../integrations/ownerrez/callback/route';
import { GET as hospitable } from '../integrations/hospitable/callback/route';

const state = Buffer.from(JSON.stringify({ userId: 'host-a', csrf: 'x', ts: Date.now() })).toString('base64url');
const request = (provider: string) =>
  new NextRequest(`https://hostfi.ai/api/integrations/${provider}/callback?code=c&state=${state}`, { headers: { cookie: `oauth_state=${state}` } });

beforeEach(() => {
  vi.clearAllMocks();
  h.upsert.mockResolvedValue({ error: null });
  for (const k of ['OWNERREZ_OAUTH_CLIENT_ID', 'OWNERREZ_OAUTH_CLIENT_SECRET', 'HOSPITABLE_CLIENT_ID', 'HOSPITABLE_CLIENT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY']) vi.stubEnv(k, 'x');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.com');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://hostfi.ai');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'token', refresh_token: 'refresh', user_id: 1 })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe.each([['ownerrez', ownerrez], ['hospitable', hospitable]] as const)('%s return page', (provider, GET) => {
  const location = async () => (await GET(request(provider))).headers.get('location') ?? '';

  it('connects the host who started it', async () => {
    h.auth.mockResolvedValue({ userId: 'host-a' });
    expect(await location()).toContain(`${provider}=connected`);
    expect(h.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a different signed-in host', async () => {
    h.auth.mockResolvedValue({ userId: 'host-b' });
    expect(await location()).toContain('reason=session_mismatch');
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it('sends a signed-out visitor to sign in', async () => {
    h.auth.mockRejectedValue(NextResponse.json({}, { status: 401 }));
    expect(await location()).toBe('https://hostfi.ai/login?next=%2Fdashboard%2Fintegrations');
    expect(h.upsert).not.toHaveBeenCalled();
  });
});
