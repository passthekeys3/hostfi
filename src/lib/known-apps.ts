/**
 * Decides how the approval page describes an app that wants to read a host's HostFi data.
 *
 * Anyone can register an app with Supabase and give it any name, so the name proves nothing.
 * What matters is where approval sends the browser: the redirect address. Known AI assistants
 * are matched on that address (exact host, never a suffix), and anything else gets a warning.
 * The warning only informs; it never blocks an approval.
 */

export type AppTrust = 'known' | 'local' | 'unknown' | 'lookalike';

export interface AppAssessment {
  trust: AppTrust;
  /** Host (or scheme, for apps on the person's own computer) the approval is sent to. */
  host: string;
  /** For 'known': the assistant's name. For 'lookalike': the brand the app's name imitates. */
  brand?: string;
}

interface KnownApp {
  brand: string;
  /** Words that, in an app's name, make it claim to be this brand. */
  nameHints: string[];
  /** Exact hosts these assistants send people back to. */
  hosts: string[];
}

// Hosts are the assistants' own sites. Confirm against the redirect address on a real
// connection before relying on a new entry.
export const KNOWN_APPS: KnownApp[] = [
  { brand: 'Claude', nameHints: ['claude', 'anthropic'], hosts: ['claude.ai', 'claude.com'] },
  { brand: 'ChatGPT', nameHints: ['chatgpt', 'openai'], hosts: ['chatgpt.com', 'chat.openai.com'] },
  { brand: 'Gemini', nameHints: ['gemini'], hosts: ['gemini.google.com', 'aistudio.google.com'] },
  { brand: 'Grok', nameHints: ['grok'], hosts: ['grok.com', 'x.ai'] },
  { brand: 'Perplexity', nameHints: ['perplexity'], hosts: ['perplexity.ai', 'www.perplexity.ai'] },
  { brand: 'Microsoft Copilot', nameHints: ['copilot'], hosts: ['copilot.microsoft.com'] },
];

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function assessApp(appName: string, redirectUri: string): AppAssessment {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return { trust: 'unknown', host: redirectUri.slice(0, 100) };
  }

  const host = url.hostname.toLowerCase();

  // Developer tools such as Claude Code, Cursor and VS Code return to the person's own computer,
  // either a loopback address or an app-specific scheme like cursor://.
  const isWeb = url.protocol === 'https:' || url.protocol === 'http:';
  if (!isWeb) return { trust: 'local', host: url.protocol.replace(':', '') };
  if (url.protocol === 'http:' && LOOPBACK.has(host)) return { trust: 'local', host };

  // Plain http to a real site is never a known assistant.
  if (url.protocol === 'https:') {
    const known = KNOWN_APPS.find(app => app.hosts.includes(host));
    if (known) return { trust: 'known', host, brand: known.brand };
  }

  const name = appName.toLowerCase();
  const imitated = KNOWN_APPS.find(app => app.nameHints.some(hint => name.includes(hint)));
  if (imitated) return { trust: 'lookalike', host: url.host, brand: imitated.brand };

  return { trust: 'unknown', host: url.host };
}
