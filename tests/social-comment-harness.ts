import { NotificationsController } from '@gitroom/backend/api/routes/notifications.controller';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { PrivateReplyService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/private-reply.service';
import { SocialMentionRepository } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-mention.repository';
import { SocialMentionService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-mention.service';
import type { ModuleMetadata } from '@nestjs/common';
import { SocialCommentImportRepository } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment-import.repository';
import { SocialCommentImportService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment-import.service';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import { DirectMessageDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.repository';
import { DirectMessagePrivacyController } from '@gitroom/backend/api/routes/direct-message-privacy.controller';
import { CommentEvents } from '@gitroom/nestjs-libraries/database/prisma/social-comments/comment.events';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { SocialCommentsController } from '@gitroom/backend/api/routes/social-comments.controller';
import { SocialCommentService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.service';
import { SocialCommentRepository } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.repository';
import { vi } from 'vitest';
import { startInbox } from './direct-message-harness';

export async function startComments(extra: ModuleMetadata = {}) {
  vi.stubEnv('ENCRYPTION_PROVIDER', 'local');
  vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 3).toString('base64'));
  return startInbox({
    imports: extra.imports,
    controllers: [
      ...(extra.controllers ?? []),
      NotificationsController,
      SocialCommentsController,
      IntegrationsController,
      DirectMessagePrivacyController,
    ],
    providers: [
      ...(extra.providers ?? []),
      NotificationService,
      NotificationsRepository,
      SocialCommentImportActivity,
      CommentEvents,
      DirectMessageDeletionRepository,
      DirectMessageDeletionService,
      SocialCommentImportRepository,
      SocialCommentImportService,
      SocialMentionRepository,
      SocialMentionService,
      PrivateReplyService,
      SocialCommentService,
      SocialCommentRepository,
      ConnectLinkRepository,
    ],
  });
}

// Simulate the explicit connection/maintenance check after a fixture
// changes its grants or webhook configuration between inbox visits.
export async function verifyMentions(
  inbox: Awaited<ReturnType<typeof startComments>>,
  shop: { id: string; member: { id: string }; organization: { id: string } }
) {
  const channel = await inbox.app.get(SocialCommentRepository).channel(
    {
      integrationId: shop.id,
      organizationId: shop.organization.id,
      userId: shop.member.id,
    },
    'mentions'
  );
  return inbox.app.get(SocialMentionService).connected(channel);
}

export async function instagram(
  inbox: Awaited<ReturnType<typeof startComments>>,
  account = '4521'
) {
  const shop = await inbox.workspace();
  const id = await shop.channel(account, 'instagram-standalone');
  await inbox.db.integration.update({
    where: { id },
    data: {
      scopes: JSON.stringify([
        'instagram_business_basic',
        'instagram_business_manage_comments',
      ]),
    },
  });
  return { ...shop, id, path: '/social-comments/' + id + '/' };
}

export function subscriptionDenied() {
  return Response.json({ error: { code: 200 } }, { status: 403 });
}

// The application requests in startInbox retain the native loopback fetch.
export function graph(respond: (url: URL) => unknown = () => undefined) {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (
      url.origin !== 'https://graph.instagram.com' ||
      new Headers(init?.headers).get('authorization') !==
        'Bearer synthetic-token'
    )
      throw new Error('Unexpected service or credential');
    requests.push(url);
    const value = await respond(url);
    if (value instanceof Response) return value;
    if (value !== undefined) return Response.json(value);
    if (url.pathname.endsWith('/me'))
      return Response.json({ user_id: '4521', id: '4521' });
    throw new Error('Unexpected Instagram request ' + url.pathname);
  });
  return requests;
}

// Several suites share one disposable database. They can have more than a
// dispatcher page of outstanding imports, even with a single Vitest worker.
export async function commentJobs(
  worker: SocialCommentImportActivity,
  group?: string[],
  lookupsOnly = false
) {
  const jobs = [];
  let cursor: string | null = null;
  for (;;) {
    const page = await worker.pendingSocialComments(cursor, group, lookupsOnly);
    jobs.push(...page);
    if (page.length < 50) return jobs;
    cursor = page[page.length - 1].integrationId;
  }
}

export async function scheduleComments(worker: SocialCommentImportActivity) {
  while (await worker.scheduleSocialComments()) {
    // Continue until the dispatcher's next batch is empty.
  }
}
