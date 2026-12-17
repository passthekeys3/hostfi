/**
 * Email templates for HostFi onboarding and transactional emails.
 * Sent via Postmark. All templates return { subject, htmlBody, textBody }.
 */

import { escapeHtml } from './escape-html';

interface EmailTemplate {
  subject: string;
  htmlBody: string;
  textBody: string;
}

/** Format dollar amount with 2 decimal places and commas */
function fmtUSD(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const HEADER = `
<div style="max-width:560px;margin:0 auto;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <div style="padding:32px 0 24px;">
    <a href="https://hostfi.ai" style="text-decoration:none;">
      <table cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="vertical-align:middle;padding-right:8px;">
          <img src="https://hostfi.ai/logo-email.png" alt="HostFi" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;" />
        </td>
        <td style="vertical-align:middle;">
          <span style="font-size:18px;font-weight:700;color:#111827;">HostFi</span>
        </td>
      </tr></table>
    </a>
  </div>
`;

const footer = (unsubscribeUrl?: string) => `
  <div style="border-top:1px solid #f3f4f6;padding:24px 0 16px;margin-top:32px;">
    <p style="font-size:12px;color:#9ca3af;margin:0;">HostFi Inc. &middot; <a href="https://hostfi.ai" style="color:#14b8a6;text-decoration:none;">hostfi.ai</a></p>
    <p style="font-size:12px;color:#9ca3af;margin:4px 0 0;">
      <a href="https://hostfi.ai/privacy" style="color:#9ca3af;text-decoration:none;">Privacy</a> &middot;
      <a href="https://hostfi.ai/terms" style="color:#9ca3af;text-decoration:none;">Terms</a> &middot;
      <a href="https://hostfi.ai/dashboard/settings" style="color:#9ca3af;text-decoration:none;">Manage Preferences</a> &middot;
      <a href="${unsubscribeUrl ?? 'https://hostfi.ai/unsubscribe'}" style="color:#9ca3af;text-decoration:none;">Unsubscribe</a>
    </p>
  </div>
</div>
`;

const BUTTON = (text: string, url: string) => `
<a href="${url}" style="display:inline-block;padding:12px 28px;background:#111827;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:10px;margin:8px 0;">${text}</a>
`;

export function welcomeEmail(name: string, opts?: { unsubscribeUrl?: string }): EmailTemplate {
  const firstName = name?.split(' ')[0] || 'there';
  return {
    subject: 'Welcome to HostFi',
    htmlBody: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Welcome to HostFi, ${firstName}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        You're all set. Here's how to get the most out of HostFi in the next 5 minutes:
      </p>
      <ol style="font-size:15px;line-height:1.8;color:#374151;padding-left:20px;margin:0 0 24px;">
        <li><strong>Add your first property</strong> with the address and type (owner or arbitrage)</li>
        <li><strong>Log an expense</strong> or scan a receipt with your phone camera</li>
        <li><strong>Check your dashboard</strong> to see expenses organized by property and category</li>
      </ol>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 24px;">
        Every expense you add is automatically mapped to the correct Schedule E line item. When tax time comes, just export your summary and hand it to your CPA.
      </p>
      ${BUTTON('Open Your Dashboard', 'https://hostfi.ai/dashboard')}
      <p style="font-size:13px;color:#6b7280;margin:24px 0 0;">
        Questions? Just reply to this email. I read every one.
      </p>
      <p style="font-size:13px;color:#6b7280;margin:8px 0 0;">
        Kevin, Founder of HostFi
      </p>
    ${footer(opts?.unsubscribeUrl)}`,
    textBody: `Welcome to HostFi, ${firstName}!

You're all set. Here's how to get the most out of HostFi in the next 5 minutes:

1. Add your first property with the address and type (owner or arbitrage)
2. Log an expense or scan a receipt with your phone camera
3. Check your dashboard to see expenses organized by property and category

Every expense you add is automatically mapped to the correct Schedule E line item. When tax time comes, just export your summary and hand it to your CPA.

Open your dashboard: https://hostfi.ai/dashboard

Questions? Just reply to this email. I read every one.

Kevin, Founder of HostFi`,
  };
}

export function tipsEmail(name: string, opts?: { unsubscribeUrl?: string }): EmailTemplate {
  const firstName = name?.split(' ')[0] || 'there';
  return {
    subject: '3 things most operators miss (expense tracking tips)',
    htmlBody: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Hey ${firstName}, quick tips</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        After talking to dozens of STR operators, these are the three expense tracking mistakes that cost people the most money:
      </p>
      
      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 16px;">
        <p style="font-size:15px;font-weight:600;color:#111827;margin:0 0 8px;">1. Forgetting platform fees</p>
        <p style="font-size:14px;color:#4b5563;margin:0;line-height:1.5;">
          Airbnb charges hosts ~3% per booking. On $50K in bookings, that's $1,500 in deductible expenses most people forget to claim. Log these as "Other" expenses in HostFi and they'll map to Schedule E Line 19.
        </p>
      </div>
      
      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 16px;">
        <p style="font-size:15px;font-weight:600;color:#111827;margin:0 0 8px;">2. Mixing repairs and improvements</p>
        <p style="font-size:14px;color:#4b5563;margin:0;line-height:1.5;">
          A repair (fixing a faucet) is fully deductible this year. An improvement (new kitchen) gets depreciated over 27.5 years. Categorize carefully. When in doubt, HostFi's AI will flag items that look like they might be improvements.
        </p>
      </div>
      
      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 16px;">
        <p style="font-size:15px;font-weight:600;color:#111827;margin:0 0 8px;">3. Not scanning receipts immediately</p>
        <p style="font-size:14px;color:#4b5563;margin:0;line-height:1.5;">
          Paper fades, gets lost, goes through the wash. Snap a photo the moment you get a receipt. HostFi's receipt scanner reads the vendor, amount, and date automatically.
        </p>
      </div>
      
      ${BUTTON('Scan a Receipt Now', 'https://hostfi.ai/dashboard/expenses/new')}
      
      <p style="font-size:13px;color:#6b7280;margin:24px 0 0;">
        More tips in our <a href="https://hostfi.ai/blog/str-expense-tracking" style="color:#14b8a6;text-decoration:none;">expense tracking guide</a>.
      </p>
    ${footer(opts?.unsubscribeUrl)}`,
    textBody: `Hey ${firstName}, quick tips

After talking to dozens of STR operators, these are the three expense tracking mistakes that cost people the most money:

1. Forgetting platform fees
Airbnb charges hosts ~3% per booking. On $50K in bookings, that's $1,500 in deductible expenses most people forget to claim.

2. Mixing repairs and improvements
A repair (fixing a faucet) is fully deductible this year. An improvement (new kitchen) gets depreciated over 27.5 years.

3. Not scanning receipts immediately
Paper fades, gets lost, goes through the wash. Snap a photo the moment you get a receipt.

Scan a receipt: https://hostfi.ai/dashboard/expenses/new

More tips: https://hostfi.ai/blog/str-expense-tracking`,
  };
}

export function checkInEmail(name: string, propertyCount: number, expenseCount: number, opts?: { unsubscribeUrl?: string }): EmailTemplate {
  const firstName = name?.split(' ')[0] || 'there';
  return {
    subject: 'How\'s it going with HostFi?',
    htmlBody: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Hey ${firstName}</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
        You've been on HostFi for a few days now. Quick snapshot of where you're at:
      </p>
      
      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 24px;">
        <tr>
          <td style="width:48%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:28px;font-weight:700;color:#111827;margin:0;">${propertyCount}</p>
            <p style="font-size:12px;color:#6b7280;margin:4px 0 0;">Properties</p>
          </td>
          <td style="width:4%;"></td>
          <td style="width:48%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:28px;font-weight:700;color:#111827;margin:0;">${expenseCount}</p>
            <p style="font-size:12px;color:#6b7280;margin:4px 0 0;">Expenses</p>
          </td>
        </tr>
      </table>
      
      ${propertyCount === 0 ? `
        <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
          Looks like you haven't added any properties yet. It takes about 30 seconds. Just need the address and whether you own it or rent it (arbitrage).
        </p>
        ${BUTTON('Add Your First Property', 'https://hostfi.ai/dashboard/properties/new')}
      ` : expenseCount === 0 ? `
        <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
          You've got ${propertyCount} ${propertyCount === 1 ? 'property' : 'properties'} set up but no expenses logged yet. Try scanning a receipt or adding a recent bill to see the dashboard come alive.
        </p>
        ${BUTTON('Add an Expense', 'https://hostfi.ai/dashboard/expenses/new')}
      ` : `
        <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">
          Nice work. You're tracking expenses across ${propertyCount} ${propertyCount === 1 ? 'property' : 'properties'}. Check your analytics to see spend trends and your tax prep page for a Schedule E preview.
        </p>
        ${BUTTON('View Analytics', 'https://hostfi.ai/dashboard/analytics')}
      `}
      
      <p style="font-size:13px;color:#6b7280;margin:24px 0 0;">
        Have feedback or running into issues? Reply to this email, I'll get back to you personally.
      </p>
      <p style="font-size:13px;color:#6b7280;margin:8px 0 0;">Kevin</p>
    ${footer(opts?.unsubscribeUrl)}`,
    textBody: `Hey ${firstName},

You've been on HostFi for a few days. Quick snapshot:
- ${propertyCount} properties
- ${expenseCount} expenses tracked

${propertyCount === 0
  ? 'Add your first property (takes 30 seconds): https://hostfi.ai/dashboard/properties/new'
  : expenseCount === 0
    ? 'Try adding an expense or scanning a receipt: https://hostfi.ai/dashboard/expenses/new'
    : 'Check your analytics: https://hostfi.ai/dashboard/analytics'
}

Have feedback? Reply to this email.

Kevin`,
  };
}

export function weeklyDigestEmail(
  name: string,
  data: {
    totalSpend: number;
    expenseCount: number;
    topCategory: string;
    topCategoryAmount: number;
    anomalies: string[];
  },
  opts?: { unsubscribeUrl?: string }
): EmailTemplate {
  const firstName = name?.split(' ')[0] || 'there';
  return {
    subject: `Your weekly expense summary: $${fmtUSD(data.totalSpend)}`,
    htmlBody: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 16px;">Weekly Summary</h1>
      <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 20px;">
        Here's what happened with your properties this week, ${firstName}:
      </p>
      
      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <tr>
            <td style="font-size:14px;color:#6b7280;padding-bottom:12px;">Total Spend</td>
            <td style="font-size:14px;font-weight:600;color:#111827;text-align:right;padding-bottom:12px;">$${fmtUSD(data.totalSpend)}</td>
          </tr>
          <tr>
            <td style="font-size:14px;color:#6b7280;padding-bottom:12px;">Expenses Logged</td>
            <td style="font-size:14px;font-weight:600;color:#111827;text-align:right;padding-bottom:12px;">${data.expenseCount}</td>
          </tr>
          <tr>
            <td style="font-size:14px;color:#6b7280;">Top Category</td>
            <td style="font-size:14px;font-weight:600;color:#111827;text-align:right;">${data.topCategory} ($${fmtUSD(data.topCategoryAmount)})</td>
          </tr>
        </table>
      </div>
      
      ${data.anomalies.length > 0 ? `
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:16px;margin:0 0 20px;">
          <p style="font-size:14px;font-weight:600;color:#991b1b;margin:0 0 8px;">Anomalies Detected</p>
          ${data.anomalies.map(a => `<p style="font-size:13px;color:#7f1d1d;margin:4px 0;">&bull; ${a}</p>`).join('')}
        </div>
      ` : ''}
      
      ${BUTTON('View Full Dashboard', 'https://hostfi.ai/dashboard')}
    ${footer(opts?.unsubscribeUrl)}`,
    textBody: `Weekly Summary for ${firstName}

Total Spend: $${fmtUSD(data.totalSpend)}
Expenses Logged: ${data.expenseCount}
Top Category: ${data.topCategory} ($${fmtUSD(data.topCategoryAmount)})
${data.anomalies.length > 0 ? `\nAnomalies:\n${data.anomalies.map(a => `- ${a}`).join('\n')}` : ''}

View dashboard: https://hostfi.ai/dashboard`,
  };
}

export interface MonthlyPnLEmailData {
  label: string; // e.g. "January 2026"
  totals: { bookings: number; gross: number; fees: number; net: number; expenses: number; profit: number };
  properties: { property: { name: string }; bookings: number; gross: number; net: number; expenses: number; profit: number }[];
  categories: { label: string; amount: number }[];
}

/** Dollar amount with the sign in front of the symbol: -$5.00 */
function fmtMoney(n: number): string {
  return `${n < 0 ? '-' : ''}$${fmtUSD(Math.abs(n))}`;
}

/**
 * Monthly profit and loss email. All user-controlled text (property names, category labels)
 * is escaped. `opts.csvAttached` says whether the CSV rides along; otherwise it links to the app.
 */
export function monthlyPnLEmail(
  name: string,
  data: MonthlyPnLEmailData,
  opts?: { unsubscribeUrl?: string; csvAttached?: boolean }
): EmailTemplate {
  const firstName = name?.split(' ')[0] || 'there';
  const label = escapeHtml(data.label);
  const profitColor = data.totals.profit >= 0 ? '#059669' : '#dc2626';
  const th = (text: string, align: 'left' | 'right') =>
    `<th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:${align};text-transform:uppercase;letter-spacing:0.5px;">${text}</th>`;
  const td = (text: string, extra = '') =>
    `<td style="padding:8px 0;font-size:13px;color:#111827;text-align:right;border-bottom:1px solid #f3f4f6;${extra}">${text}</td>`;

  const propertyRows = data.properties.map(p => `
    <tr>
      <td style="padding:8px 0;font-size:13px;color:#374151;border-bottom:1px solid #f3f4f6;">${escapeHtml(p.property.name)}</td>
      ${td(fmtMoney(p.net))}
      ${td(fmtMoney(p.expenses))}
      ${td(fmtMoney(p.profit), `font-weight:600;color:${p.profit >= 0 ? '#059669' : '#dc2626'};`)}
    </tr>`).join('');

  const categoryRows = data.categories.slice(0, 6).map(c => `
    <tr>
      <td style="padding:8px 0;font-size:13px;color:#374151;border-bottom:1px solid #f3f4f6;">${escapeHtml(c.label)}</td>
      ${td(fmtMoney(c.amount), 'font-weight:600;')}
    </tr>`).join('');

  const attachmentLine = opts?.csvAttached
    ? 'The full breakdown is attached as a CSV.'
    : 'See the full breakdown in HostFi.';
  const card = (title: string, value: string, color = '#111827') => `
          <td style="width:33%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;letter-spacing:0.5px;">${title}</p>
            <p style="font-size:22px;font-weight:700;margin:0;color:${color};">${value}</p>
          </td>`;

  return {
    subject: `${data.label} P&L: ${fmtMoney(data.totals.profit)} profit`,
    htmlBody: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 8px;">${label} profit and loss</h1>
      <p style="font-size:14px;color:#6b7280;margin:0 0 24px;">Hi ${escapeHtml(firstName)}, here is your month. ${attachmentLine}</p>

      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 24px;">
        <tr>
          ${card('Net revenue', fmtMoney(data.totals.net))}
          <td style="width:4px;"></td>
          ${card('Expenses', fmtMoney(data.totals.expenses))}
          <td style="width:4px;"></td>
          ${card('Profit', fmtMoney(data.totals.profit), profitColor)}
        </tr>
      </table>
      <p style="font-size:12px;color:#6b7280;margin:0 0 24px;">Gross revenue ${fmtMoney(data.totals.gross)} less ${fmtMoney(data.totals.fees)} in platform fees, across ${data.totals.bookings} ${data.totals.bookings === 1 ? 'booking' : 'bookings'}.</p>

      ${data.properties.length > 0 ? `
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#111827;margin:0 0 12px;">By property</p>
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>${th('Property', 'left')}${th('Net revenue', 'right')}${th('Expenses', 'right')}${th('Profit', 'right')}</tr></thead>
          <tbody>${propertyRows}</tbody>
        </table>
      </div>` : ''}

      ${data.categories.length > 0 ? `
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#111827;margin:0 0 12px;">Top expense categories</p>
        <table style="width:100%;border-collapse:collapse;">
          <thead><tr>${th('Category', 'left')}${th('Amount', 'right')}</tr></thead>
          <tbody>${categoryRows}</tbody>
        </table>
      </div>` : ''}

      ${BUTTON('View full report', 'https://hostfi.ai/dashboard/reports')}
    ${footer(opts?.unsubscribeUrl)}`,
    textBody: `${data.label} profit and loss

Net revenue: ${fmtMoney(data.totals.net)}
Expenses: ${fmtMoney(data.totals.expenses)}
Profit: ${fmtMoney(data.totals.profit)}
(Gross revenue ${fmtMoney(data.totals.gross)} less ${fmtMoney(data.totals.fees)} in platform fees, ${data.totals.bookings} bookings)

${data.properties.length > 0 ? `By property:\n${data.properties.map(p => `- ${p.property.name}: net revenue ${fmtMoney(p.net)} | expenses ${fmtMoney(p.expenses)} | profit ${fmtMoney(p.profit)}`).join('\n')}\n` : ''}
${attachmentLine}
View full report: https://hostfi.ai/dashboard/reports`,
  };
}
