import { describe, it, expect, vi } from 'vitest';

let rows: Record<string, unknown>[] = [];
let error: { message: string } | null = null;
vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: () => {
      const q: Record<string, unknown> = { select: () => q, eq: () => q, filter: async () => ({ data: error ? null : rows, error }) };
      return q;
    },
  }),
}));
vi.mock('@/lib/crypto', () => ({ readCredentials: (c: unknown) => c }));

import { findSlackConnection } from '../integrations/slack-connection';

const row = (user_id: string, slack_user_id?: string) => ({ user_id, credentials: { access_token: `t-${user_id}` }, metadata: { slack_user_id } });

describe('findSlackConnection', () => {
  it('uses the only connection in a workspace, whoever asks', async () => {
    rows = [row('host-a')];
    expect(await findSlackConnection('T1', { slackUserId: 'U9' })).toEqual({ token: 't-host-a', userId: 'host-a' });
    rows = [];
    expect(await findSlackConnection('T1')).toBeNull();
  });

  it('with two hosts, uses the one who asked and never guesses', async () => {
    rows = [row('host-a', 'U1'), row('host-b', 'U2')];
    expect(await findSlackConnection('T1', { slackUserId: 'U2' })).toMatchObject({ userId: 'host-b' });
    expect(await findSlackConnection('T1', { slackUserId: 'U9' })).toBe('ambiguous');
    rows = [row('host-a'), row('host-b')];
    expect(await findSlackConnection('T1')).toBe('ambiguous');
  });

  it('a receipt button always goes to the host it was made for', async () => {
    rows = [row('host-a', 'U1'), row('host-b', 'U2')];
    expect(await findSlackConnection('T1', { slackUserId: 'U2', hostId: 'host-a' })).toMatchObject({ userId: 'host-a' });
    expect(await findSlackConnection('T1', { slackUserId: 'U2', hostId: 'gone' })).toBeNull();
  });

  it('reports a failed read instead of "not connected"', async () => {
    error = { message: 'timeout' };
    await expect(findSlackConnection('T1')).rejects.toThrow('timeout');
  });
});
