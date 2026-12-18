#!/usr/bin/env node
/**
 * Checks what an access token issued to a connected app (Supabase OAuth server) can actually do.
 *
 * Supabase says OAuth tokens have the same access as a normal session plus a client_id claim.
 * Row Level Security (migration 20270103) limits tables, but the account API (change email,
 * change password) is outside RLS. This script gets a real app token and tries those calls.
 *
 * RUN IT ONLY WITH A THROWAWAY ACCOUNT. It tries to change that account's password and email.
 * It refuses to do so unless the account you sign in with matches THROWAWAY_EMAIL.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_ANON_KEY=<publishable key> \
 *   THROWAWAY_EMAIL=you+oauth-test@example.com \
 *   node scripts/test-oauth-app-token.mjs
 *
 * Optional: HOSTFI_MCP_URL (default https://hostfi.ai/api/mcp), CLIENT_ID (reuse a registered
 * client instead of registering a new one), PORT (local callback port, default 53682).
 *
 * Steps: it prints a link; open it, sign in as the throwaway account and approve. The script
 * receives the code on a local port, exchanges it for a token, then runs the probes. The token
 * itself is never printed.
 *
 * Afterwards: remove the app in HostFi under Settings > Connected apps, and delete the throwaway
 * account. A client registered by this script stays in the project until you delete it.
 */
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const env = (name, fallback) => process.env[name] ?? fallback;
const SUPABASE_URL = (env('SUPABASE_URL') || '').replace(/\/+$/, '');
const ANON_KEY = env('SUPABASE_ANON_KEY');
const THROWAWAY_EMAIL = (env('THROWAWAY_EMAIL') || '').trim().toLowerCase();
const MCP_URL = env('HOSTFI_MCP_URL', 'https://hostfi.ai/api/mcp');
const PORT = Number(env('PORT', '53682'));
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;

function die(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (!SUPABASE_URL || !ANON_KEY || !THROWAWAY_EMAIL) {
  die('Set SUPABASE_URL, SUPABASE_ANON_KEY and THROWAWAY_EMAIL (a throwaway account you can lose). See the top of this file.');
}

const b64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function json(response) {
  const text = await response.text();
  try { return text ? JSON.parse(text) : {}; } catch { return { raw: text.slice(0, 300) }; }
}

/** Short, token-free description of an error body. */
function brief(body) {
  if (!body || typeof body !== 'object') return '';
  const parts = [body.error_code, body.code, body.error, body.msg, body.message, body.error_description, body.raw]
    .filter(value => typeof value === 'string' && value);
  return parts.slice(0, 2).join(': ').slice(0, 160);
}

function claimsOf(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { return {}; }
}

const results = [];
function record(name, verdict, detail) {
  results.push({ name, verdict, detail });
  console.log(`  [${verdict}] ${name}${detail ? ` - ${detail}` : ''}`);
}

// 1. Discover the OAuth endpoints rather than guessing them.
console.log('\n1. Reading the OAuth server settings');
const discoveryUrl = `${SUPABASE_URL}/.well-known/oauth-authorization-server/auth/v1`;
const discoveryResponse = await fetch(discoveryUrl);
if (!discoveryResponse.ok) die(`Could not read ${discoveryUrl} (HTTP ${discoveryResponse.status}). Is the OAuth server turned on?`);
const discovery = await json(discoveryResponse);
const { authorization_endpoint: authorizationEndpoint, token_endpoint: tokenEndpoint, registration_endpoint: registrationEndpoint } = discovery;
if (!authorizationEndpoint || !tokenEndpoint) die('The discovery document has no authorization or token endpoint.');
console.log(`  authorization: ${authorizationEndpoint}`);
console.log(`  dynamic registration: ${registrationEndpoint ? 'available' : 'not available'}`);

// 2. A client to use.
let clientId = env('CLIENT_ID');
if (!clientId) {
  if (!registrationEndpoint) die('Dynamic registration is off and CLIENT_ID is not set. Turn registration on, or register a client and pass CLIENT_ID.');
  console.log('\n2. Registering a test client');
  const registration = await fetch(registrationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'HostFi token test',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  const registered = await json(registration);
  if (!registration.ok || !registered.client_id) die(`Registration failed (HTTP ${registration.status}): ${brief(registered)}`);
  clientId = registered.client_id;
  console.log(`  registered client ${clientId}`);
} else {
  console.log(`\n2. Using client ${clientId}`);
}

// 3. Get a real app token with the authorization code flow (PKCE).
const verifier = b64url(randomBytes(32));
const challenge = b64url(createHash('sha256').update(verifier).digest());
const state = b64url(randomBytes(16));
const authorizeUrl = new URL(authorizationEndpoint);
authorizeUrl.search = new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: REDIRECT_URI,
  scope: 'email',
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
}).toString();

console.log('\n3. Approve the connection');
console.log('  Open this link, sign in as the THROWAWAY account and approve:\n');
console.log(`  ${authorizeUrl.toString()}\n`);
console.log(`  Waiting for the redirect on ${REDIRECT_URI} (5 minutes)...`);

