import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAll } from '@/lib/fetch-all';
import { sendEmail } from '@/lib/email';
import { unsubscribeLinks } from '@/lib/unsubscribe-token';
import { tipsEmail, checkInEmail, weeklyDigestEmail, monthlyPnLEmail } from '@/lib/email-templates';
import {
  MONTHLY_PNL_PREF,
  canUseReports,
  isEmptyPnL,
  isMonthlyPnLEnabled,
  loadMonthlyPnL,
  monthlyPnLCsv,
  monthlyPnLCsvFilename,
  previousMonth,
} from '@/lib/report-email';
import { CASH_EXCLUDED_IN_FILTER } from '@/lib/expense-categories';

/**
 * POST /api/email/cron
 * Called by scheduled jobs to send onboarding and digest emails.
 * 
 * Body: { type: 'tips' | 'check-in' | 'weekly-digest' | 'monthly-report' }
 * Auth: CRON_SECRET header
 */
type EmailPrefs = Record<string, boolean>;

function isEmailEnabled(prefs: EmailPrefs | null | undefined, key: string): boolean {
  if (!prefs) return true; // Default: all enabled
  return prefs[key] !== false; // Only disabled if explicitly false
}

/**
 * GET handler for Vercel Cron Jobs.
 * Vercel cron calls GET with ?type=tips|check-in|weekly-digest
 * Auth: CRON_SECRET env var checked against Authorization header (Vercel sets this automatically)
 */
export async function GET(request: NextRequest) {
  const type = request.nextUrl.searchParams.get('type');
  if (!type) {
    return NextResponse.json({ error: 'Missing type param' }, { status: 400 });
  }

  // Vercel Cron sets Authorization: Bearer <CRON_SECRET> automatically
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret) {
    console.error('[email/cron] CRON_SECRET not configured');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }
  if (process.env.NODE_ENV === 'production' && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return handleCron(type);
}

