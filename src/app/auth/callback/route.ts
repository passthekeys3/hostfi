import { NextResponse, after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendOnboardingEmail } from '@/lib/onboarding-email';
import { safeNextPath } from '@/lib/safe-next';

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  // Prevent open redirect: only a path on this site is allowed.
  const next = safeNextPath(searchParams.get('next'));

  if (code) {
    const supabase = await createClient();
    if (supabase) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        // Send welcome email for new users (non-blocking)
        if (data?.user) {
          const isNewUser = data.user.created_at && 
            (Date.now() - new Date(data.user.created_at).getTime()) < 60_000; // Created within last 60s
          if (isNewUser) {
            const userId = data.user.id;
            after(async () => {
              try {
                const result = await sendOnboardingEmail('welcome', userId);
                if (!result.ok) console.error('Failed to send welcome email:', result.error);
              } catch (error) {
                // Non-blocking — don't fail auth if email fails
                console.error('Failed to send welcome email:', error);
              }
            });
          }
        }
        return NextResponse.redirect(`${origin}${next}`);
      }
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`);
}
