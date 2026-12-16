import { sendEmail } from '@/lib/email';
import { welcomeEmail, tipsEmail, checkInEmail } from '@/lib/email-templates';
import { getServiceClient } from '@/lib/supabase/service';
import { unsubscribeLinks } from '@/lib/unsubscribe-token';

export type OnboardingEmailType = 'welcome' | 'tips' | 'check-in';

export type OnboardingEmailResult =
  | { ok: true; messageId: boolean }
  | { ok: false; status: 400 | 404 | 500; error: string };

/** Load the user's profile, pick the template and send it. Callers must authorize first. */
export async function sendOnboardingEmail(
  type: OnboardingEmailType,
  userId: string
): Promise<OnboardingEmailResult> {
  const supabase = getServiceClient();
  if (!supabase) {
    return { ok: false, status: 500, error: 'Not configured' };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email')
    .eq('id', userId)
    .single();

  if (!profile?.email) {
    return { ok: false, status: 404, error: 'User not found' };
  }

  const unsub = unsubscribeLinks(userId);
  const opts = { unsubscribeUrl: unsub.unsubscribeUrl };

  let template;
  switch (type) {
    case 'welcome':
      template = welcomeEmail(profile.full_name || '', opts);
      break;
    case 'tips':
      template = tipsEmail(profile.full_name || '', opts);
      break;
    case 'check-in': {
      const { count: propertyCount } = await supabase
        .from('properties')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
      const { count: expenseCount } = await supabase
        .from('expenses')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
      template = checkInEmail(
        profile.full_name || '',
        propertyCount || 0,
        expenseCount || 0,
        opts
      );
      break;
    }
    default:
      return { ok: false, status: 400, error: 'Invalid email type' };
  }

  const result = await sendEmail({
    to: profile.email,
    subject: template.subject,
    html: template.htmlBody,
    tag: `onboarding-${type}`,
    headers: unsub.headers,
  });

  return { ok: true, messageId: result };
}
