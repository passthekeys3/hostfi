// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { hashW9Token } from '@/lib/w9';

type Row = Record<string, unknown>;
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const REQ_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'T'.repeat(43);

let tables: Record<string, Row[]> = {};
let storage: { uploads: Array<{ path: string; contentType?: string }>; removed: string[]; signed: Array<{ path: string; ttl: number }> };
let authUser: string | null = USER;
let limited: Record<string, boolean> = {};
let limiterCalls: Array<{ name: string; key: string }> = [];
let emails: Array<{ to: string; subject: string; html: string }> = [];
let uploadError: unknown = null;

function fakeClient() {
  return {
    storage: {
      from: () => ({
        upload: async (path: string, _b: unknown, opts: { contentType?: string }) => {
          if (uploadError) return { error: uploadError };
          storage.uploads.push({ path, contentType: opts.contentType });
          return { error: null };
        },
        remove: async (paths: string[]) => { storage.removed.push(...paths); return { error: null }; },
        createSignedUrl: async (path: string, ttl: number) => { storage.signed.push({ path, ttl }); return { data: { signedUrl: `https://signed.example/${path}?t=1` }, error: null }; },
      }),
    },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: Row = {};
      let wantSingle = false;
      let lim = Infinity;
      let cols: string[] | null = null;
      const project = (r: Row | null) => (r && cols ? Object.fromEntries(cols.map(c => [c, r[c]])) : r);
      const self: Record<string, unknown> = {};
      const run = () => {
        const rows = (tables[table] ??= []);
        if (op === 'insert') {
          const created = { id: REQ_ID, requested_at: new Date().toISOString(), received_at: null, ...payload };
          rows.push(created);
          return { data: wantSingle ? project(created) : [project(created)], error: null };
        }
        const matched = rows.filter(r => filters.every(f => f(r)));
        if (op === 'update') { matched.forEach(r => Object.assign(r, payload)); return { data: matched, error: null }; }
        if (op === 'delete') { tables[table] = rows.filter(r => !matched.includes(r)); return { data: matched, error: null }; }
        const out = matched.slice(0, lim);
        return { data: wantSingle ? project(out[0] ?? null) : out.map(project), error: null };
      };
      self.select = (c?: string) => { if (c && c !== '*') cols = c.split(',').map(x => x.trim()); return self; };
      self.eq = (col: string, val: unknown) => { filters.push(r => r[col] === val); return self; };
      self.order = () => self;
      self.limit = (n: number) => { lim = n; return self; };
      self.insert = (p: Row) => { op = 'insert'; payload = p; return self; };
      self.update = (p: Row) => { op = 'update'; payload = p; return self; };
      self.delete = () => { op = 'delete'; return self; };
      self.single = () => { wantSingle = true; return Promise.resolve(run()); };
      self.maybeSingle = () => { wantSingle = true; return Promise.resolve(run()); };
      self.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
      return self;
    },
  };
}

vi.mock('@/lib/auth', () => ({
  authenticateRequest: async () => {
    if (!authUser) throw NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return { authenticated: true, userId: authUser };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient() }));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => fakeClient() }));
vi.mock('@/lib/rate-limit', () => ({
  createAsyncRateLimiter: (name: string) => async (key: string) => {
    limiterCalls.push({ name, key });
    return limited[name] === true;
  },
}));
vi.mock('@/lib/email', () => ({
  sendEmail: async (e: { to: string; subject: string; html: string }) => { emails.push(e); return true; },
}));

const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '9.9.9.9' } });

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
function upload(bytes: Uint8Array, name = 'w9.pdf') {
  const form = new FormData();
  form.append('file', new File([bytes as BlobPart], name, { type: 'application/pdf' }));
  return new NextRequest(`https://hostfi.ai/api/w9/${TOKEN}`, { method: 'POST', body: form, headers: { 'x-forwarded-for': '9.9.9.9' } });
}
const tokenParams = (t = TOKEN) => ({ params: Promise.resolve({ token: t }) });
const idParams = (id = REQ_ID) => ({ params: Promise.resolve({ id }) });
const future = () => new Date(Date.now() + 86_400_000).toISOString();

