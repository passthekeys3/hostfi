/**
 * What the "Use your own AI" guide says. Kept in one place so the guide page, the Settings card,
 * the Ask AI page and the docs agree.
 *
 * Assistant menus change often and some steps come from each assistant's own help pages rather
 * than a tested connection, so the wording names what to look for, not exact button paths.
 */

/** The address hosts paste into their assistant. */
export const MCP_URL = 'https://hostfi.ai/api/mcp';

/** The in-app guide. */
export const OWN_AI_GUIDE_PATH = '/dashboard/connect-ai';

export interface AssistantGuide {
  id: string;
  name: string;
  steps: string[];
  /** Plan or availability caveat, shown under the steps. */
  note: string;
  /** The assistant's own help page, when there is an official one. */
  helpUrl?: string;
}

export const ASSISTANT_GUIDES: AssistantGuide[] = [
  {
    id: 'claude',
    name: 'Claude',
    steps: [
      'Open Claude on the web or the desktop app.',
      'Go to Settings, then Connectors (Customize, then Connectors in some versions).',
      'Choose Add, then Add custom connector.',
      'Name it HostFi and paste the connector address.',
      'Choose Connect, then sign in to HostFi and approve.',
    ],
    note: 'Custom connectors work on every Claude plan. The free plan allows one. On Team and Enterprise, an owner adds the connector first, then each person connects.',
    helpUrl: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    steps: [
      'Open ChatGPT on the web.',
      'In Settings, find Apps or Plugins (the name depends on your version).',
      'Choose to add a custom MCP server or connector. Some plans ask you to turn on Developer mode first.',
      'Name it HostFi and paste the connector address.',
      'Sign in to HostFi and approve.',
    ],
    note: 'Custom connectors are only on some paid ChatGPT plans, and OpenAI changes which ones. Check its help page if you do not see the option.',
    helpUrl: 'https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    steps: [
      'Open gemini.google.com in a web browser.',
      'In Settings, find Connected apps or Connectors.',
      'Choose to add a custom app and paste the connector address.',
      'Sign in to HostFi and approve.',
    ],
    note: 'Adding a custom connector is done on the web, and Google may not offer it on every account yet.',
  },
  {
    id: 'grok',
    name: 'Grok',
    steps: [
      'Open grok.com and go to Connectors.',
      'Choose New connector, then Custom.',
      'Paste the connector address.',
      'Sign in to HostFi and approve.',
    ],
    note: 'Custom connectors need a paid Grok plan. On Business and Enterprise, an admin adds the connector first.',
  },
  {
    id: 'other',
    name: 'Other',
    steps: [
      'Look for "custom connector", "MCP server" or "remote MCP" in your assistant or developer tool.',
      'Paste the connector address. HostFi registers the app for you, so there is no client ID to enter.',
      'Sign in to HostFi and approve.',
    ],
    note: 'Any assistant or tool that supports remote MCP connectors with sign-in can connect, including developer tools such as Claude Code, Cursor and VS Code.',
  },
];

/** Questions that use the connector's tools well. */
export const OWN_AI_EXAMPLE_PROMPTS = [
  'Using HostFi, what was my profit by property last year?',
  'Compare my cleaning costs this year with last year, month by month.',
  'Which vendors did I pay enough to need a 1099-NEC, and who is missing a W-9?',
  'Summarize my Schedule E numbers for my CPA.',
  'Make a chart of my monthly revenue and expenses for the last 12 months.',
];
