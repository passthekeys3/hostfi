import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ connection: null as Row | null, expenses: [] as Row[] }));

vi.mock('@/lib/crypto', () => ({ readCredentials: () => ({ access_token: 't', refresh_token: 'r' }), tokenColumns: () => ({}) }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      const q: Row = {};
      q.select = q.order = q.range = () => q;
      q.update = () => q;
      q.eq = (c: string, v: unknown) => { tests.push(r => r[c] === v); return q; };
      q.single = async () => ({ data: h.connection, error: null });
      q.then = (ok: (v: unknown) => unknown) =>
        Promise.resolve({ data: table === 'expenses' ? h.expenses.filter(r => tests.every(t => t(r))) : null, error: null }).then(ok);
      return q;
    },
  }),
}));

import { syncExpensesToSheets } from '../integrations/google-sync';
import { toSheetRow } from '../integrations/sheet-rows';

/** A spreadsheet that stores values the way Google does for typed-in (USER_ENTERED) text. */
let sheet: unknown[][] | null;
const typed = (v: unknown) => {
  const s = String(v ?? '');
  if (s.startsWith("'")) return s.slice(1);
  if (s.startsWith('=')) return 'FORMULA RAN';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s) / 86_400_000 + 25_569;
  if (/^\$?\d+(\.\d+)?$/.test(s)) return Number(s.replace('$', ''));
  return s;
};
const google = vi.fn(async (url: string, init?: RequestInit) => {
  if (!sheet) return new Response('{"error":{"message":"Unable to parse range: Expenses!A:H"}}', { status: 400 });
  if (!init?.method) return Response.json({ values: sheet });
  const { values } = JSON.parse(String(init.body)) as { values: string[][] };
  if (init.method === 'POST') sheet.push(...values.map(r => r.map(typed)));
  else sheet[0][7] = values[0][0];
  return Response.json({});
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const expense = (n: number, extra: Row = {}): Row => ({
  id: uuid(n), user_id: 'u1', date: '2026-12-10', category: 'utility', amount: 80, vendor: 'Spectrum', description: 'Spectrum', notes: null,
  properties: { name: 'Lake House' }, ...extra,
});
const OLD_HEADERS = ['Date', 'Property', 'Category', 'Amount', 'Vendor', 'Notes', 'Receipt'];
const oldRow = ['2026-12-10', 'Lake House', 'utility', '$80.00', 'Spectrum', '', ''].map(typed);

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
  vi.stubGlobal('fetch', google);
  google.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.connection = { metadata: { spreadsheet_id: 's1' } };
  h.expenses = [];
  sheet = [[...OLD_HEADERS, 'HostFi ID']];
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('syncExpensesToSheets', () => {
  it('adds each expense once, however often it runs', async () => {
    h.expenses = [expense(2, { date: '2026-12-11' }), expense(1)];
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 2 });
    expect(sheet!.slice(1).map(r => r[7])).toEqual([uuid(1), uuid(2)]);
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 0 });
    expect(sheet).toHaveLength(3);
  });

  it('does not add an expense again after it is edited in HostFi or in the sheet', async () => {
    h.expenses = [expense(1)];
    await syncExpensesToSheets('u1');
    h.expenses[0].amount = 95;
    sheet![1][1] = 'My lake place';
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 0 });
    expect(sheet![1][3]).toBe(80);
  });

  it('recognizes rows from before the id column, and titles the column', async () => {
    sheet = [[...OLD_HEADERS], oldRow];
    h.expenses = [expense(2, { vendor: 'Water Co', description: 'Water Co' }), expense(1)];
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 1 });
    expect(sheet[0][7]).toBe('HostFi ID');
    expect(sheet[2][4]).toBe('Water Co');
  });

  it('keeps two real expenses that look the same', async () => {
    sheet = [[...OLD_HEADERS], oldRow];
    h.expenses = [expense(1), expense(2)];
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 1 });
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 0 });
  });

  it('adds one new expense even when an older row looks the same, and only once', async () => {
    sheet = [[...OLD_HEADERS], oldRow];
    h.expenses = [expense(1), expense(2)];
    expect(await syncExpensesToSheets('u1', uuid(2))).toEqual({ ok: true, added: 1 });
    expect(await syncExpensesToSheets('u1', uuid(2))).toEqual({ ok: true, added: 0 });
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: true, added: 0 });
  });

  it("never adds another host's expense", async () => {
    h.expenses = [expense(1, { user_id: 'u2' })];
    expect(await syncExpensesToSheets('u1', uuid(1))).toEqual({ ok: true, added: 0 });
  });

  it('writes text from a bill as text, never as a formula', async () => {
    const evil = '=IMPORTXML("https://example.com")';
    h.expenses = [expense(1, { description: evil, notes: '+1' })];
    await syncExpensesToSheets('u1');
    expect(sheet![1][4]).toBe(evil);
    expect(toSheetRow({ id: 'x', date: '2026-12-10', property_name: '=A1', category: 'other', amount: 5, description: '', notes: '' }))
      .toEqual(['2026-12-10', "'=A1", "'other", '$5.00', '', '', '', 'x']);
  });

  it('says why it could not sync, and adds nothing', async () => {
    h.expenses = [expense(1)];
    sheet = null;
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: false, reason: 'no_tab' });
    google.mockResolvedValueOnce(new Response('no', { status: 500 }));
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: false, reason: 'failed' });
    expect(google.mock.calls.every(([, init]) => !init?.method)).toBe(true);
    h.connection = null;
    expect(await syncExpensesToSheets('u1')).toEqual({ ok: false, reason: 'not_connected' });
  });
});
