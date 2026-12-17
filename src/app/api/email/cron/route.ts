import { NextRequest, NextResponse } from 'next/server';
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
        // Find users who signed up exactly 2 days ago
        const twoDaysAgo = new Date();
        twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
        const dayStart = twoDaysAgo.toISOString().split('T')[0] + 'T00:00:00Z';
        const dayEnd = twoDaysAgo.toISOString().split('T')[0] + 'T23:59:59Z';

        const { data: users } = await supabase.auth.admin.listUsers();
        const targetUsers = users?.users?.filter(u => 
          u.created_at >= dayStart && u.created_at <= dayEnd
        ) || [];

        for (const user of targetUsers) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('full_name, email, email_preferences')
            .eq('id', user.id)
            .single();

          if (!profile?.email || !isEmailEnabled(profile.email_preferences as EmailPrefs, "email_tips")) { skipped++; continue; }

          const unsub = unsubscribeLinks(user.id);
          const template = tipsEmail(profile.full_name || '', { unsubscribeUrl: unsub.unsubscribeUrl });
          await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'onboarding-tips',
            headers: unsub.headers,
          });
          sent++;
        }
        break;
      }

      case 'check-in': {
        // Find users who signed up exactly 3 days ago
        const threeDaysAgo = new Date();
        threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
        const dayStart = threeDaysAgo.toISOString().split('T')[0] + 'T00:00:00Z';
        const dayEnd = threeDaysAgo.toISOString().split('T')[0] + 'T23:59:59Z';

        const { data: users } = await supabase.auth.admin.listUsers();
        const targetUsers = users?.users?.filter(u => 
          u.created_at >= dayStart && u.created_at <= dayEnd
        ) || [];

        for (const user of targetUsers) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('full_name, email, email_preferences')
            .eq('id', user.id)
            .single();

          if (!profile?.email || !isEmailEnabled(profile.email_preferences as EmailPrefs, "email_tips")) { skipped++; continue; }

          const { count: propertyCount } = await supabase
            .from('properties')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', user.id);

          const { count: expenseCount } = await supabase
            .from('expenses')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', user.id);

          const unsub = unsubscribeLinks(user.id);
          const template = checkInEmail(
            profile.full_name || '',
            propertyCount || 0,
            expenseCount || 0,
            { unsubscribeUrl: unsub.unsubscribeUrl },
          );
          await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'onboarding-checkin',
            headers: unsub.headers,
          });
          sent++;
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

          await sendEmail({
            to: profile.email,
            subject: template.subject,
            html: template.htmlBody,
            tag: 'weekly-digest',
            headers: unsub.headers,
          });
          sent++;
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
