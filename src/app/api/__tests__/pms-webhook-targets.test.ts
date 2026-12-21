import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ insert: vi.fn(), db: null as unknown }));
vi.mock('@/lib/integrations/pms-route-helpers', () => ({ getServiceClient: () => h.db }));
vi.mock('@/lib/property-billing', () => ({ insertPropertyWithBilling: h.insert, reconcileBillingBestEffort: vi.fn() }));

import { POST } from '../integrations/ownerrez/webhook/route';
import { resolveWebhookTargets } from '@/lib/integrations/webhook-targets';

type Conn = { user_id: string; credentials: unknown; metadata: Record<string, unknown> };
type Write = { table: string; op: string; filters: [string, unknown][] };
let writes: Write[];

function makeDb(connections: Conn[]) {
  return {
    from(table: string) {
      const w: Write = { table, op: 'select', filters: [] };
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: () => { w.op = 'insert'; writes.push(w); return chain; },
        update: () => { w.op = 'update'; writes.push(w); return chain; },
        delete: () => { w.op = 'delete'; writes.push(w); return chain; },
        eq: (c: string, v: unknown) => { w.filters.push([c, v]); return chain; },
        single: () => Promise.resolve({ data: null, error: null }),
        then: (res: (v: unknown) => unknown) =>
          Promise.resolve({ data: table === 'integration_connections' && w.op === 'select' ? connections : null, error: null }).then(res),
      };
      return chain;
    },
  };
}

const send = (body: Record<string, unknown>) =>
  POST(new NextRequest('https://hostfi.ai/api/integrations/ownerrez/webhook', {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from('u:p').toString('base64') },
    body: JSON.stringify(body),
  }));

const conn = (user_id: string, ownerrez_user_id: number | null): Conn => ({ user_id, credentials: null, metadata: { ownerrez_user_id } });

beforeEach(() => {
  vi.clearAllMocks();
  writes = [];
  vi.stubEnv('OWNERREZ_WEBHOOK_USER', 'u');
  vi.stubEnv('OWNERREZ_WEBHOOK_PASSWORD', 'p');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.insert.mockResolvedValue({ status: 'inserted' });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('ownerrez webhook account matching', () => {
  it('disconnects only the matching host on revocation', async () => {
    h.db = makeDb([conn('a', 1), conn('b', 2), conn('legacy', null)]);
    expect((await send({ action: 'application_authorization_revoked', user_id: 2 })).status).toBe(200);
    expect(writes).toHaveLength(1);
    expect(writes[0].filters).toContainEqual(['user_id', 'b']);
  });

  it('disconnects nobody when the account matches no host', async () => {
    h.db = makeDb([conn('a', 1), conn('legacy', null)]);
    expect((await send({ action: 'application_authorization_revoked', user_id: 99 })).status).toBe(200);
    expect(writes).toHaveLength(0);
  });

  it('adds a new property only to the matching host', async () => {
    const event = { action: 'entity_create', entity_type: 'property', entity_id: 5, entity: { id: 5, name: 'Cabin' } };
    h.db = makeDb([conn('a', 1), conn('b', 2)]);
    await send({ ...event, user_id: 99 });
    expect(h.insert).not.toHaveBeenCalled();
    await send({ ...event, user_id: 1 });
    expect(h.insert).toHaveBeenCalledTimes(1);
    expect(h.insert.mock.calls[0][1]).toBe('a');
  });
});

describe('resolveWebhookTargets', () => {
  const all = [{ id: '1' }, { id: null }, { id: '2' }];
  it('compares ids as text', () => {
    expect(resolveWebhookTargets(all, 1, c => c.id)).toEqual({ connections: [{ id: '1' }], matched: true });
  });
  it('never returns connections known to belong to another account', () => {
    expect(resolveWebhookTargets(all, 9, c => c.id)).toEqual({ connections: [{ id: null }], matched: false });
    expect(resolveWebhookTargets(all, undefined, c => c.id)).toEqual({ connections: [{ id: null }], matched: false });
  });
});
