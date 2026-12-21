import https from 'node:https';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** IPv4 ranges that are private, local to the server, or otherwise not on the public internet. */
const BLOCKED_V4 = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED_V4.addSubnet(network, bits, 'ipv4');

/** Public IPv6 is 2000::/3; 2002::/16 and 2001::/32 inside it can wrap a private IPv4 address. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');
const BLOCKED_V6 = new BlockList();
BLOCKED_V6.addSubnet('2002::', 16, 'ipv6');
BLOCKED_V6.addSubnet('2001::', 32, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !BLOCKED_V4.check(address, 'ipv4');
  return version === 6 && PUBLIC_V6.check(address, 'ipv6') && !BLOCKED_V6.check(address, 'ipv6');
}

/** Why a webhook address can't be used, or null when it can. */
export function webhookUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Enter a full web address, such as https://hooks.zapier.com/...';
  }
  if (url.protocol !== 'https:') return 'The address must start with https://';
  if (url.username || url.password) return 'The address must not contain a username or password';
  if (url.port) return 'The address must not contain a port number';
  if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) return 'Use a domain name, not an IP address';
  return null;
}

/** DNS lookup that refuses private addresses. Checked as we connect, so the answer can't change in between. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = (found ?? []) as LookupAddress[];
    const refused = error ?? (addresses.length === 0 || addresses.some(a => !isPublicAddress(a.address))
      ? new Error(`${hostname} is not a public address`)
      : null);
    if (refused) return callback(refused, '', 0);
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** POST to a host's webhook address and return the status. Redirects are not followed. */
export function postWebhook(target: string, headers: Record<string, string>, body: string): Promise<number> {
  const problem = webhookUrlProblem(target);
  if (problem) return Promise.reject(new Error(problem));
  return new Promise((resolve, reject) => {
    const request = https.request(target, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      lookup: publicLookup,
      signal: AbortSignal.timeout(10_000),
    }, response => {
      resolve(response.statusCode ?? 0);
      response.destroy(); // only the status matters
    });
    request.on('error', reject);
    request.end(body);
  });
}