const code = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => { server.close(); reject(new Error('Timed out waiting for approval.')); }, 5 * 60 * 1000);
  const server = createServer((request, response) => {
    const url = new URL(request.url, REDIRECT_URI);
    if (url.pathname !== '/callback') { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'content-type': 'text/plain' });
    if (url.searchParams.get('state') !== state) {
      response.end('State mismatch. You can close this tab.');
      return;
    }
    const error = url.searchParams.get('error');
    const received = url.searchParams.get('code');
    response.end(received ? 'Approved. You can close this tab and go back to the terminal.' : `Not approved (${error || 'no code'}). You can close this tab.`);
    clearTimeout(timer);
    server.close();
    if (received) resolve(received); else reject(new Error(`The request was not approved (${error || 'no code returned'}).`));
  });
  server.on('error', reject);
  server.listen(PORT, '127.0.0.1');
}).catch(error => die(error.message));

const tokenResponse = await fetch(tokenEndpoint, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
  }).toString(),
});
const tokens = await json(tokenResponse);
if (!tokenResponse.ok || !tokens.access_token) die(`Token exchange failed (HTTP ${tokenResponse.status}): ${brief(tokens)}`);
const accessToken = tokens.access_token;
const claims = claimsOf(accessToken);
console.log(`  got an access token (role ${claims.role}, client_id ${claims.client_id ? 'present' : 'MISSING'}, scope ${tokens.scope ?? 'n/a'})`);
if (!claims.client_id) die('The token has no client_id claim, so it is not an app token. Stopping.');

const auth = { authorization: `Bearer ${accessToken}`, apikey: ANON_KEY };
const authUser = () => fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: auth });
const putUser = body => fetch(`${SUPABASE_URL}/auth/v1/user`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });

// 4. Safety: only continue on the throwaway account.
console.log('\n4. Checking this is the throwaway account');
const me = await json(await authUser());
const signedInAs = String(me.email || '').toLowerCase();
if (signedInAs !== THROWAWAY_EMAIL) {
  die(`You approved as ${signedInAs ? 'a different account' : 'an unknown account'}, not ${THROWAWAY_EMAIL}. Nothing was changed. Sign in as the throwaway account and run again.`);
}
console.log('  matches. Running the probes.\n');

console.log('5. Probes');

// 5a. Can the app token change the password? The key question.
const newPassword = `Tt!${b64url(randomBytes(18))}`;
{
  const response = await putUser({ password: newPassword });
  const body = await json(response);
  if (response.ok) record('Change the account password', 'EXPOSED', 'the app token changed the password (HTTP 200). Turn on "Require current password when changing password" and test again.');
  else record('Change the account password', 'BLOCKED', `HTTP ${response.status} ${brief(body)}`);
}

// 5b. Can it start an email change?
{
  const probeEmail = `token-test-${b64url(randomBytes(6)).toLowerCase()}@example.com`;
  const response = await putUser({ email: probeEmail });
  const body = await json(response);
  if (response.ok) {
    const pending = body.new_email ? ` (pending change to ${body.new_email})` : '';
    record('Start an email change', 'ACCEPTED', `HTTP 200${pending}. Safe only if "Secure email change" is on, so the OLD inbox must confirm too.`);
  } else record('Start an email change', 'BLOCKED', `HTTP ${response.status} ${brief(body)}`);
}

// 5c. Database rules from migration 20270103: reads of credentials, and writes.
{
  const response = await fetch(`${SUPABASE_URL}/rest/v1/integration_connections?select=id&limit=1`, { headers: auth });
  const body = await json(response);
  const rows = Array.isArray(body) ? body.length : null;
  if (response.ok && rows === 0) record('Read booking-system credentials table', 'BLOCKED', 'empty result (this also happens if the throwaway account has none; the real check is the write below)');
  else if (response.ok) record('Read booking-system credentials table', 'EXPOSED', `${rows} row(s) returned`);
  else record('Read booking-system credentials table', 'BLOCKED', `HTTP ${response.status} ${brief(body)}`);
}
{
  const response = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(claims.sub)}`, {
    method: 'PATCH',
    headers: { ...auth, 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ full_name: 'token-test' }),
  });
  const body = await json(response);
  const changed = response.ok && Array.isArray(body) && body.length > 0;
  if (changed) record('Write to the profile table', 'EXPOSED', 'the app token updated a row');
  else record('Write to the profile table', 'BLOCKED', response.ok ? 'no rows changed' : `HTTP ${response.status} ${brief(body)}`);
}

// 5d. The connector itself, to confirm the happy path and the Pro gate.
{
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  const body = await json(response);
  const tools = body?.result?.tools;
  if (response.ok && Array.isArray(tools)) record('HostFi connector: list tools', 'OK', `${tools.length} tools: ${tools.map(tool => tool.name).join(', ')}`);
  else if (response.status === 403) record('HostFi connector: list tools', 'NOTE', 'HTTP 403: the throwaway account is not on the Pro plan, so the connector refused it (expected on Free).');
  else record('HostFi connector: list tools', 'FAIL', `HTTP ${response.status} ${brief(body)}`);
}

console.log('\nSummary');
const exposed = results.filter(result => result.verdict === 'EXPOSED');
const accepted = results.filter(result => result.verdict === 'ACCEPTED');
if (exposed.length) console.log(`  ${exposed.length} thing(s) an app could do that it should not: ${exposed.map(result => result.name).join('; ')}.`);
else console.log('  No password change, credential read or database write got through.');
if (accepted.length) console.log('  An email change was accepted. Check the "Secure email change" setting before relying on it.');
console.log('\nNow remove the app under HostFi Settings > Connected apps and delete the throwaway account.\n');
process.exit(exposed.length ? 2 : 0);
