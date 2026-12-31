import { declineSendGrant } from '../direct-messages/manual.reply.repository';
import { CommentLimited } from './comment-limits';
import { commentAccessDenied, InaccessibleObject } from './provider';
import type { CommentCapabilities } from '@gitroom/helpers/utils/social-comments';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { z } from 'zod';
import { tiktokPrivateConsent } from '../../../integrations/social/tiktok.messaging';
import { sendTikTokCommentReply } from '../../../integrations/social/tiktok.reply';
import { replyTextLimit } from '@gitroom/helpers/utils/direct-message.files';
import {
  directMessagesAutomationsEnabled,
  directMessagesAutomationsEnabledFor,
  TIKTOK_DIRECT_MESSAGE_PROVIDER,
  tiktokCommentToMessageEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { IntegrationManager } from '../../../integrations/integration.manager';
import {
  FacebookProvider,
  META_GRAPH_API_VERSION,
} from '../../../integrations/social/facebook.provider';
import { IntegrationService } from '../integrations/integration.service';
import { DirectMessageRepository } from '../direct-messages/direct-message.repository';
import { DirectMessageService } from '../direct-messages/direct-message.service';
import {
  requireViewer,
  type InboxViewer,
} from '../direct-messages/viewer.access';
import { canSend } from '../direct-messages/send.permission';
import {
  SocialCommentRepository,
  type CommentViewer,
} from './social-comment.repository';
import { probeProviderCapabilities, providers } from './social-comment.service';
import { commentCursor } from './cursor';
import {
  privateWindow,
  privateAttempt,
  privateReceipt,
  type PrivateTarget,
} from './private-reply.repository';

const check = z
  .object({
    target: z.string(),
    postId: z.string().min(1).max(512),
  })
  .strict();
const request = z.union([
  check,
  check.extend({ verify: z.string().uuid() }),
  check.extend({
    key: z.string().uuid(),
    text: z.string().trim().min(1).max(12000),
  }),
]);

@Injectable()
export class PrivateReplyService {
  constructor(
    private comments: SocialCommentRepository,
    private inbox: DirectMessageRepository,
    private messages: DirectMessageService,
    private integrations: IntegrationService,
    private manager: IntegrationManager
  ) {}

  async send(viewer: CommentViewer & Partial<InboxViewer>, input: unknown) {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new BadRequestException();
    const { organizationId, integrationId, userId, subject } = viewer;
    if (!subject?.id || !directMessagesAutomationsEnabled())
      throw new ForbiddenException();
    const channel = await this.comments.channel(viewer);
    const login = channel.providerIdentifier;
    if (!directMessagesAutomationsEnabledFor(login))
      throw new ForbiddenException();
    const provider = providers.get(login);
    const target = commentCursor<PrivateTarget>(
      channel,
      'private-reply'
    ).decode(parsed.data.target);
    const tiktok = login === TIKTOK_DIRECT_MESSAGE_PROVIDER;
    const validId = tiktok
      ? (id: string) => /^[1-9][0-9]{0,19}$/.test(id)
      : FacebookProvider.isMetaId;
    if (!provider || !validId(target.id) || !validId(parsed.data.postId))
      throw new BadRequestException();
    if (tiktok && !tiktokCommentToMessageEnabled())
      return { status: 'restricted' };
    const verify =
      'key' in parsed.data
        ? parsed.data.key
        : 'verify' in parsed.data
        ? parsed.data.verify
        : undefined;
    const inspect = (key?: string) =>
      this.inbox.transaction(
        organizationId,
        integrationId,
        !!key,
        async (tx, current) => {
          await requireViewer(this.inbox, tx, organizationId, {
            userId,
            subject,
          });
          if (
            current.internalId !== channel.internalId ||
            current.providerIdentifier !== login ||
            current.credentialRevision !== channel.credentialRevision ||
            current.scopes !== channel.scopes ||
            current.disabled ||
            current.inBetweenSteps
          )
            throw new ForbiddenException();
          const grant = current.directMessageCapability;
          const ready =
            grant &&
            (!tiktok || tiktokPrivateConsent(current.scopes)) &&
            this.integrations.directMessageAccess(current, grant)?.status ===
              'ready' &&
            canSend(grant, this.manager.getSocialIntegration(login));
          const result = await privateAttempt(
            tx,
            channel,
            target,
            userId,
            ready ? grant.archiveGeneration : undefined,
            key,
            verify
          );
          if (result.status === 'reserved' && grant)
            return { ...result, grant };
          return result;
        },
        tiktok ? 'comment-private-reply' : undefined
      );
    const before = await inspect();
    if (
      !('text' in parsed.data) ||
      (before.status !== 'ready' && before.status !== 'failed')
    )
      return before;
    const { postId, text, key } = parsed.data;
    if (
      [...text].length >
      (login.startsWith('instagram') ? 1000 : replyTextLimit(login))
    )
      throw new BadRequestException();
    // Capture the generation before probing. A confirmed comment denial
    // applies to this binding only, independently of messaging consent.
    const archive = await this.comments.currentArchive(channel);
    let access: CommentCapabilities;
    try {
      access = await probeProviderCapabilities(
        this.comments,
        provider,
        channel,
        'private'
      );
      if (!access.read) throw new ForbiddenException({ reason: access.reason });
    } catch (error) {
      if (archive && commentAccessDenied(error))
        await this.comments.revoke(archive, error);
      throw error;
    }
    if (access.actions?.privateReply !== 'allowed')
      return { status: 'missing_consent' };
    const original = await (async () => {
      const post = await provider.postDetail!(channel, postId);
      if (post.access === 'owner')
        return provider.privateTarget?.(channel, postId, target.id);
    })().catch(async (error) => {
      if (
        archive &&
        error instanceof InaccessibleObject &&
        (error.objectId === target.id || error.objectId === postId)
      ) {
        await this.comments.withdrawRestricted(archive, error.objectId);
      }
      if (
        !(error instanceof InaccessibleObject) &&
        !(error instanceof BadRequestException)
      )
        throw error;
    });
    if (!original || original.author?.id !== target.visitor || original.hidden)
      return { status: 'restricted' };
    const closed = privateWindow(login, original.publishedAt);
    if (closed) return { status: closed };
    const claim = await inspect(key);
    if (claim.status !== 'reserved') return claim;
    if (!('grant' in claim)) throw new ForbiddenException();
    if (tiktok) {
      const expired =
        privateWindow(login, target.publishedAt) ??
        privateWindow(login, original.publishedAt);
      if (expired || !tiktokCommentToMessageEnabled()) {
        await this.comments.finishPrivate(channel, claim.dispatchKey, {
          privateFailure: expired ?? 'disabled',
        });
        return { status: expired ?? 'restricted' };
      }
      const outcome = await sendTikTokCommentReply(
        channel,
        target.id,
        text
      ).catch((error) =>
        error instanceof CommentLimited
          ? { state: 'failed' as const, reason: 'throttled' as const }
          : undefined
      );
      // TikTok returns a message ID only. Wait for a signed outbound echo
      // with that ID before linking an actual conversation.
      if (outcome?.state === 'accepted') {
        await this.comments.finishPrivate(channel, claim.dispatchKey, {
          privateReceipt: privateReceipt(outcome.platformMessageId),
        });
      } else if (outcome?.state === 'failed') {
        if (outcome.reason === 'missing_consent')
          await this.inbox.transaction(
            organizationId,
            integrationId,
            true,
            (tx) => declineSendGrant(tx, claim.grant, claim.grant.probeId)
          );
        await this.comments.finishPrivate(channel, claim.dispatchKey, {
          privateFailure: outcome.reason,
        });
      }
      await this.comments.runChanged(integrationId, channel.internalId);
      return inspect();
    }
    const attemptedAt = new Date();
    const host =
      login === 'instagram-standalone'
        ? 'graph.instagram.com'
        : 'graph.facebook.com';
    const response = await channel
      .commentFetch(
        'https://' + host + '/' + META_GRAPH_API_VERSION + '/me/messages',
        {
          method: 'POST',
          redirect: 'error',
          headers: {
            Authorization: 'Bearer ' + channel.token.split('___')[0],
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { comment_id: target.id },
            message: {
              text,
              ...(login === 'facebook' && { metadata: claim.dispatchKey }),
            },
          }),
          signal: AbortSignal.timeout(30000),
        }
      )
      .catch(async (error) => {
        // Quota refusal is conclusive. A timeout, malformed response or
        // interrupted request leaves the dispatch reserved for reconciliation.
        if (error instanceof CommentLimited)
          await this.comments.finishPrivate(channel, claim.dispatchKey, {
            privateFailure: 'throttled',
          });
        return undefined;
      });
    if (!response) return inspect();
    const result = await response.json().catch(() => null);
    if (
      response.ok &&
      !result?.error &&
      typeof result?.message_id === 'string' &&
      result.message_id &&
      result.message_id !== 'sent' &&
      result.message_id.length <= 512 &&
      !result.message_id.includes('\0')
    ) {
      const recipient = FacebookProvider.isMetaId(result.recipient_id)
        ? String(result.recipient_id)
        : undefined;
      const saved = await this.comments.finishPrivate(
        channel,
        claim.dispatchKey,
        { privateReceipt: privateReceipt(result.message_id, recipient) }
      );
      if (saved && recipient)
        await this.messages.archive(claim.grant, {
          accountId: channel.internalId,
          correspondentId: recipient,
          platformMessageId: result.message_id,
          direction: 'outbound',
          occurredAt: attemptedAt,
          type: 'text',
          text,
        });
      await this.comments.runChanged(integrationId, channel.internalId);
    } else if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      result?.error &&
      !result.error.is_transient
    ) {
      if ([10, 190, 200].includes(result.error.code)) {
        await this.inbox.transaction(
          organizationId,
          integrationId,
          true,
          (tx) => declineSendGrant(tx, claim.grant, claim.grant.probeId)
        );
      }
      await this.comments.finishPrivate(channel, claim.dispatchKey, {
        privateFailure: 'rejected',
      });
      await this.comments.runChanged(integrationId, channel.internalId);
    }
    return inspect();
  }
}
