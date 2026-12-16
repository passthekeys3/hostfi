/**
 * Alert trigger helper
 * Call this from anywhere in the app to fire an alert
 */

import { sendSlackAlert } from '@/lib/integrations/slack-alerts';
import { sendAlertEmail, type AlertType } from '@/lib/alerts/send';

/**
 * Trigger an alert for a user (email in-process, plus Slack).
 * Awaits delivery; from request handlers, wrap the call in `after()` so it runs after the response.
 *
 * @param userId - The user ID to send the alert for
 * @param alertType - The type of alert to send
 * @param data - The data to include in the alert (varies by alert type)
 */
export async function triggerAlert(
  userId: string,
  alertType: AlertType,
  data: Record<string, unknown>
): Promise<void> {
  // Await both so the work isn't dropped when a serverless function freezes
  await Promise.allSettled([
    // 1. Send email alert
    sendAlertEmail(userId, alertType, data).catch(err => {
      console.error('[triggerAlert] Failed to send email alert:', err);
    }),
    // 2. Send Slack alert
    sendSlackAlert(userId, alertType, data).catch(err => {
      console.error('[triggerAlert] Failed to send Slack alert:', err);
    }),
  ]);
}

/**
 * Trigger anomaly alert for an unusual expense
 */
export function triggerAnomalyAlert(
  userId: string,
  data: {
    amount: number;
    vendor: string;
    property: string;
    category: string;
    averageAmount: number;
    date: string;
  }
): Promise<void> {
  return triggerAlert(userId, 'anomaly', data);
}

/**
 * Trigger bill due reminder
 */
export function triggerBillDueAlert(
  userId: string,
  data: {
    vendor: string;
    amount: number;
    property: string;
    dueDate: string;
    daysUntilDue: number;
  }
): Promise<void> {
  return triggerAlert(userId, 'bill_due', data);
}

/**
 * Trigger bill overdue alert
 */
export function triggerBillOverdueAlert(
  userId: string,
  data: {
    vendor: string;
    amount: number;
    property: string;
    dueDate: string;
    daysOverdue: number;
  }
): Promise<void> {
  return triggerAlert(userId, 'bill_overdue', data);
}

/**
 * Trigger weekly digest
 */
export function triggerWeeklyDigest(
  userId: string,
  data: {
    weekStart: string;
    weekEnd: string;
    totalSpend: number;
    expenseCount: number;
    properties: { name: string; amount: number }[];
    topCategory: { name: string; amount: number } | null;
  }
): Promise<void> {
  return triggerAlert(userId, 'weekly_digest', data);
}

/**
 * Trigger monthly report
 */
export function triggerMonthlyReport(
  userId: string,
  data: {
    month: string;
    totalExpenses: number;
    totalRevenue: number;
    netIncome: number;
    expenseCount: number;
    properties: { name: string; expenses: number; revenue: number; net: number }[];
    categories: { name: string; amount: number; percent: number }[];
    momChange: number | null;
  }
): Promise<void> {
  return triggerAlert(userId, 'monthly_report', data);
}
