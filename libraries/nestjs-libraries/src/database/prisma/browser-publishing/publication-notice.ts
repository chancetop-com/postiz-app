import type { Prisma } from '@prisma/client';
import { browserIntegrationName } from '@gitroom/helpers/utils/browser-publishing';
import { browserReasonMessage } from './occurrence';

type Channel = {
  id: string;
  name: string;
  providerIdentifier: string;
  picture: string | null;
  type: string;
};

type Publication = {
  workflowId: string;
  organizationId: string;
  postId: string;
  channel: Channel & { browserBinding?: { name: string } | null };
  content: string;
  dueAt: Date;
  outcome: 'published' | 'failed' | 'timed_out';
  reason?: string;
  url?: string;
};

export type BrowserPublicationNotice = {
  subject: string;
  message: string;
  type: 'success' | 'fail' | 'info';
  webhookPost?: {
    id: string;
    content: string;
    publishDate: string;
    releaseURL: string;
    state: 'PUBLISHED';
    integration: Channel;
  };
};

function platformLink(url?: string) {
  if (!url) return;
  try {
    const target = new URL(url);
    if (
      ['http:', 'https:'].includes(target.protocol) &&
      !target.username &&
      !target.password
    )
      return target.href;
  } catch {
    // A receipt without a usable public link still confirms publication.
  }
}

export async function recordPublicationNotices(
  tx: Prisma.TransactionClient,
  events: Publication[]
) {
  if (!events.length) return;
  const notices = events.map((event) => {
    const { id, providerIdentifier, picture, type } = event.channel;
    const channel = {
      id,
      name: browserIntegrationName(event.channel),
      providerIdentifier,
      picture,
      type,
    };
    const success = event.outcome === 'published';
    const subject = success
      ? 'Your post has been published on ' + channel.name
      : "We couldn't publish your post on " + channel.name;
    const original = success ? platformLink(event.url) : undefined;
    const link =
      original ||
      (process.env.FRONTEND_URL || '').replace(/\/$/, '') +
        '/p/' +
        encodeURIComponent(event.postId);
    const reason = browserReasonMessage(event.reason || null);
    const message = success
      ? subject + (original ? ' at ' : '. Open the Postiz preview at ') + link
      : [subject + '.', reason, link].filter(Boolean).join(' ');
    const payload: BrowserPublicationNotice = {
      subject,
      message,
      type: success ? 'success' : 'fail',
      ...(success && {
        webhookPost: {
          id: event.postId,
          content: event.content,
          state: 'PUBLISHED' as const,
          publishDate: event.dueAt.toISOString(),
          releaseURL: link,
          integration: channel,
        },
      }),
    };
    return {
      inbox: { organizationId: event.organizationId, content: message, link },
      delivery: {
        workflowId: event.workflowId,
        organizationId: event.organizationId,
        payload,
      },
    };
  });
  await tx.notifications.createMany({
    data: notices.map((notice) => notice.inbox),
  });
  await tx.browserPublicationDelivery.createMany({
    data: notices.map((notice) => notice.delivery),
  });
}
