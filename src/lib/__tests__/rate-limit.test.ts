import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRateLimiter } from '../rate-limit';

describe('createRateLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows requests under the limit', () => {
    const isRateLimited = createRateLimiter('test-under', 5, 60_000);
    const ip = '192.168.1.1';

    // First 5 requests should be allowed
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
  });

  it('blocks requests over the limit', () => {
    const isRateLimited = createRateLimiter('test-over', 3, 60_000);
    const ip = '192.168.1.2';

    // First 3 requests allowed
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);

    // 4th request should be blocked
    expect(isRateLimited(ip)).toBe(true);
    expect(isRateLimited(ip)).toBe(true);
  });

  it('resets after window expires', () => {
    const windowMs = 60_000;
    const isRateLimited = createRateLimiter('test-reset', 2, windowMs);
    const ip = '192.168.1.3';

    // Use up the limit
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(true); // blocked

    // Advance time past the window
    vi.advanceTimersByTime(windowMs + 1);

    // Should be allowed again
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(false);
    expect(isRateLimited(ip)).toBe(true); // blocked again
  });

  it('tracks different IPs independently', () => {
    const isRateLimited = createRateLimiter('test-ips', 2, 60_000);
    const ip1 = '10.0.0.1';
    const ip2 = '10.0.0.2';

    // IP1 uses its limit
    expect(isRateLimited(ip1)).toBe(false);
    expect(isRateLimited(ip1)).toBe(false);
    expect(isRateLimited(ip1)).toBe(true);

    // IP2 should still be allowed
    expect(isRateLimited(ip2)).toBe(false);
    expect(isRateLimited(ip2)).toBe(false);
    expect(isRateLimited(ip2)).toBe(true);
  });

  it('creates separate limiters for different names', () => {
    const limiterA = createRateLimiter('limiter-a', 1, 60_000);
    const limiterB = createRateLimiter('limiter-b', 1, 60_000);
    const ip = '192.168.1.5';

    // Each limiter should track independently
    expect(limiterA(ip)).toBe(false);
    expect(limiterA(ip)).toBe(true);

    // Limiter B should still allow
    expect(limiterB(ip)).toBe(false);
    expect(limiterB(ip)).toBe(true);
  });
});

describe('createAsyncRateLimiter (Supabase-backed)', () => {
  const saved = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const client = {
    rpc: vi.fn(),
    from: vi.fn(),
  };

  beforeEach(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
    client.rpc.mockReset();
    client.from.mockReset();
    vi.resetModules();
    vi.doMock('@supabase/supabase-js', () => ({ createClient: () => client }));
  });

  afterEach(() => {
    vi.doUnmock('@supabase/supabase-js');
    if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key;
  });

  it('uses the rpc count: allowed at or under the limit', async () => {
    client.rpc.mockResolvedValue({ data: 3, error: null });
    const { createAsyncRateLimiter } = await import('../rate-limit');
    const limited = createAsyncRateLimiter('async-under', 3, 60_000);
    expect(await limited('1.1.1.1')).toBe(false);
    expect(client.rpc).toHaveBeenCalledWith('rate_limit_hit', {
      p_key: 'async-under:1.1.1.1',
      p_window_ms: 60_000,
    });
  });

  it('uses the rpc count: limited over the limit', async () => {
    client.rpc.mockResolvedValue({ data: 4, error: null });
    const { createAsyncRateLimiter } = await import('../rate-limit');
    const limited = createAsyncRateLimiter('async-over', 3, 60_000);
    expect(await limited('1.1.1.2')).toBe(true);
  });

  it('falls back to in-memory when rpc and select both error', async () => {
    client.rpc.mockResolvedValue({ data: null, error: { message: 'no function' } });
    client.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: { message: 'db down' } }),
        }),
      }),
    });
    const { createAsyncRateLimiter } = await import('../rate-limit');
    const limited = createAsyncRateLimiter('async-fallback', 2, 60_000);
    expect(await limited('1.1.1.3')).toBe(false);
    expect(await limited('1.1.1.3')).toBe(false);
    expect(await limited('1.1.1.3')).toBe(true);
  });
});
