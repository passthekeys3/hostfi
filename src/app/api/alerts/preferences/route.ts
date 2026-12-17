import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { normalizeThreshold } from '@/lib/low-balance';

interface AlertTypeSetting {
  enabled: boolean;
  frequency?: string;
  day?: string;
  time?: string;
  threshold?: number;
  alerted_at?: string | null;
}

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * GET /api/alerts/preferences
 * Get the current user's alert preferences
 */
export async function GET() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 400 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { data, error } = await supabase
      .from('alert_preferences')
      .select('*')
      .eq('user_id', auth.userId)
      .single();

    if (error && error.code !== 'PGRST116') {
      // PGRST116 = no rows found, which is fine
      console.error('Error fetching alert preferences:', error);
      return NextResponse.json({ error: 'Failed to fetch preferences' }, { status: 500 });
    }

    return NextResponse.json({ preferences: data || null });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('GET alert preferences error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

/**
 * POST /api/alerts/preferences
 * Save/update alert preferences (upsert)
 * Body: { recipients: string[], alert_types: object }
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 400 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const body = await request.json();
    const { recipients, alert_types, active } = body as {
      recipients: string[];
      alert_types: Record<string, unknown>;
      active?: boolean;
    };

    if (!recipients || !Array.isArray(recipients)) {
      return NextResponse.json({ error: 'recipients must be an array' }, { status: 400 });
    }

    if (!alert_types || typeof alert_types !== 'object' || Array.isArray(alert_types)) {
      return NextResponse.json({ error: 'alert_types must be an object' }, { status: 400 });
    }

    // Only allow known alert type keys. A value is a boolean or a { enabled, frequency?, day?, time? }
    // object, which is what the settings screen sends. (Coercing objects with Boolean() turned
    // { enabled: false } into true and dropped the frequency, and the sender ignores plain booleans.)
    const VALID_ALERT_TYPES = [
      'overdue', 'due_soon', 'missing_bill', 'anomaly', 'new_parsed',
      'bill_due', 'bill_overdue', 'weekly_digest', 'monthly_report',
    ];
    const sanitizedAlertTypes: Record<string, boolean | AlertTypeSetting> = {};
    for (const key of VALID_ALERT_TYPES) {
      if (!(key in alert_types)) continue;
      const value = alert_types[key];
      if (typeof value === 'boolean') {
        sanitizedAlertTypes[key] = value;
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        const setting = value as Record<string, unknown>;
        const clean: AlertTypeSetting = { enabled: setting.enabled === true };
        for (const field of ['frequency', 'day', 'time'] as const) {
          const text = setting[field];
          if (typeof text === 'string' && text.length > 0 && text.length <= 40) clean[field] = text;
        }
        sanitizedAlertTypes[key] = clean;
      }
    }

    // Low-balance alert: { enabled, threshold }. alerted_at is set by the daily job, never by
    // the client; it is kept only while the host leaves the same alert level switched on.
    if ('low_balance' in alert_types) {
      const raw = alert_types.low_balance;
      const setting = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const enabled = setting.enabled === true;
      const threshold = normalizeThreshold(setting.threshold);
      if (enabled && threshold === null) {
        return NextResponse.json({ error: 'Enter a low-balance amount greater than $0' }, { status: 400 });
      }

      let alertedAt: string | null = null;
      if (enabled) {
        const { data: existing } = await supabase
          .from('alert_preferences')
          .select('alert_types')
          .eq('user_id', auth.userId)
          .maybeSingle();
        const previous = (existing?.alert_types as Record<string, unknown> | null | undefined)?.low_balance as
          | Record<string, unknown>
          | undefined;
        if (previous?.enabled === true && previous.threshold === threshold && typeof previous.alerted_at === 'string') {
          alertedAt = previous.alerted_at;
        }
      }
      sanitizedAlertTypes.low_balance = {
        enabled,
        ...(threshold !== null ? { threshold } : {}),
        alerted_at: alertedAt,
      };
    }

    // Validate email formats
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validRecipients = recipients.filter(r => emailRegex.test(r));
    if (validRecipients.length === 0 && recipients.length > 0) {
      return NextResponse.json({ error: 'No valid email addresses provided' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('alert_preferences')
      .upsert({
        user_id: auth.userId,
        recipients: validRecipients,
        alert_types: sanitizedAlertTypes,
        active: active ?? true,
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'user_id',
      })
      .select()
      .single();

    if (error) {
      console.error('Error saving alert preferences:', error);
      return NextResponse.json({ error: 'Failed to save preferences' }, { status: 500 });
    }

    return NextResponse.json({ success: true, preferences: data });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('POST alert preferences error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

/**
 * DELETE /api/alerts/preferences
 * Disable/deactivate alert preferences
 */
export async function DELETE() {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 400 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { error } = await supabase
      .from('alert_preferences')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('user_id', auth.userId);

    if (error) {
      console.error('Error disabling alert preferences:', error);
      return NextResponse.json({ error: 'Failed to disable preferences' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('DELETE alert preferences error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
