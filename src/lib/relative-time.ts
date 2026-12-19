import { daysBetweenDates, todayDateInput } from './utils';

/**
 * A short label for when something happened or is due. A date-only value
 * (YYYY-MM-DD, such as a bill's due date) is compared by calendar day and can
 * be in the future; a timestamp is shown in hours or days ago.
 */
export function relativeTimeLabel(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const days = daysBetweenDates(todayDateInput(now), value);
    if (days === null) return '';
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    if (days === -1) return 'Yesterday';
    return days > 0 ? `In ${days}d` : `${-days}d ago`;
  }
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return '';
  const hours = Math.floor((now.getTime() - time) / 3_600_000);
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