export async function POST(request: NextRequest) {
  try {
    // Verify cron secret only (don't fall back to service role key for security)
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get('authorization');
    
    if (!cronSecret) {
      console.error('[email/cron] CRON_SECRET not configured');
      return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
    }
    
    if (process.env.NODE_ENV === 'production' && authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { type } = await request.json();
    return handleCron(type);
  } catch (error) {
    console.error('Email cron error:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}

interface NewHost {
  id: string;
  full_name: string | null;
  email: string | null;
  email_preferences: EmailPrefs | null;
}

/** Hosts who signed up on the UTC day `days` days ago. The job runs daily, so each host is picked once. */
async function signedUpDaysAgo(supabase: SupabaseClient, days: number): Promise<NewHost[]> {
  const dayMs = 86_400_000;
  const start = new Date(Math.floor(Date.now() / dayMs) * dayMs - days * dayMs);
  const { rows } = await fetchAll<NewHost>((from, to) => supabase
    .from('profiles')
    .select('id, full_name, email, email_preferences')
    .gte('created_at', start.toISOString())
    .lt('created_at', new Date(start.getTime() + dayMs).toISOString())
    .order('id')
    .range(from, to));
  return rows;
}

async function handleCron(type: string) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(supabaseUrl, serviceKey);

    let sent = 0;
    let skipped = 0;

    switch (type) {
      case 'tips': {
        for (const profile of await signedUpDaysAgo(supabase, 2)) {
          if (!profile.email || !isEmailEnabled(profile.email_preferences, 'email_tips')) { skipped++; continue; }

          const unsub = unsubscribeLinks(profile.id);
          const template = tipsEmail(profile.full_name || '', { unsubscribeUrl: unsub.unsubscribeUrl });
          const ok = await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'onboarding-tips',
            headers: unsub.headers,
          });
          if (ok) sent++; else skipped++;
        }
        break;
      }

      case 'check-in': {
        for (const profile of await signedUpDaysAgo(supabase, 3)) {
          if (!profile.email || !isEmailEnabled(profile.email_preferences, 'email_tips')) { skipped++; continue; }

          const [properties, expenses] = await Promise.all(['properties', 'expenses'].map(table =>
            supabase.from(table).select('id', { count: 'exact', head: true }).eq('user_id', profile.id)
          ));
          // The email tells the host what they have set up so far, so don't guess zero.
          if (properties.error || expenses.error) { skipped++; continue; }

          const unsub = unsubscribeLinks(profile.id);
          const template = checkInEmail(
            profile.full_name || '',
            properties.count || 0,
            expenses.count || 0,
            { unsubscribeUrl: unsub.unsubscribeUrl },
          );
          const ok = await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'onboarding-checkin',
            headers: unsub.headers,
          });
          if (ok) sent++; else skipped++;
        }
        break;
      }

      case 'weekly-digest': {
        // Find all active users (have at least 1 property)
        const { data: activeProfiles } = await supabase
          .from('profiles')
          .select('id, full_name, email, email_preferences')
          .not('email', 'is', null);

        if (!activeProfiles) break;

        const oneWeekAgo = new Date();
        oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

        for (const profile of activeProfiles) {
          // Check if user has properties
          const { count: propCount } = await supabase
            .from('properties')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', profile.id);

          if (!propCount || propCount === 0 || !isEmailEnabled(profile.email_preferences as EmailPrefs, 'email_weekly_digest')) { skipped++; continue; }

          // Get this week's expenses
          const { data: weekExpenses } = await supabase
            .from('expenses')
            .select('amount, category')
            .eq('user_id', profile.id)
            .gte('date', oneWeekAgo.toISOString().split('T')[0])
            .not('category', 'in', CASH_EXCLUDED_IN_FILTER);

          if (!weekExpenses || weekExpenses.length === 0) { skipped++; continue; }

          const totalSpend = weekExpenses.reduce((sum, e) => sum + Number(e.amount), 0);
          
          // Find top category
          const categoryTotals: Record<string, number> = {};
          for (const e of weekExpenses) {
            categoryTotals[e.category] = (categoryTotals[e.category] || 0) + Number(e.amount);
          }
          const topCategory = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1])[0];

          const unsub = unsubscribeLinks(profile.id);
          const template = weeklyDigestEmail(profile.full_name || '', {
            totalSpend,
            expenseCount: weekExpenses.length,
            topCategory: topCategory?.[0] || 'N/A',
            topCategoryAmount: topCategory?.[1] || 0,
            anomalies: await (async () => {
              const { data: anomalyRows } = await supabase
                .from('anomaly_logs')
                .select('message')
                .eq('user_id', profile.id)
                .gte('created_at', oneWeekAgo.toISOString())
                .order('created_at', { ascending: false })
                .limit(5);
              return (anomalyRows || []).map(r => r.message as string).filter(Boolean);
            })()
          }, { unsubscribeUrl: unsub.unsubscribeUrl });

          const ok = await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'weekly-digest',
            headers: unsub.headers,
          });
          if (ok) sent++; else skipped++;
        }
        break;
      }

      case 'monthly-report': {
        // Opt-in monthly P&L: only users who turned on email_monthly_pnl, on a plan that includes Reports.
        const { data: optedIn } = await supabase
          .from('profiles')
          .select('id, full_name, email, plan, email_preferences')
          .not('email', 'is', null)
          .eq(`email_preferences->>${MONTHLY_PNL_PREF}`, 'true');

        if (!optedIn) break;

        const { year, month } = previousMonth(new Date());

        for (const profile of optedIn) {
          if (!profile.email || !isMonthlyPnLEnabled(profile.email_preferences) || !canUseReports(profile.plan)) {
            skipped++;
            continue;
          }

          try {
            const pnl = await loadMonthlyPnL(supabase, profile.id, year, month);
            if (isEmptyPnL(pnl)) { skipped++; continue; }

            const unsub = unsubscribeLinks(profile.id);
            const template = monthlyPnLEmail(profile.full_name || '', pnl, {
              unsubscribeUrl: unsub.unsubscribeUrl,
              csvAttached: true,
            });
            const ok = await sendEmail({
              to: profile.email,
              subject: template.subject,
              html: template.htmlBody,
              tag: 'monthly-pnl',
              headers: unsub.headers,
              attachments: [{ name: monthlyPnLCsvFilename(pnl), content: monthlyPnLCsv(pnl), contentType: 'text/csv' }],
            });
            if (ok) sent++; else skipped++;
          } catch (err) {
            console.error('[email/cron] monthly-report failed for a user:', err);
            skipped++;
          }
        }
        break;
      }

      default:
        return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
    }

    return NextResponse.json({ success: true, sent, skipped });
  } catch (error) {
    console.error('Email cron error:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
