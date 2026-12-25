import {
  directMessagesAutomationsEnabledFor,
  directMessagesTikTokEnabled,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
  tiktokCommentsEnabled,
  tiktokMentionsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';

const api = 'https://business-api.tiktok.com/open_api/v1.3/business/webhook/';
const config = z.object({
  app_id: z.string(),
  event_type: z.enum(['COMMENT', 'DIRECT_MESSAGE', 'BRAND_MENTION']),
  callback_url: z.string().nullish(),
  item_list: z.array(z.string().min(1)).nullish(),
});

export type TikTokSubscription = {
  appId: string;
  eventType: z.infer<typeof config>['event_type'];
  callbackUrl: string;
  coveredPosts: string[];
  ready: boolean;
};

const TIKTOK_WEBHOOK_PATH = '/public/webhooks/tiktok-business';

export const tiktokWebhookCallbackUrl = (backend: string) =>
  backend.replace(/\/+$/, '') + TIKTOK_WEBHOOK_PATH;

export async function verifyTikTokSubscription(
  event_type: TikTokSubscription['eventType'],
  current: () => Promise<boolean>,
  request: (input: string, init: RequestInit) => Promise<Response> = fetch
): Promise<TikTokSubscription | false> {
  const enabled = {
    COMMENT: tiktokCommentsEnabled,
    BRAND_MENTION: tiktokMentionsEnabled,
    DIRECT_MESSAGE: directMessagesTikTokEnabled,
  }[event_type];
  if (!enabled()) return false;
  const app_id = process.env.TIKTOK_BUSINESS_CLIENT_ID;
  const secret = process.env.TIKTOK_BUSINESS_CLIENT_SECRET;
  const backend = process.env.NEXT_PUBLIC_BACKEND_URL;
  if (!app_id || !secret || !backend?.startsWith('https://')) return false;
  const callback_url = tiktokWebhookCallbackUrl(backend);
  const params = { app_id, secret, event_type };
  async function call(path: string, init: RequestInit = {}) {
    if (!(await current()) || !enabled()) throw new ForbiddenException();
    const response = await request(api + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    }).catch((error) => {
      // Preserve the shared limiter's reset and outbound-attempt evidence.
      if (error instanceof BadGatewayException) throw error;
      return null;
    });
    if (!response || response.status >= 500 || response.status === 429)
      throw new BadGatewayException();
    const result = response.ok && (await response.json().catch(() => null));
    if (result?.code !== 0) return;
    return result;
  }
  async function inspect() {
    const value = await call('list/?' + new URLSearchParams(params));
    const parsed = config.safeParse(value?.data);
    // A business error or a different app's or event's settings can arrive
    // with HTTP 200. Neither verifies a change to this subscription.
    if (
      !parsed.success ||
      parsed.data.app_id !== app_id ||
      parsed.data.event_type !== event_type
    )
      throw new BadGatewayException();
    return parsed.data;
  }
  let observed = await inspect();
  // A failed or ambiguous lookup never licenses replacing an existing setting.
  const install =
    event_type !== 'DIRECT_MESSAGE' ||
    directMessagesAutomationsEnabledFor(TIKTOK_DIRECT_MESSAGE_PROVIDER);
  if (install && !observed.callback_url && !observed.item_list?.length) {
    const result = await call('update/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, callback_url }),
    });
    if (!result) return false;
    observed = await inspect();
  }
  return {
    appId: app_id,
    eventType: event_type,
    callbackUrl: observed.callback_url ?? '',
    coveredPosts: [...new Set(observed.item_list ?? [])].sort(),
    ready: observed.callback_url === callback_url,
  };
}
