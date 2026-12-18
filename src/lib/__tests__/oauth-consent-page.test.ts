import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(join(__dirname, '../../../', rel), 'utf8');

describe('approval page for connected apps', () => {
  const page = read('src/app/oauth/consent/page.tsx');
  const form = read('src/app/oauth/consent/consent-form.tsx');

  it('requires sign-in and comes back to the same request afterwards', () => {
    expect(page).toContain('auth.getUser()');
    expect(page).toMatch(/redirect\(loginUrlFor\(`\/oauth\/consent\?authorization_id=/);
  });

  it('shows who is asking and what they would see before approving', () => {
    expect(page).toContain('getAuthorizationDetails');
    expect(form).toContain('appHost');
    expect(form).toContain('Add, change or delete your HostFi data');
    expect(form).toContain('Your sign-in details (email and password)');
    expect(form).toContain('credentials');
  });

  it('offers both approve and deny, and holds approval back for plans without the connector', () => {
    expect(form).toContain('approveAuthorization');
    expect(form).toContain('denyAuthorization');
    expect(form).toMatch(/disabled=\{busy !== null \|\| !allowed\}/);
    expect(page).toContain("canAccessFeature(plan, 'mcp-connector')");
  });
});

describe('warning for apps we do not recognise', () => {
  const page = read('src/app/oauth/consent/page.tsx');
  const form = read('src/app/oauth/consent/consent-form.tsx');

  it('judges the app by its redirect address and shows the result', () => {
    expect(page).toContain('assessApp(appName, data.redirect_uri)');
    expect(form).toContain("We don&apos;t recognise this app");
    expect(form).toContain('Be careful');
  });

  it('only warns: approval stays available', () => {
    expect(form).toMatch(/disabled=\{busy !== null \|\| !allowed\}/);
    expect(form).not.toMatch(/trust !== 'known'[^\n]*disabled/);
  });
});

describe('login return path', () => {
  const login = read('src/app/login/page.tsx');
  const callback = read('src/app/auth/callback/route.ts');

  it('only returns to paths on this site', () => {
    expect(login).toContain('safeNextPath(next)');
    expect(callback).toContain("safeNextPath(searchParams.get('next'))");
    expect(callback).not.toMatch(/startsWith\('\/'\)/);
  });
});

describe('response headers for the approval page', () => {
  it('are not indexed, not cached, and keep the request id out of Referer', () => {
    const config = read('next.config.js');
    const block = config.slice(config.indexOf("source: '/oauth/:path*'"));
    expect(block).toContain('noindex, nofollow');
    expect(block).toContain('no-referrer');
    expect(block).toContain('no-store');
  });
});
