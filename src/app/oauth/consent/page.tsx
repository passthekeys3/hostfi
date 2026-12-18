import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import { loginUrlFor } from '@/lib/safe-next';
import { assessApp } from '@/lib/known-apps';
import { ConsentForm } from './consent-form';

/**
 * Where a host approves or denies an AI assistant that wants to read their HostFi data.
 * Supabase Auth sends people here with ?authorization_id=... (Authentication > OAuth Server >
 * Authorization Path). Signing in is required first; the sign-in page returns here afterwards.
 */

export const metadata = { title: 'Connect an app to HostFi', robots: { index: false, follow: false } };

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-gray-200 p-8 shadow-sm">
        <h1 className="text-lg font-semibold text-gray-900 mb-2">{title}</h1>
        <p className="text-sm text-gray-600">{body}</p>
      </div>
    </main>
  );
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const { authorization_id: authorizationId } = await searchParams;
  if (!authorizationId || authorizationId.length > 500) {
    return <Message title="This link is not valid" body="The request to connect an app is missing its reference. Start the connection again from the app." />;
  }

  const supabase = await createClient();
  if (!supabase) return <Message title="HostFi is not available" body="Try again in a few minutes." />;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(loginUrlFor(`/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`));

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) {
    return <Message title="This request has expired" body="Start the connection again from the app. Requests are only valid for a few minutes." />;
  }
  // Already approved before: Supabase hands back the address to return to.
  if (!('authorization_id' in data)) redirect(data.redirect_url);

  const { data: profile } = await supabase.from('profiles').select('plan').eq('id', user.id).maybeSingle();
  const plan = ((profile?.plan as Plan | undefined) ?? 'free') as Plan;

  const appName = data.client.name || 'An app';
  const assessment = assessApp(appName, data.redirect_uri);

  return (
    <ConsentForm
      authorizationId={data.authorization_id}
      appName={appName}
      appHost={assessment.host}
      trust={assessment.trust}
      brand={assessment.brand}
      email={data.user.email || user.email || ''}
      allowed={canAccessFeature(plan, 'mcp-connector')}
    />
  );
}
