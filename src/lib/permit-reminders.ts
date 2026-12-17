import type { SupabaseClient } from '@supabase/supabase-js';
import { triggerPermitExpiringAlert } from '@/lib/alerts/trigger';
import { EXPIRED_REMINDER_GRACE_DAYS, REMINDER_THRESHOLDS, daysUntil, selectReminderThreshold } from '@/lib/permits';

export interface PermitReminderSummary {
  /** Reminders emailed. */
  sent: number;
  /** Permits due a reminder whose user has alerts off or no alert settings; marked so they are not retried daily. */
  skipped: number;
  /** Sends that failed and will be retried on the next run. */
  failed: number;
}

interface PermitRow {
  id: string;
  user_id: string;
  jurisdiction: string;
  permit_type: string;
  permit_number: string | null;
  expires_on: string | null;
  renewal_fee: number | string | null;
  renewal_url: string | null;
  last_reminder_days: number | null;
  properties: { name: string } | { name: string }[] | null;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Sends the 60 / 30 / 7 day and day-of reminders that are due on `today` (YYYY-MM-DD).
 * Runs with the service client (no signed-in user), so it reads every user's permits.
 *
 * Each reminder is claimed in the database first (last_reminder_days moves to the
 * threshold only if it was still unsent), so two overlapping runs cannot both send it.
 * A failed send releases the claim so the next daily run retries it.
 */
export async function sendPermitReminders(supabase: SupabaseClient, today: string): Promise<PermitReminderSummary> {
  const summary: PermitReminderSummary = { sent: 0, skipped: 0, failed: 0 };

  const { data, error } = await supabase
    .from('property_permits')
    .select('id, user_id, jurisdiction, permit_type, permit_number, expires_on, renewal_fee, renewal_url, last_reminder_days, properties(name)')
    .gte('expires_on', addDays(today, -EXPIRED_REMINDER_GRACE_DAYS))
    .lte('expires_on', addDays(today, REMINDER_THRESHOLDS[0]));
  if (error) throw new Error(`Could not load permits: ${error.message}`);

  for (const permit of (data ?? []) as unknown as PermitRow[]) {
    const threshold = selectReminderThreshold(permit, today);
    if (threshold === null || !permit.expires_on) continue;

    const previous = permit.last_reminder_days;
    const claim = await supabase
      .from('property_permits')
      .update({ last_reminder_days: threshold })
      .eq('id', permit.id)
      .or(`last_reminder_days.is.null,last_reminder_days.gt.${threshold}`)
      .select('id');
    if (claim.error) {
      console.error('[permit-reminders] Could not claim reminder:', claim.error);
      summary.failed++;
      continue;
    }
    if (!claim.data || claim.data.length === 0) continue; // another run already sent it

    const property = Array.isArray(permit.properties) ? permit.properties[0] : permit.properties;
    let delivered = false;
    let retry = false;
    try {
      const result = await triggerPermitExpiringAlert(permit.user_id, {
        permitType: permit.permit_type,
        jurisdiction: permit.jurisdiction,
        permitNumber: permit.permit_number,
        property: property?.name ?? 'your property',
        expiresOn: permit.expires_on,
        daysLeft: daysUntil(permit.expires_on, today) ?? 0,
        renewalUrl: permit.renewal_url,
        renewalFee: permit.renewal_fee === null ? null : Number(permit.renewal_fee),
      });
      if (result.error) retry = true;
      else if (result.sent) {
        if ((result.successful ?? 0) > 0) delivered = true;
        else retry = true;
      }
    } catch (err) {
      console.error('[permit-reminders] Send failed:', err);
      retry = true;
    }

    if (retry) {
      summary.failed++;
      const release = await supabase
        .from('property_permits')
        .update({ last_reminder_days: previous })
        .eq('id', permit.id)
        .eq('last_reminder_days', threshold);
      if (release.error) console.error('[permit-reminders] Could not release claim:', release.error);
    } else if (delivered) {
      summary.sent++;
    } else {
      summary.skipped++;
    }
  }

  return summary;
}
