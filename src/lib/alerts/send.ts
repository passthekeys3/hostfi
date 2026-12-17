import { getServiceClient } from '@/lib/supabase/service';
import {
  anomalyAlertEmail,
  billDueEmail,
  billOverdueEmail,
  weeklyDigestEmail,
  monthlyReportEmail,
  permitExpiringEmail,
  lowBalanceEmail,
} from '@/lib/email-templates/alerts';

export type AlertType = 'anomaly' | 'bill_due' | 'bill_overdue' | 'weekly_digest' | 'monthly_report' | 'permit_expiring' | 'low_balance';

export const ALERT_TYPES: readonly AlertType[] = [
  'anomaly',
  'bill_due',
  'bill_overdue',
  'weekly_digest',
  'monthly_report',
  'permit_expiring',
  'low_balance',
];

interface AlertTypeConfig {
  enabled: boolean;
  frequency?: string;
  day?: string;
  time?: string;
}

/**
 * Alert types that are on unless the user switched them off. The alert settings
 * screen does not list these yet, so requiring an explicit opt-in would mean
 * nobody ever receives them.
 */
const DEFAULT_ON: readonly AlertType[] = ['permit_expiring'];

/**
 * Whether an alert type is enabled in the user's saved settings. Types in
 * DEFAULT_ON count as enabled when they have no entry, and may be saved as
 * `{ enabled }` or a bare boolean. Every other type needs an explicit
 * `{ enabled: true }`, as before.
 */
function isAlertEnabled(config: AlertTypeConfig | boolean | undefined, alertType: AlertType): boolean {
  if (!DEFAULT_ON.includes(alertType)) return typeof config === 'object' && config !== null && Boolean(config.enabled);
  if (config === undefined || config === null) return true;
  if (typeof config === 'boolean') return config;
  return config.enabled !== false;
}

export interface SendAlertResult {
  sent: boolean;
  reason?: string;
  recipients?: number;
  successful?: number;
  error?: string;
}

async function sendViaPostmark(to: string, subject: string, html: string): Promise<boolean> {
  const serverToken = process.env.POSTMARK_SERVER_TOKEN;
  const fromEmail = process.env.POSTMARK_FROM_EMAIL || 'alerts@hostfi.ai';

  if (!serverToken) {
    console.warn('[Alerts] No POSTMARK_SERVER_TOKEN — skipping send');
    return false;
  }

  try {
    const response = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': serverToken,
      },
      body: JSON.stringify({
        From: fromEmail,
        To: to,
        Subject: subject,
        HtmlBody: html,
        MessageStream: 'outbound',
        Tag: 'alert',
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error('[Alerts] Postmark error:', response.status, err);
      return false;
    }

    return true;
  } catch (err) {
    console.error('[Alerts] Send failed:', err);
    return false;
  }
}

/**
 * Send an alert email to a user's configured recipients, honoring their alert preferences.
 * Called in-process (no HTTP hop, no shared secret over the wire).
 */
export async function sendAlertEmail(
  userId: string,
  alertType: AlertType,
  data: Record<string, unknown>
): Promise<SendAlertResult> {
  const supabase = getServiceClient();
  if (!supabase) {
    return { sent: false, error: 'Not configured' };
  }

  // Fetch user's alert preferences
  const { data: prefs, error: prefsError } = await supabase
    .from('alert_preferences')
    .select('*')
    .eq('user_id', userId)
    .eq('active', true)
    .single();

  if (prefsError || !prefs) {
    // No preferences or inactive - don't send
    return { sent: false, reason: 'No active preferences' };
  }

  // Check if this alert type is enabled
  const alertTypes = (prefs.alert_types ?? {}) as Record<string, AlertTypeConfig | boolean>;

  if (!isAlertEnabled(alertTypes[alertType], alertType)) {
    return { sent: false, reason: 'Alert type disabled' };
  }

  // Generate email content based on alert type
  let emailContent: { subject: string; html: string } | null = null;

  switch (alertType) {
    case 'anomaly':
      emailContent = anomalyAlertEmail(data as Parameters<typeof anomalyAlertEmail>[0]);
      break;
    case 'bill_due':
      emailContent = billDueEmail(data as Parameters<typeof billDueEmail>[0]);
      break;
    case 'bill_overdue':
      emailContent = billOverdueEmail(data as Parameters<typeof billOverdueEmail>[0]);
      break;
    case 'weekly_digest':
      emailContent = weeklyDigestEmail(data as Parameters<typeof weeklyDigestEmail>[0]);
      break;
    case 'monthly_report':
      emailContent = monthlyReportEmail(data as Parameters<typeof monthlyReportEmail>[0]);
      break;
    case 'permit_expiring':
      emailContent = permitExpiringEmail(data as Parameters<typeof permitExpiringEmail>[0]);
      break;
    case 'low_balance':
      emailContent = lowBalanceEmail(data as Parameters<typeof lowBalanceEmail>[0]);
      break;
    default:
      return { sent: false, error: `Unknown alert type: ${alertType}` };
  }

  if (!emailContent) {
    return { sent: false, error: 'Failed to generate email' };
  }

  // Send to all recipients
  const recipients = prefs.recipients as string[];
  const { subject, html } = emailContent;
  const results = await Promise.all(
    recipients.map(recipient => sendViaPostmark(recipient, subject, html))
  );

  return {
    sent: true,
    recipients: recipients.length,
    successful: results.filter(Boolean).length,
  };
}
