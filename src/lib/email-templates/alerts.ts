/**
 * Email templates for HostFi alerts.
 * All templates return { subject, html } for use with Postmark.
 */

import { escapeHtml } from '@/lib/escape-html';
import { isHttpUrl } from '@/lib/permits';

interface EmailTemplate {
  subject: string;
  html: string;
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

const FOOTER = `
  <div style="border-top:1px solid #f3f4f6;padding:24px 0 16px;margin-top:32px;">
    <p style="font-size:12px;color:#9ca3af;margin:0;">
      <a href="https://hostfi.ai/dashboard/integrations" style="color:#14b8a6;text-decoration:none;">Manage alert preferences</a>
    </p>
    <p style="font-size:12px;color:#9ca3af;margin:8px 0 0;">HostFi Inc. &middot; <a href="https://hostfi.ai" style="color:#14b8a6;text-decoration:none;">hostfi.ai</a></p>
  </div>
</div>
`;

const BUTTON = (text: string, url: string) => `
<a href="${url}" style="display:inline-block;padding:12px 28px;background:#111827;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:10px;margin:8px 0;">${text}</a>
`;

/**
 * Anomaly alert — unusual charge detected
 */
export function anomalyAlertEmail(data: {
  amount: number;
  vendor: string;
  property: string;
  category: string;
  averageAmount: number;
  date: string;
}): EmailTemplate {
  const percentHigher = Math.round(((data.amount - data.averageAmount) / data.averageAmount) * 100);
  
  return {
    subject: `Unusual charge detected: $${fmtUSD(data.amount)} at ${data.vendor}`,
    html: `${HEADER}
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#991b1b;margin:0 0 4px;">⚠️ Unusual Charge Detected</p>
        <p style="font-size:13px;color:#7f1d1d;margin:0;">
          This expense is ${percentHigher}% higher than your average for ${data.category}.
        </p>
      </div>

      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <div style="margin-bottom:12px;">
          <span style="font-size:12px;color:#6b7280;">Amount</span>
          <p style="font-size:24px;font-weight:700;color:#111827;margin:4px 0 0;">$${fmtUSD(data.amount)}</p>
        </div>
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">Vendor</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${data.vendor}</td>
          </tr>
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">Property</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${data.property}</td>
          </tr>
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">Category</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${data.category}</td>
          </tr>
          <tr>
            <td style="font-size:13px;color:#6b7280;">Date</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;">${data.date}</td>
          </tr>
        </table>
      </div>

      <p style="font-size:14px;color:#6b7280;margin:0 0 20px;">
        Your average ${data.category} expense is $${fmtUSD(data.averageAmount)}. This one is significantly higher.
      </p>

      ${BUTTON('Review Expense', 'https://hostfi.ai/dashboard/expenses')}
    ${FOOTER}`,
  };
}

/**
 * Bill due reminder
 */
export function billDueEmail(data: {
  vendor: string;
  amount: number;
  property: string;
  dueDate: string;
  daysUntilDue: number;
}): EmailTemplate {
  return {
    subject: `${data.vendor} bill of $${fmtUSD(data.amount)} due in ${data.daysUntilDue} days`,
    html: `${HEADER}
      <div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#92400e;margin:0 0 4px;">📅 Bill Due Soon</p>
        <p style="font-size:13px;color:#78350f;margin:0;">
          Due in ${data.daysUntilDue} day${data.daysUntilDue !== 1 ? 's' : ''} — ${data.dueDate}
        </p>
      </div>

      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <div style="margin-bottom:12px;">
          <span style="font-size:12px;color:#6b7280;">Amount Due</span>
          <p style="font-size:24px;font-weight:700;color:#111827;margin:4px 0 0;">$${fmtUSD(data.amount)}</p>
        </div>
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">Vendor</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${data.vendor}</td>
          </tr>
          <tr>
            <td style="font-size:13px;color:#6b7280;">Property</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;">${data.property}</td>
          </tr>
        </table>
      </div>

      ${BUTTON('View All Bills', 'https://hostfi.ai/dashboard/expenses')}
    ${FOOTER}`,
  };
}

/**
 * Bill overdue alert
 */
export function billOverdueEmail(data: {
  vendor: string;
  amount: number;
  property: string;
  dueDate: string;
  daysOverdue: number;
}): EmailTemplate {
  return {
    subject: `OVERDUE: ${data.vendor} bill of $${fmtUSD(data.amount)} for ${data.property}`,
    html: `${HEADER}
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#991b1b;margin:0 0 4px;">🚨 Bill Overdue</p>
        <p style="font-size:13px;color:#7f1d1d;margin:0;">
          ${data.daysOverdue} day${data.daysOverdue !== 1 ? 's' : ''} past due (was due ${data.dueDate})
        </p>
      </div>

      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <div style="margin-bottom:12px;">
          <span style="font-size:12px;color:#6b7280;">Amount Due</span>
          <p style="font-size:24px;font-weight:700;color:#dc2626;margin:4px 0 0;">$${fmtUSD(data.amount)}</p>
        </div>
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">Vendor</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${data.vendor}</td>
          </tr>
          <tr>
            <td style="font-size:13px;color:#6b7280;">Property</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;">${data.property}</td>
          </tr>
        </table>
      </div>

      ${BUTTON('Pay Now', 'https://hostfi.ai/dashboard/expenses')}
    ${FOOTER}`,
  };
}

/**
 * Weekly digest
 */
export function weeklyDigestEmail(data: {
  weekStart: string;
  weekEnd: string;
  totalSpend: number;
  expenseCount: number;
  properties: { name: string; amount: number }[];
  topCategory: { name: string; amount: number } | null;
}): EmailTemplate {
  const propertyRows = data.properties.map(p => `
    <tr>
      <td style="padding:8px 0;font-size:13px;color:#374151;border-bottom:1px solid #f3f4f6;">${p.name}</td>
      <td style="padding:8px 0;font-size:13px;color:#111827;font-weight:600;text-align:right;border-bottom:1px solid #f3f4f6;">$${fmtUSD(p.amount)}</td>
    </tr>
  `).join('');

  return {
    subject: `Weekly Summary: $${fmtUSD(data.totalSpend)} spent (${data.weekStart} – ${data.weekEnd})`,
    html: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 8px;">Weekly Expense Summary</h1>
      <p style="font-size:13px;color:#6b7280;margin:0 0 24px;">${data.weekStart} – ${data.weekEnd}</p>

      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 24px;">
        <tr>
          <td style="width:48%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;">Total Spent</p>
            <p style="font-size:24px;font-weight:700;color:#111827;margin:0;">$${fmtUSD(data.totalSpend)}</p>
          </td>
          <td style="width:4%;"></td>
          <td style="width:48%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;">Expenses</p>
            <p style="font-size:24px;font-weight:700;color:#111827;margin:0;">${data.expenseCount}</p>
          </td>
        </tr>
      </table>

      ${data.properties.length > 0 ? `
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#111827;margin:0 0 12px;">By Property</p>
        <table style="width:100%;border-collapse:collapse;">
          <tbody>${propertyRows}</tbody>
        </table>
      </div>
      ` : ''}

      ${data.topCategory ? `
      <p style="font-size:13px;color:#6b7280;margin:0 0 20px;">
        Top category: <strong style="color:#111827;">${data.topCategory.name}</strong> ($${fmtUSD(data.topCategory.amount)})
      </p>
      ` : ''}

      ${BUTTON('View Dashboard', 'https://hostfi.ai/dashboard')}
    ${FOOTER}`,
  };
}

/**
 * Monthly P&L report
 */
export function monthlyReportEmail(data: {
  month: string;
  totalExpenses: number;
  totalRevenue: number;
  netIncome: number;
  expenseCount: number;
  properties: { name: string; expenses: number; revenue: number; net: number }[];
  categories: { name: string; amount: number; percent: number }[];
  momChange: number | null;
}): EmailTemplate {
  const netColor = data.netIncome >= 0 ? '#059669' : '#dc2626';
  const momText = data.momChange !== null 
    ? `${data.momChange >= 0 ? '+' : ''}${data.momChange.toFixed(1)}% vs last month`
    : '';

  const propertyRows = data.properties.map(p => `
    <tr>
      <td style="padding:8px 0;font-size:13px;color:#374151;border-bottom:1px solid #f3f4f6;">${p.name}</td>
      <td style="padding:8px 0;font-size:13px;color:#111827;text-align:right;border-bottom:1px solid #f3f4f6;">$${fmtUSD(p.expenses)}</td>
      <td style="padding:8px 0;font-size:13px;color:#111827;text-align:right;border-bottom:1px solid #f3f4f6;">$${fmtUSD(p.revenue)}</td>
      <td style="padding:8px 0;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #f3f4f6;color:${p.net >= 0 ? '#059669' : '#dc2626'};">$${fmtUSD(p.net)}</td>
    </tr>
  `).join('');

  const categoryRows = data.categories.slice(0, 6).map(c => `
    <tr>
      <td style="padding:8px 0;font-size:13px;color:#374151;border-bottom:1px solid #f3f4f6;">${c.name}</td>
      <td style="padding:8px 0;font-size:13px;color:#111827;font-weight:600;text-align:right;border-bottom:1px solid #f3f4f6;">$${fmtUSD(c.amount)}</td>
      <td style="padding:8px 0;font-size:12px;color:#6b7280;text-align:right;border-bottom:1px solid #f3f4f6;">${c.percent.toFixed(0)}%</td>
    </tr>
  `).join('');

  return {
    subject: `${data.month} Report: $${data.netIncome >= 0 ? '+' : ''}${fmtUSD(data.netIncome)} net income`,
    html: `${HEADER}
      <h1 style="font-size:22px;font-weight:700;margin:0 0 8px;">${data.month} P&L Report</h1>
      ${momText ? `<p style="font-size:13px;color:#6b7280;margin:0 0 24px;">${momText}</p>` : '<div style="margin-bottom:24px;"></div>'}

      <table cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 24px;">
        <tr>
          <td style="width:32%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;">Expenses</p>
            <p style="font-size:20px;font-weight:700;color:#111827;margin:0;">$${fmtUSD(data.totalExpenses)}</p>
          </td>
          <td style="width:2%;"></td>
          <td style="width:32%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;">Revenue</p>
            <p style="font-size:20px;font-weight:700;color:#111827;margin:0;">$${fmtUSD(data.totalRevenue)}</p>
          </td>
          <td style="width:2%;"></td>
          <td style="width:32%;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
            <p style="font-size:11px;color:#6b7280;margin:0 0 4px;text-transform:uppercase;">Net Income</p>
            <p style="font-size:20px;font-weight:700;margin:0;color:${netColor};">$${fmtUSD(data.netIncome)}</p>
          </td>
        </tr>
      </table>

      ${data.categories.length > 0 ? `
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#111827;margin:0 0 12px;">Expense Breakdown</p>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:left;text-transform:uppercase;">Category</th>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:right;text-transform:uppercase;">Amount</th>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:right;text-transform:uppercase;">%</th>
            </tr>
          </thead>
          <tbody>${categoryRows}</tbody>
        </table>
      </div>
      ` : ''}

      ${data.properties.length > 0 ? `
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#111827;margin:0 0 12px;">By Property</p>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:left;text-transform:uppercase;">Property</th>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:right;text-transform:uppercase;">Expenses</th>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:right;text-transform:uppercase;">Revenue</th>
              <th style="padding:0 0 8px;font-size:11px;color:#9ca3af;text-align:right;text-transform:uppercase;">Net</th>
            </tr>
          </thead>
          <tbody>${propertyRows}</tbody>
        </table>
      </div>
      ` : ''}

      ${BUTTON('View Full Report', 'https://hostfi.ai/dashboard/reports')}
      ${BUTTON('Download Tax Summary', 'https://hostfi.ai/dashboard/tax')}
    ${FOOTER}`,
  };
}

/**
 * Permit or registration expiring (or expired today). Every user-entered field is escaped.
 */
export function permitExpiringEmail(data: {
  permitType: string;
  jurisdiction: string;
  permitNumber?: string | null;
  property: string;
  expiresOn: string;
  daysLeft: number;
  renewalUrl?: string | null;
  renewalFee?: number | null;
}): EmailTemplate {
  const expired = data.daysLeft <= 0;
  const when = data.daysLeft === 0
    ? 'expires today'
    : data.daysLeft < 0
      ? `expired on ${data.expiresOn}`
      : `expires in ${data.daysLeft} day${data.daysLeft !== 1 ? 's' : ''}`;
  const type = escapeHtml(data.permitType);
  const jurisdiction = escapeHtml(data.jurisdiction);
  const property = escapeHtml(data.property);
  const renewalHref = data.renewalUrl && isHttpUrl(data.renewalUrl) ? escapeHtml(data.renewalUrl) : null;
  const palette = expired
    ? { bg: '#fef2f2', border: '#fecaca', title: '#991b1b', text: '#7f1d1d' }
    : { bg: '#fffbeb', border: '#fcd34d', title: '#92400e', text: '#78350f' };

  const row = (label: string, value: string, last = false) => `
          <tr>
            <td style="font-size:13px;color:#6b7280;${last ? '' : 'padding-bottom:8px;'}">${label}</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;${last ? '' : 'padding-bottom:8px;'}">${value}</td>
          </tr>`;

  return {
    subject: `${data.permitType} for ${data.property} ${when}`,
    html: `${HEADER}
      <div style="background:${palette.bg};border:1px solid ${palette.border};border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:${palette.title};margin:0 0 4px;">${expired ? 'Permit Expired' : 'Permit Renewal Coming Up'}</p>
        <p style="font-size:13px;color:${palette.text};margin:0;">
          Your ${type} for ${jurisdiction} ${escapeHtml(when)}.
        </p>
      </div>

      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">${row('Property', property)}${row('Type', type)}${row('Jurisdiction', jurisdiction)}${data.permitNumber ? row('Permit number', escapeHtml(data.permitNumber)) : ''}${data.renewalFee != null ? row('Renewal fee', `$${fmtUSD(data.renewalFee)}`) : ''}${row('Expires', escapeHtml(data.expiresOn), true)}
        </table>
      </div>

      ${renewalHref ? BUTTON('Renew now', renewalHref) : ''}
      ${BUTTON('View All Permits', 'https://hostfi.ai/dashboard/permits')}
    ${FOOTER}`,
  };
}

/**
 * Low-balance alert — linked checking and savings balance fell below the host's threshold
 */
export function lowBalanceEmail(data: {
  total: number;
  threshold: number;
  accounts: { name: string; mask?: string | null; balance: number }[];
  asOf: string;
}): EmailTemplate {
  const money = (n: number) => `${n < 0 ? '-' : ''}$${fmtUSD(Math.abs(n))}`;
  const rows = data.accounts
    .map(account => {
      const label = escapeHtml(account.name) + (account.mask ? ` ••${escapeHtml(account.mask)}` : '');
      return `
          <tr>
            <td style="font-size:13px;color:#6b7280;padding-bottom:8px;">${label}</td>
            <td style="font-size:13px;font-weight:600;color:#111827;text-align:right;padding-bottom:8px;">${money(account.balance)}</td>
          </tr>`;
    })
    .join('');

  return {
    subject: `Low balance: ${money(data.total)} across your linked accounts`,
    html: `${HEADER}
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:20px;margin:0 0 20px;">
        <p style="font-size:14px;font-weight:600;color:#991b1b;margin:0 0 4px;">Low Balance</p>
        <p style="font-size:13px;color:#7f1d1d;margin:0;">
          Your linked checking and savings accounts total ${money(data.total)}, below your ${money(data.threshold)} alert level.
        </p>
      </div>

      <div style="background:#f9fafb;border-radius:12px;padding:20px;margin:0 0 20px;">
        <table cellpadding="0" cellspacing="0" border="0" style="width:100%;">${rows}
          <tr>
            <td style="font-size:13px;font-weight:600;color:#111827;border-top:1px solid #e5e7eb;padding-top:8px;">Total</td>
            <td style="font-size:13px;font-weight:700;color:#111827;text-align:right;border-top:1px solid #e5e7eb;padding-top:8px;">${money(data.total)}</td>
          </tr>
        </table>
      </div>

      <p style="font-size:12px;color:#6b7280;margin:0 0 16px;">
        Balances are what your banks reported through HostFi on ${escapeHtml(data.asOf)} and can trail your bank app by a day.
        We email once when the total drops below your alert level, and again only after it has recovered and dropped again.
      </p>

      ${BUTTON('See your cash flow forecast', 'https://hostfi.ai/dashboard/cash-flow')}
    ${FOOTER}`,
  };
}
