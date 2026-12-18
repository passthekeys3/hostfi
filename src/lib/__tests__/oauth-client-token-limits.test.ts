import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20270103_oauth_client_token_limits.sql'),
  'utf8'
);
const code = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

describe('OAuth app token limits migration', () => {
  it('keys everything on the client_id claim, so normal sessions are unaffected', () => {
    expect(code).toContain("auth.jwt() ->> ''client_id''");
    expect(code).toContain("auth.jwt() ->> 'client_id'");
    expect(code).toMatch(/is null/);
  });

  it('adds restrictive (not permissive) write policies to every table with row-level security', () => {
    expect(code).toMatch(/relrowsecurity/);
    for (const cmd of ['insert', 'update', 'delete']) {
      expect(code).toMatch(new RegExp(`as restrictive for ${cmd} to authenticated`));
    }
    expect(code).not.toMatch(/as permissive/i);
  });

  it('hides credential, secret and raw-email tables from app tokens', () => {
    for (const t of [
      'integration_connections',
      'plaid_items',
      'webhook_subscriptions',
      'vendor_w9_requests',
      'inbound_emails',
    ]) {
      expect(code).toContain(`'${t}'`);
    }
    expect(code).toMatch(/as restrictive for select to authenticated/);
  });

  it('blocks Storage for app tokens', () => {
    expect(code).toMatch(/on storage\.objects\s+as restrictive for all to authenticated/);
  });

  it('can be re-run', () => {
    expect(code).toMatch(/drop policy if exists/);
  });

  it('does not touch the service role', () => {
    expect(code).not.toMatch(/service_role/);
  });
});
