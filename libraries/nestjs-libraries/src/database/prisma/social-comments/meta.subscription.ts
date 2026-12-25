import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import type { CommentChannel } from './social-comment.repository';

class SubscriptionDenied extends Error {}

// A failed probe cannot establish that a subscription was removed. Only an
// explicit denial can switch an otherwise authorized channel to on-demand.
export async function subscribeMetaComments(
  channel: CommentChannel,
  current: () => Promise<boolean>,
  app: string,
  field: 'feed' | 'mention' | 'comments' | 'mentions'
) {
  const page = channel.providerIdentifier === 'facebook';
  const linkedInstagram = channel.providerIdentifier === 'instagram';
  const standalone = channel.providerIdentifier === 'instagram-standalone';
  // Linked Instagram checks the app's instagram object fields above, while the
  // Page's /me/subscribed_apps edge only accepts Page fields (match subscribeToAutomations).
  const accountField = linkedInstagram ? 'feed' : field;
  const token = linkedInstagram ? channel.token.split('___')[0] : channel.token;
  if (!standalone) {
    if (!(await current())) throw new ForbiddenException();
    const appFields = await FacebookProvider.appSubscriptionFields(
      page ? 'page' : 'instagram',
      channel.commentFetch
    );
    if (!appFields) throw new BadGatewayException();
    if (!appFields.includes(field)) return false;
  }
  try {
    const fields = await FacebookProvider.metaSubscribe(
      async (input, options) => {
        if (!(await current())) throw new ForbiddenException();
        const url = new URL(input);
        url.searchParams.delete('access_token');
        const response = await channel.commentFetch(url, {
          ...options,
          redirect: 'error',
          headers: { Authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(5000),
        });
        if (response.ok) return response;
        const { error } = await response.json().catch(() => ({}));
        if (
          error?.is_transient ||
          response.status >= 500 ||
          response.status === 429
        )
          throw new BadGatewayException();
        if (error?.code === 190)
          throw new ConflictException({ reason: 'expired' });
        if ([10, 200].includes(error?.code) || (page && error?.code === 283)) {
          if (
            !page &&
            /\binstagram_business_(basic|manage_comments)\b/.test(error.message)
          )
            throw new ConflictException({ reason: 'missing_consent' });
          throw new SubscriptionDenied();
        }
        throw new BadGatewayException();
      },
      standalone ? 'graph.instagram.com' : 'graph.facebook.com',
      token,
      app,
      [accountField]
    );
    return fields.includes(accountField);
  } catch (error) {
    if (error instanceof SubscriptionDenied) return false;
    throw error;
  }
}
