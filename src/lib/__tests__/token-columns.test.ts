import { describe, it, expect, vi, afterEach } from 'vitest';
import { readCredentials, tokenColumns } from '../crypto';

afterEach(() => { vi.unstubAllEnvs(); });

describe('tokenColumns', () => {
  const tokens = { access_token: 'secret-access', refresh_token: 'secret-refresh' };

  it('keeps tokens only in the encrypted column', () => {
    vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY', 'ab'.repeat(32));
    const columns = tokenColumns(tokens);
    expect(JSON.stringify(columns)).not.toContain('secret-');
    expect(readCredentials(columns.credentials)).toEqual(tokens);
    expect(columns.refresh_token).toBeNull();
  });

  it('stores them as they are when no key is configured', () => {
    vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY', '');
    expect(tokenColumns(tokens)).toEqual({ credentials: tokens, ...tokens });
  });
});
