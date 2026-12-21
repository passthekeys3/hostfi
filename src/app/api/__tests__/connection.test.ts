import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ update: vi.fn(), metadata: { team_id: 'T1' } as Record<string, unknown> | null }));
vi.mock('@/lib/auth', () => ({ authenticateRequest: async () => ({ userId: 'u1', authenticated: true }) }));
vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: () => {
      const filters: [string, unknown][] = [];
      const q: Record<string, unknown> = {
        select: () => q,
        update: (row: unknown) => { h.update(row, filters); return q; },
        eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
        maybeSingle: async () => ({ data: h.metadata && { metadata: h.metadata }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res),
      };
      return q;
    },
  }),
}));

import { DELETE, PATCH } from '../integrations/connection/route';

const URL_ = 'https://hostfi.ai/api/integrations/connection';
const patch = (body: unknown) => PATCH(new NextRequest(URL_, { method: 'PATCH', body: JSON.stringify(body) }));
const settings = { expense_channel_id: 'C1', expense_channel_name: 'bills', alert_channel_id: 'C2', alert_channel_name: 'alerts', notifications: { anomaly: true } };

beforeEach(() => { vi.clearAllMocks(); h.metadata = { team_id: 'T1' }; });

describe('connection changes from the browser', () => {
  it('saves Slack settings and keeps the workspace id', async () => {
    const res = await patch({ ...settings, team_id: 'T-OTHER', hospitable_connect_customer_id: 'x' });
    expect(res.status).toBe(200);
    expect(h.update.mock.calls[0][0]).toEqual({ metadata: { team_id: 'T1', ...settings } });
    expect(h.update.mock.calls[0][1]).toContainEqual(['user_id', 'u1']);
  });

  it('rejects incomplete settings and a missing connection', async () => {
    expect((await patch({ expense_channel_id: 'C1' })).status).toBe(400);
    h.metadata = null;
    expect((await patch(settings)).status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it('disconnects only the listed providers and clears tokens', async () => {
    const del = (p: string) => DELETE(new NextRequest(`${URL_}?provider=${p}`, { method: 'DELETE' }));
    expect((await del('plaid')).status).toBe(400);
    expect((await del('slack')).status).toBe(200);
    expect(h.update.mock.calls[0][0]).toMatchObject({ active: false, credentials: null, refresh_token: null });
    expect(h.update.mock.calls[0][1]).toEqual([['user_id', 'u1'], ['provider', 'slack']]);
  });
});
