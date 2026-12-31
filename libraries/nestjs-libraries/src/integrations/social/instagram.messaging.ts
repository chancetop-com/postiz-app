import type { Integration } from '@prisma/client';
import { directMessagesAutomationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { FacebookProvider, META_GRAPH_API_VERSION } from './facebook.provider';
import type { DirectMessageObservation } from './social.integrations.interface';

const required = ['messages', 'messaging_postbacks'];
const messaging = [
  ...required,
  'messaging_referral',
  'message_reactions',
  'messaging_seen',
  'message_edit',
];
// Linked Instagram installs on the Facebook Page's subscribed_apps edge, which
// accepts Page field names rather than Instagram object field names.
const pageMessagingFields: Record<string, string> = {
  messages: 'messages',
  messaging_postbacks: 'messaging_postbacks',
  message_reactions: 'message_reactions',
  messaging_referral: 'messaging_referrals',
  messaging_referrals: 'messaging_referrals',
  messaging_seen: 'message_reads',
  message_reads: 'message_reads',
  message_edit: 'message_edits',
  message_echoes: 'message_echoes',
  message_deliveries: 'message_deliveries',
};

type Current = () => Promise<boolean>;

async function observe(url: string) {
  const result = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!result.ok) return;
  const body = await result.json();
  return body?.error ? undefined : body;
}

// Check effective access, including Connected Tools, without requesting
// message bodies. An empty inbox is just as valid as a populated one.
async function checkMessageAccess(graph: string, token: string) {
  const response = await fetch(
    `${graph}/conversations?platform=instagram&fields=id&limit=1&access_token=${encodeURIComponent(
      token
    )}`,
    { signal: AbortSignal.timeout(5000) }
  );
  const { error, data } = await response.json();
  if (response.ok && !error && Array.isArray(data)) return;
  if (
    response.status < 500 &&
    !error?.is_transient &&
    [10, 200].includes(error?.code)
  )
    return 'missing_consent' as const;
  return 'unavailable' as const;
}

async function install(
  host: string,
  token: string,
  appId: string | undefined,
  fields: string[],
  current: Current
) {
  return FacebookProvider.metaSubscribe(
    async (url, options) => {
      if (!(await current())) throw Error('Instagram authorization changed');
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok && options.method !== 'POST')
        throw Error('Instagram subscription unavailable');
      return response;
    },
    host,
    token,
    appId,
    fields,
    directMessagesAutomationsEnabled()
  );
}

export async function probeInstagramPage(
  channel: Integration,
  optional: string[],
  current: Current
): Promise<DirectMessageObservation> {
  const consent = JSON.parse(channel.scopes || 'null');
  if (!Array.isArray(consent)) return { status: 'unverified' };
  if (!optional.every((grant) => consent.includes(grant)))
    return { status: 'missing_consent', grants: consent };
  const [token] = channel.token.split('___');
  const host = 'graph.facebook.com';
  const graph = `https://${host}/${META_GRAPH_API_VERSION}`;
  const auth = 'access_token=' + encodeURIComponent(token);
  const page = await observe(
    `${graph}/me?fields=id,instagram_business_account&${auth}`
  );
  if (
    !FacebookProvider.isMetaId(page?.id) ||
    String(page?.instagram_business_account?.id) !== channel.internalId
  )
    return { status: 'unavailable' };
  const observed = await FacebookProvider.metaGrantedScopes(
    token,
    String(page.id),
    channel.internalId
  );
  if (!observed) return { status: 'unavailable' };
  const grants = observed.filter((grant) => consent.includes(grant));
  if (!optional.every((grant) => grants.includes(grant)))
    return { status: 'missing_consent', grants };

  const observation: DirectMessageObservation = {
    status: 'unavailable',
    grants,
  };
  try {
    const failure = await checkMessageAccess(`${graph}/${page.id}`, token);
    if (failure) return { status: failure, grants };
    const app = await FacebookProvider.appSubscriptionFields('instagram');
    observation.appFields = app;
    if (!app || !required.every((field) => app.includes(field)))
      return observation;
    const supported = [
      ...new Set(
        app
          .map((field) => pageMessagingFields[field])
          .filter((field): field is string => Boolean(field))
      ),
    ];
    const account = await install(
      host,
      token,
      process.env.FACEBOOK_APP_ID,
      supported,
      current
    );
    observation.accountFields = account;
    if (account && required.every((field) => account.includes(field)))
      observation.status = 'ready';
  } catch {
    // Preserve observations without exposing provider errors or credentials.
  }
  return observation;
}

export async function probeInstagramLogin(
  channel: Integration,
  optional: string[],
  current: Current
): Promise<DirectMessageObservation> {
  const grants = JSON.parse(channel.scopes || 'null');
  if (!Array.isArray(grants)) return { status: 'unverified' };
  if (!optional.every((grant) => grants.includes(grant)))
    return { status: 'missing_consent', grants };

  // Instagram Login returns consent at exchange, not on rotation. Check
  // effective message access with the new account token on every probe.
  const observation: DirectMessageObservation = {
    status: 'unavailable',
    grants,
  };
  const host = 'graph.instagram.com';
  try {
    const failure = await checkMessageAccess(
      `https://${host}/${META_GRAPH_API_VERSION}/me`,
      channel.token
    );
    if (failure)
      return {
        status: failure,
        grants:
          failure === 'missing_consent'
            ? grants.filter((grant) => !optional.includes(grant))
            : undefined,
      };
    const account = await install(
      host,
      channel.token,
      process.env.INSTAGRAM_APP_ID,
      // Instagram message echoes are delivered under messages; graph.instagram.com
      // rejects a separate message_echoes subscription field.
      ['comments', ...messaging],
      current
    );
    observation.accountFields = account;
    if (account && required.every((field) => account.includes(field)))
      observation.status = 'ready';
  } catch {
    // A temporary outage leaves publishing usable.
  }
  return observation;
}
