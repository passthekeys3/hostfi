import { getServiceClient } from '@/lib/supabase/service';
import { readCredentials } from '@/lib/crypto';

export interface SlackConnection {
  token: string;
  userId: string;
}

/**
 * The HostFi connection a Slack request is for. Several hosts can connect the same workspace, so then
 * it is the one named on our own button (`hostId`), or the one the Slack user connected. 'ambiguous'
 * means we can't tell: never guess, because the answer shows one host's finances.
 */
export async function findSlackConnection(
  teamId: string,
  { slackUserId, hostId }: { slackUserId?: string; hostId?: string } = {}
): Promise<SlackConnection | 'ambiguous' | null> {
  const supabase = getServiceClient();
  if (!supabase || !teamId) return null;

  const { data, error } = await supabase
    .from('integration_connections')
    .select('access_token, credentials, user_id, metadata')
    .eq('provider', 'slack')
    .eq('active', true)
    .filter('metadata->>team_id', 'eq', teamId);
  if (error) throw new Error(`Could not read Slack connections: ${error.message}`);

  let matches = data ?? [];
  if (hostId) matches = matches.filter(c => c.user_id === hostId);
  if (matches.length > 1) {
    matches = matches.filter(c => slackUserId && c.metadata?.slack_user_id === slackUserId);
    if (matches.length !== 1) return 'ambiguous';
  }
  const connection = matches[0];
  if (!connection) return null;

  const token = readCredentials(connection.credentials)?.access_token || connection.access_token;
  return token ? { token, userId: connection.user_id } : null;
}