function openRequest(over: Row = {}): Row {
  return {
    id: REQ_ID, user_id: USER, vendor_key: 'ada cleaner', vendor_name: 'Ada Cleaner', vendor_email: null,
    token_hash: hashW9Token(TOKEN), status: 'requested', file_path: null, file_name: null, expires_at: future(), ...over,
  };
}

beforeEach(() => {
  tables = {
    profiles: [{ id: USER, full_name: 'Sam Host', email: 'sam@example.com' }],
    properties: [{ id: 'p1', user_id: USER, name: 'Beach House' }],
    vendor_w9_requests: [],
  };
  storage = { uploads: [], removed: [], signed: [] };
  authUser = USER;
  limited = {};
  limiterCalls = [];
  emails = [];
  uploadError = null;
});

describe('POST /api/nec/w9-requests', () => {
  it('requires sign-in', async () => {
    authUser = null;
    const { POST } = await import('../nec/w9-requests/route');
    expect((await POST(json('https://hostfi.ai/api/nec/w9-requests', 'POST', {}))).status).toBe(401);
  });

  it('rate limits 20 per hour per user', async () => {
    limited['w9-request'] = true;
    const { POST } = await import('../nec/w9-requests/route');
    const res = await POST(json('https://hostfi.ai/api/nec/w9-requests', 'POST', { vendor_key: 'a', vendor_name: 'A' }));
    expect(res.status).toBe(429);
    expect(limiterCalls[0]).toEqual({ name: 'w9-request', key: USER });
  });

  it('validates the body', async () => {
    const { POST } = await import('../nec/w9-requests/route');
    const url = 'https://hostfi.ai/api/nec/w9-requests';
    expect((await POST(json(url, 'POST', { vendor_name: 'A' }))).status).toBe(400);
    expect((await POST(json(url, 'POST', { vendor_key: 'a' }))).status).toBe(400);
    expect((await POST(json(url, 'POST', { vendor_key: 'a', vendor_name: 'A', vendor_email: 'nope' }))).status).toBe(400);
    expect(tables.vendor_w9_requests).toHaveLength(0);
  });

  it('stores only the token hash, returns the link, and emails an escaped message', async () => {
    const { POST } = await import('../nec/w9-requests/route');
    tables.profiles[0].full_name = '<b>Sam</b>';
    const res = await POST(json('https://hostfi.ai/api/nec/w9-requests', 'POST', {
      vendor_key: '  Ada   Cleaner ', vendor_name: 'Ada <Cleaner>', vendor_email: 'ada@example.com', user_id: OTHER,
    }));
    expect(res.status).toBe(201);
    const body = await res.json();
    const token = String(body.link).split('/w9/')[1];
    expect(body.link).toMatch(/^https:\/\/hostfi\.ai\/w9\/[A-Za-z0-9_-]{43}$/);
    const stored = tables.vendor_w9_requests[0];
    expect(stored.token_hash).toBe(hashW9Token(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.user_id).toBe(USER);
    expect(stored.vendor_key).toBe('ada cleaner');
    expect(stored.status).toBe('requested');
    expect(new Date(stored.expires_at as string).getTime() - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    expect(body.request.token_hash).toBeUndefined();
    expect(body.emailSent).toBe(true);
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe('ada@example.com');
    expect(emails[0].html).toContain('&lt;b&gt;Sam&lt;/b&gt;');
    expect(emails[0].html).not.toContain('<b>Sam');
    expect(emails[0].html).toContain(body.link);
    expect(emails[0].html).not.toContain('sam@example.com');
  });

  it('does not email when no vendor email is given', async () => {
    const { POST } = await import('../nec/w9-requests/route');
    const res = await POST(json('https://hostfi.ai/api/nec/w9-requests', 'POST', { vendor_key: 'ada', vendor_name: 'Ada' }));
    expect(res.status).toBe(201);
    expect(emails).toHaveLength(0);
  });

  it('cancels the previous open request for the same vendor only', async () => {
    tables.vendor_w9_requests = [
      openRequest({ id: 'old', token_hash: 'h1' }),
      openRequest({ id: 'other-vendor', vendor_key: 'pool guy', token_hash: 'h2' }),
      openRequest({ id: 'other-user', user_id: OTHER, token_hash: 'h3' }),
      openRequest({ id: 'done', status: 'received', token_hash: 'h4' }),
    ];
    const { POST } = await import('../nec/w9-requests/route');
    await POST(json('https://hostfi.ai/api/nec/w9-requests', 'POST', { vendor_key: 'Ada Cleaner', vendor_name: 'Ada Cleaner' }));
    const status = (id: string) => tables.vendor_w9_requests.find(r => r.id === id)?.status;
    expect(status('old')).toBe('cancelled');
    expect(status('other-vendor')).toBe('requested');
    expect(status('other-user')).toBe('requested');
    expect(status('done')).toBe('received');
  });
});

describe('GET /api/nec/w9-requests', () => {
  it('lists only the signed-in user rows', async () => {
    tables.vendor_w9_requests = [openRequest(), openRequest({ id: 'x', user_id: OTHER, token_hash: 'h' })];
    const { GET } = await import('../nec/w9-requests/route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).requests).toHaveLength(1);
  });
});

describe('DELETE /api/nec/w9-requests/[id]', () => {
  it('cancels an open request and 404s for someone else', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { DELETE } = await import('../nec/w9-requests/[id]/route');
    authUser = OTHER;
    expect((await DELETE(json('https://hostfi.ai/x', 'DELETE'), idParams())).status).toBe(404);
    expect(tables.vendor_w9_requests[0].status).toBe('requested');
    authUser = USER;
    expect((await DELETE(json('https://hostfi.ai/x', 'DELETE'), idParams())).status).toBe(200);
    expect(tables.vendor_w9_requests[0].status).toBe('cancelled');
  });

  it('does not cancel a received W-9', async () => {
    tables.vendor_w9_requests = [openRequest({ status: 'received' })];
    const { DELETE } = await import('../nec/w9-requests/[id]/route');
    expect((await DELETE(json('https://hostfi.ai/x', 'DELETE'), idParams())).status).toBe(409);
    expect((await DELETE(json('https://hostfi.ai/x', 'DELETE'), idParams('not-a-uuid'))).status).toBe(404);
  });
});

describe('GET /api/nec/w9-requests/[id]/file', () => {
  const received = (over: Row = {}) => openRequest({ status: 'received', file_path: `${USER}/${REQ_ID}/1.pdf`, file_name: 'w9.pdf', ...over });

  it('returns a 60-second signed URL to the owner', async () => {
    tables.vendor_w9_requests = [received()];
    const { GET } = await import('../nec/w9-requests/[id]/file/route');
    const res = await GET(json('https://hostfi.ai/x', 'GET'), idParams());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toContain(`${USER}/${REQ_ID}/1.pdf`);
    expect(body.expiresIn).toBe(60);
    expect(storage.signed).toEqual([{ path: `${USER}/${REQ_ID}/1.pdf`, ttl: 60 }]);
  });

  it('requires sign-in and refuses other users', async () => {
    tables.vendor_w9_requests = [received()];
    const { GET } = await import('../nec/w9-requests/[id]/file/route');
    authUser = null;
    expect((await GET(json('https://hostfi.ai/x', 'GET'), idParams())).status).toBe(401);
    authUser = OTHER;
    expect((await GET(json('https://hostfi.ai/x', 'GET'), idParams())).status).toBe(404);
    expect(storage.signed).toHaveLength(0);
  });

  it('refuses an open request and a tampered path', async () => {
    const { GET } = await import('../nec/w9-requests/[id]/file/route');
    tables.vendor_w9_requests = [openRequest()];
    expect((await GET(json('https://hostfi.ai/x', 'GET'), idParams())).status).toBe(404);
    tables.vendor_w9_requests = [received({ file_path: `${OTHER}/${REQ_ID}/1.pdf` })];
    expect((await GET(json('https://hostfi.ai/x', 'GET'), idParams())).status).toBe(404);
    expect(storage.signed).toHaveLength(0);
  });
});

describe('POST /api/w9/[token]', () => {
  it('stores the file privately, marks it received and emails the host', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { POST } = await import('../w9/[token]/route');
    const res = await POST(upload(PDF), tokenParams());
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(storage.uploads).toHaveLength(1);
    expect(storage.uploads[0].path).toMatch(new RegExp(`^${USER}/${REQ_ID}/\\d+\\.pdf$`));
    expect(storage.uploads[0].contentType).toBe('application/pdf');
    const stored = tables.vendor_w9_requests[0];
    expect(stored.status).toBe('received');
    expect(stored.file_path).toBe(storage.uploads[0].path);
    expect(stored.file_name).toBe('w9.pdf');
    expect(stored.received_at).toBeTruthy();
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe('sam@example.com');
    expect(emails[0].html).not.toContain('attachment');
    expect(limiterCalls.map(c => c.name)).toEqual(['w9-upload-ip', 'w9-upload-token']);
    expect(limiterCalls[0].key).toBe('9.9.9.9');
    expect(limiterCalls[1].key).toBe(hashW9Token(TOKEN));
  });

  it('gives the same generic answer for unknown, expired, cancelled and received links', async () => {
    const { POST } = await import('../w9/[token]/route');
    const cases: Array<Row[]> = [
      [],
      [openRequest({ expires_at: new Date(Date.now() - 1000).toISOString() })],
      [openRequest({ status: 'cancelled' })],
      [openRequest({ status: 'received', file_path: 'x', received_at: 'now' })],
    ];
    for (const rows of cases) {
      tables.vendor_w9_requests = rows;
      const res = await POST(upload(PDF), tokenParams());
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'This link is no longer valid.' });
    }
    const bad = await POST(upload(PDF), tokenParams('short'));
    expect(bad.status).toBe(404);
    expect(storage.uploads).toHaveLength(0);
  });

  it('rejects a file whose bytes are not PDF, JPEG, PNG or HEIC, whatever its name or type', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { POST } = await import('../w9/[token]/route');
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    const res = await POST(upload(exe, 'w9.pdf'), tokenParams());
    expect(res.status).toBe(400);
    expect(storage.uploads).toHaveLength(0);
    expect(tables.vendor_w9_requests[0].status).toBe('requested');
  });

  it('rejects files over 10 MB', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { POST } = await import('../w9/[token]/route');
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set(PDF);
    const res = await POST(upload(big), tokenParams());
    expect(res.status).toBe(413);
    expect(storage.uploads).toHaveLength(0);
  });

  it('rate limits by IP and by token', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { POST } = await import('../w9/[token]/route');
    limited['w9-upload-ip'] = true;
    expect((await POST(upload(PDF), tokenParams())).status).toBe(429);
    limited['w9-upload-ip'] = false;
    limited['w9-upload-token'] = true;
    expect((await POST(upload(PDF), tokenParams())).status).toBe(429);
    expect(storage.uploads).toHaveLength(0);
  });

  it('does not reuse a link after a successful upload', async () => {
    tables.vendor_w9_requests = [openRequest()];
    const { POST } = await import('../w9/[token]/route');
    expect((await POST(upload(PDF), tokenParams())).status).toBe(200);
    expect((await POST(upload(PDF), tokenParams())).status).toBe(404);
    expect(storage.uploads).toHaveLength(1);
  });

  it('does not mark the request received when the storage upload fails', async () => {
    tables.vendor_w9_requests = [openRequest()];
    uploadError = { message: 'boom' };
    const { POST } = await import('../w9/[token]/route');
    expect((await POST(upload(PDF), tokenParams())).status).toBe(500);
    expect(tables.vendor_w9_requests[0].status).toBe('requested');
  });
});
