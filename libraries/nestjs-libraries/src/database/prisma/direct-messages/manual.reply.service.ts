import { z } from 'zod';
import { applyReplyReview } from './reply.review.repository';
import {
  originalReply,
  pendingRetry,
  verifyRetry,
  type Retry,
} from './retry.repository';
import type { TemplateRef } from '@gitroom/helpers/utils/message.template';
import type { DirectMessageCapability } from '@prisma/client';
import { savedTemplate } from './template.repository';
import {
  matchesTemplate,
  templateEvent,
  readSnapshot,
} from './template.snapshot';
import { postSelection } from './archive.cursor';
import { sameChannelBinding } from './send.permission';
import { MediaThrottle } from '../../../integrations/social/media.throttle';
import {
  canQuoteMessage,
  replyFile,
} from '@gitroom/helpers/utils/direct-message.files';
import { Readable } from 'node:stream';
import { privateMediaStore } from '../../../upload/direct-message.storage';
import {
  startImageCheck,
  saveImageCheck,
  reserveDraft,
  completeDraft,
  currentDraft,
  claimDraft,
  releaseDraft,
  deferMedia,
  consumeDraft,
} from './manual.media.repository';
import { detectMediaType } from '../../../upload/custom.upload.validation';
import type { DirectConversation, Prisma } from '@prisma/client';
import type { Channel } from './direct-message.repository';
import { buffer } from 'node:stream/consumers';
import { parseManualIntent, sameIntent, reject } from './manual.intent';
import { requireViewer, type InboxViewer } from './viewer.access';
import { Injectable, NotFoundException, HttpException } from '@nestjs/common';
import { reactionIntent } from '../../../integrations/social/direct.reactions';
import { randomUUID } from 'node:crypto';
import { IntegrationService } from '../integrations/integration.service';
import { IntegrationManager } from '../../../integrations/integration.manager';
import type {
  ManualOutcome,
  SocialProvider,
} from '../../../integrations/social/social.integrations.interface';
import {
  DirectMessageRepository,
  messageDetail,
} from './direct-message.repository';
import {
  confirmationWaitMs,
  declineSendGrant,
  declineHumanAgent,
  sending,
  recheckCapability,
  lockIntent,
  findQuoteTarget,
  currentConversation,
  finishReply,
  sendCredential,
} from './manual.reply.repository';
import { replyPolicy } from './reply.policy';
import { publishInboxChange } from './inbox.events';

interface Destination extends InboxViewer {
  organizationId: string;
  integrationId: string;
  conversationId: string;
}

// This is a per-answer attestation. It cannot request a tag or turn
// any automated action (including a comment reply) into a manual one.
function manualPayload(body: unknown) {
  const { inquiryAnswer, ...content } = (body ?? {}) as Record<string, unknown>;
  return inquiryAnswer === true ? content : body;
}

function manualTag(
  body: unknown,
  policy: Awaited<ReturnType<typeof replyPolicy>>
) {
  if (policy.eligibility.source !== 'human_agent') return;
  if ((body as { inquiryAnswer?: unknown })?.inquiryAnswer !== true)
    reject('support_required', policy, 400);
  return 'HUMAN_AGENT' as const;
}

function requireImage(
  conversation: DirectConversation,
  policy: Awaited<ReturnType<typeof replyPolicy>>,
  checkId?: string
) {
  if (conversation.platform !== 'tiktok-business') return;
  const allowed =
    'imageAllowed' in policy.capabilities
      ? policy.capabilities.imageAllowed
      : null;
  if (allowed === false) reject('image_denied', policy, 403);
  if (!allowed || !checkId || conversation.imageCheckId !== checkId)
    reject('image_unknown', policy, 403);
}

@Injectable()
export class ManualReplyService {
  constructor(
    private repository: DirectMessageRepository,
    private integrations: IntegrationService,
    private manager: IntegrationManager
  ) {}

  private async authorize(
    tx: Prisma.TransactionClient,
    channel: Channel,
    target: Destination,
    recheck = false
  ) {
    const { organizationId, conversationId } = target;
    const cap = recheck
      ? await recheckCapability(tx, channel.directMessageCapability)
      : channel.directMessageCapability;
    const provider = this.manager.getSocialIntegration(
      channel.providerIdentifier
    );
    if (!cap || !provider?.sendDirectMessage) throw new NotFoundException();
    await requireViewer(this.repository, tx, organizationId, target);
    const access = this.integrations.directMessageAccess(channel, cap)?.status;
    if (!access) throw new NotFoundException();
    if (access !== 'ready') {
      const reason = access ?? 'unavailable';
      throw new HttpException(
        {
          policyVersion: String(cap.syncSeq),
          serverTime: new Date(),
          reason,
          eligibility: { allowed: false, reason, deadline: null },
        },
        403
      );
    }
    const conversation = await currentConversation(tx, cap, conversationId);
    const policy = await replyPolicy(tx, conversation, cap, provider);
    if (!policy.capabilities.send)
      reject(policy.eligibility.reason, policy, 403);
    return { conversation, policy, provider, cap };
  }

  private locked<T>(
    { organizationId, integrationId }: Destination,
    run: (tx: Prisma.TransactionClient, channel: Channel) => Promise<T>
  ) {
    if (!organizationId || !integrationId || typeof integrationId !== 'string')
      throw new NotFoundException();
    return this.repository.transaction(
      organizationId,
      integrationId,
      true,
      run
    );
  }

  async react(target: Destination, body: unknown) {
    const { conversationId } = target;
    const prepared = await this.locked(target, async (tx, channel) => {
      const { policy, cap, provider, conversation } = await this.authorize(
        tx,
        channel,
        target
      );
      const intent = reactionIntent.safeParse(body);
      if (!intent.success) reject('invalid_reaction', policy, 400);
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      if (!policy.capabilities.reactions) reject('unavailable', policy, 403);
      const { messageId, operation, emoji } = intent.data;
      const { targetId, message } = await this.repository.reactionTarget(
        tx,
        cap,
        conversationId,
        messageId
      );
      const active = message.reactions.some(
        (item) => item.actor === 'merchant' && item.emoji === emoji
      );
      if (active === (operation === 'add'))
        return { replay: { message, ...policy } };
      const { token } = await this.integrations.decryptTokens(
        await sendCredential(tx, cap)
      );
      if (!token) reject('missing_consent', policy, 403);
      const current = await this.authorize(tx, channel, target, true);
      if (!current.policy.eligibility.allowed)
        reject(current.policy.eligibility.reason, current.policy);
      if (!current.policy.capabilities.reactions)
        reject('unavailable', current.policy, 403);
      return {
        provider,
        generation: cap.archiveGeneration,
        messageId,
        policy: current.policy,
        item: {
          accountId: cap.internalId,
          recipientId: conversation.correspondentId,
          token,
          targetId,
          operation,
          emoji,
        },
      };
    });
    if (prepared.replay) return prepared.replay;
    const { item, messageId, provider, generation } = prepared;
    const sent = await provider.reactToDirectMessage(item).catch(() => false);
    if (!sent) reject('platform_rejected', prepared.policy, 502);
    const result = await this.locked(target, async (tx, channel) => {
      const { policy, cap } = await this.authorize(tx, channel, target);
      if (cap.archiveGeneration !== generation) throw new NotFoundException();
      const change = await this.repository.archive(tx, cap, {
        accountId: item.accountId,
        correspondentId: item.recipientId,
        actor: 'merchant',
        targetId: item.targetId,
        operation: item.operation,
        emoji: item.emoji,
        reference: item.emoji,
        occurredAt: prepared.policy.serverTime,
      });
      const { message, targetId } = await this.repository.reactionTarget(
        tx,
        cap,
        conversationId,
        messageId
      );
      if (targetId !== item.targetId) throw new NotFoundException();
      return { change, message, policy };
    });
    if (result.change) publishInboxChange(result.change);
    return { message: result.message, ...result.policy };
  }

  async upload(
    target: Destination,
    file?: { buffer: Buffer; mimetype: string }
  ) {
    const validated = await this.locked(target, async (tx, channel) => {
      const { conversation, policy } = await this.authorize(
        tx,
        channel,
        target
      );
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      if (!file?.buffer?.length) reject('invalid_file', policy, 400);
      const { buffer, mimetype } = file;
      const detected = await detectMediaType(buffer, async () => buffer);
      const result = replyFile(
        conversation.platform,
        mimetype,
        buffer.length,
        detected?.mime ?? ''
      );
      if ('error' in result) reject(result.error, policy, 400);
      return { result, platform: conversation.platform };
    });
    const check =
      validated.platform === 'tiktok-business'
        ? await this.probeImage(target)
        : undefined;
    const draft = await this.locked(target, async (tx, channel) => {
      const { conversation, policy, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      if (validated.platform !== conversation.platform)
        throw new NotFoundException();
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      if (check && cap.mediaBackoffUntil > policy.serverTime)
        reject('throttled', policy, 429);
      requireImage(conversation, policy, check?.checkId);
      return reserveDraft(tx, conversation, validated.result);
    });
    const store = privateMediaStore(draft.storageKey);
    try {
      await store.write(
        Readable.from(file.buffer),
        AbortSignal.timeout(120000)
      );
      await this.locked(target, async (tx, channel) => {
        const { conversation, policy } = await this.authorize(
          tx,
          channel,
          target
        );
        if (!policy.eligibility.allowed)
          reject(policy.eligibility.reason, policy);
        requireImage(conversation, policy, check?.checkId);
        await completeDraft(tx, conversation, draft);
      });
      const { id: uploadId, kind, mimeType, byteSize } = draft;
      return { uploadId, kind, mimeType, byteSize };
    } catch (error) {
      await store.remove().catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new HttpException({ reason: 'upload_failed' }, 503);
    }
  }

  private async fetchPosts(
    target: Destination,
    source: {
      cap: DirectMessageCapability;
      provider: SocialProvider;
      token: string;
    },
    cursor?: string
  ) {
    const { cap, provider, token } = source;
    if (!provider.listDirectMessagePosts) throw new NotFoundException();
    try {
      return await provider.listDirectMessagePosts(
        cap.internalId,
        token,
        cursor
      );
    } catch (error) {
      if (error instanceof MediaThrottle) {
        await this.locked(target, (tx) => deferMedia(tx, cap, error.until));
        throw new HttpException({ reason: 'throttled' }, 429);
      }
      throw new HttpException({ reason: 'post_unverified' }, 502);
    }
  }

  private async mediaToken(
    tx: Prisma.TransactionClient,
    cap: DirectMessageCapability,
    policy: Awaited<ReturnType<typeof replyPolicy>>
  ) {
    if (!policy.eligibility.allowed) reject(policy.eligibility.reason, policy);
    if (cap.mediaBackoffUntil > policy.serverTime)
      reject('throttled', policy, 429);
    const { token } = await this.integrations.decryptTokens(
      await sendCredential(tx, cap)
    );
    if (!token) reject('missing_consent', policy, 403);
    return token;
  }

  async ownPosts(target: Destination, cursor?: string) {
    const ready = await this.locked(target, async (tx, channel) => {
      const { provider, policy, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      const token = await this.mediaToken(tx, cap, policy);
      return { provider, cap, token };
    });
    const page = await this.fetchPosts(target, ready, cursor);
    return this.locked(target, async (tx, channel) => {
      const { cap, policy } = await this.authorize(tx, channel, target);
      if (!sameChannelBinding(ready.cap, cap)) throw new NotFoundException();
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      return {
        cursor: page.cursor,
        posts: page.posts.map((post) => ({
          ...post,
          selection: postSelection(cap, target.conversationId, post.id).encode(
            post.title
          ),
        })),
      };
    });
  }

  async imageCapability(target: Destination) {
    const result = await this.probeImage(target);
    return result.observation;
  }

  private async probeImage(target: Destination) {
    const ready = await this.locked(target, async (tx, channel) => {
      const { provider, conversation, policy, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      if (
        !provider.checkImageSend ||
        !('conversationType' in policy.capabilities)
      )
        throw new NotFoundException();
      const token = await this.mediaToken(tx, cap, policy);
      return {
        provider,
        cap,
        checkId: await startImageCheck(tx, conversation.id),
        item: {
          accountId: cap.internalId,
          token,
          recipientId: conversation.platformConversationId!,
          conversationType: policy.capabilities.conversationType,
        },
      };
    });
    let throttle: MediaThrottle | undefined;
    const allowed = await ready.provider
      .checkImageSend(ready.item)
      .catch((error: unknown) => {
        if (error instanceof MediaThrottle) throttle = error;
        return null;
      });
    const {
      checkId,
      item: { conversationType },
    } = ready;
    const saved = await this.locked(target, async (tx, channel) => {
      const { conversation, policy, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      if (throttle) await deferMedia(tx, ready.cap, throttle.until);
      if (
        cap.probeId !== ready.cap.probeId ||
        conversation.imageCheckId !== checkId ||
        conversation.platformConversationId !== ready.item.recipientId ||
        !('conversationType' in policy.capabilities) ||
        policy.capabilities.conversationType !== conversationType
      )
        reject('image_unknown', policy);
      const syncSeq = await this.repository.nextVersion(tx, cap);
      const observed = await saveImageCheck(
        tx,
        conversation.id,
        checkId,
        cap.probeId + ':' + conversationType,
        allowed,
        syncSeq
      );
      return {
        observation: { ...observed, conversationType },
        change: {
          integrationId: cap.integrationId,
          conversationId: conversation.id,
          version: String(syncSeq),
        },
      };
    });
    publishInboxChange(saved.change);
    return { ...saved, checkId };
  }

  async typing(target: Destination, body: unknown) {
    const active = (body as { active?: unknown })?.active;
    const prepared = await this.locked(target, async (tx, channel) => {
      const { provider, conversation, policy, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      if (typeof active !== 'boolean' || Object.keys(body).length !== 1)
        reject('invalid_message', policy, 400);
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      if (!policy.capabilities.typing) reject('unavailable', policy, 403);
      const { token } = await this.integrations.decryptTokens(
        await sendCredential(tx, cap)
      );
      if (!token) reject('missing_consent', policy, 403);
      const current = await this.authorize(tx, channel, target, true);
      if (!current.policy.eligibility.allowed)
        reject(current.policy.eligibility.reason, current.policy);
      if (!current.policy.capabilities.typing)
        reject('unavailable', current.policy, 403);
      return {
        provider,
        item: {
          active,
          token,
          accountId: cap.internalId,
          recipientId:
            conversation.platform === 'tiktok-business'
              ? conversation.platformConversationId!
              : conversation.correspondentId,
        },
      };
    });
    return {
      sent: await prepared.provider
        .setDirectMessageTyping(prepared.item)
        .catch(() => false),
    };
  }

  // Never persist a provider handle as a reusable credential. Every new attempt
  // obtains its own handle from a file that is still private and authorized.
  private async prepareMedia(
    target: Destination,
    body: unknown,
    retry?: Retry
  ) {
    if (!(body as { uploadId?: unknown })?.uploadId) return;
    const check = (claim = false, checkId?: string) =>
      this.locked(target, async (tx, channel) => {
        const { conversation, policy, provider, cap } = await this.authorize(
          tx,
          channel,
          target
        );
        const intent = parseManualIntent(
          manualPayload(body),
          policy,
          conversation.platform
        );
        const existing = await lockIntent(
          tx,
          target.organizationId,
          intent.clientIdempotencyKey
        );
        if (retry) {
          verifyRetry(existing, retry, policy);
          if (
            existing.conversationId !== conversation.id ||
            !sameIntent(existing, intent)
          )
            reject('key_conflict', policy);
        } else if (existing) return;
        if (!policy.eligibility.allowed)
          reject(policy.eligibility.reason, policy);
        if (cap.mediaBackoffUntil > policy.serverTime)
          reject('throttled', policy, 429);
        manualTag(body, policy);
        if (claim) requireImage(conversation, policy, checkId);
        if (!provider.uploadDirectMessageAttachment)
          reject('unsupported_file', policy, 400);
        const draft = await currentDraft(
          tx,
          conversation,
          intent.uploadId!,
          retry?.id
        );
        if (!draft && retry) reject('file_expired', policy);
        if (!draft) throw new NotFoundException();
        if (draft.dispatchUntil && draft.dispatchUntil > policy.serverTime)
          reject('sending', policy);
        const validation = replyFile(
          conversation.platform,
          draft.mimeType,
          draft.byteSize
        );
        if (validation.kind !== draft.kind) reject('invalid_file', policy, 400);
        return {
          draft,
          provider,
          cap,
          policy,
          credential: await sendCredential(tx, cap),
          lease: claim
            ? await claimDraft(
                tx,
                draft.id,
                new Date(Date.now() + 120000),
                retry?.id
              )
            : null,
        };
      });
    const source = await check();
    if (!source) return;
    const { draft } = source;
    const bytes = await privateMediaStore(draft.storageKey)
      .read(0, draft.byteSize)
      .then((source) => buffer(source))
      .catch(() => undefined);
    if (!bytes || bytes.length !== draft.byteSize)
      throw new NotFoundException();
    const detected = await detectMediaType(bytes, async () => bytes);
    if (
      replyFile(
        source.cap.providerIdentifier,
        draft.mimeType,
        bytes.length,
        detected?.mime ?? ''
      ).kind !== draft.kind
    )
      reject('file_mismatch', source.policy, 400);
    const image =
      source.cap.providerIdentifier === 'tiktok-business'
        ? await this.probeImage(target)
        : undefined;
    const ready = await check(true, image?.checkId);
    if (!ready) return;
    const lease = ready.lease.dispatchUntil;
    try {
      if (ready.draft.storageKey !== draft.storageKey)
        throw new NotFoundException();
      const { token } = await this.integrations.decryptTokens(ready.credential);
      if (!token) reject('missing_consent', ready.policy, 403);
      const id = await ready.provider
        .uploadDirectMessageAttachment({
          token,
          accountId: ready.cap.internalId,
          kind: draft.kind,
          file: new Blob([new Uint8Array(bytes)], { type: draft.mimeType }),
        })
        .catch(async (error: unknown) => {
          if (error instanceof MediaThrottle) {
            await this.locked(target, (tx) =>
              deferMedia(tx, ready.cap, error.until)
            );
            reject('throttled', ready.policy, 429);
          }
          reject('upload_failed', ready.policy, 502);
        });
      return {
        lease,
        checkId: image?.checkId,
        probeId: ready.cap.probeId,
        uploadId: draft.id,
        attachment: { type: draft.kind, payload: { attachment_id: id } },
      };
    } catch (error) {
      await this.locked(target, (tx) =>
        releaseDraft(tx, draft.id, lease, retry?.id)
      ).catch(() => {});
      throw error;
    }
  }

  private async retry(target: Destination, body: unknown) {
    if (!body || typeof body !== 'object' || !('retryMessageId' in body))
      return;
    return this.locked(target, async (tx, channel) => {
      const { conversation, policy } = await this.authorize(
        tx,
        channel,
        target
      );
      const payload = manualPayload(body) as Record<string, unknown>;
      const { retryMessageId, expectedAttempt } = payload;
      if (
        typeof retryMessageId !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(retryMessageId) ||
        typeof expectedAttempt !== 'number' ||
        !Number.isSafeInteger(expectedAttempt) ||
        expectedAttempt < 1 ||
        Object.keys(payload).length !== 2
      )
        reject('invalid_message', policy, 400);
      const retry = { id: retryMessageId, attempt: expectedAttempt };
      const item = await originalReply(tx, conversation, retry.id);
      verifyRetry(item, retry, policy);
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      manualTag(body, policy);
      const snapshot =
        item.type === 'template' &&
        readSnapshot(item.templateSnapshot, conversation.platform);
      if (item.type === 'template' && !snapshot)
        reject('template_changed', policy);
      return {
        ...retry,
        body: {
          clientIdempotencyKey: item.clientIdempotencyKey,
          ...(snapshot
            ? { template: { id: snapshot.id, revision: snapshot.revision } }
            : item.type === 'sharedPost'
            ? { ownPostId: item.ownPostId }
            : item.type === 'sticker'
            ? { stickerId: item.stickerId }
            : item.attachments.length
            ? { uploadId: item.attachments[0].id }
            : { text: item.text }),
          ...('inquiryAnswer' in body && { inquiryAnswer: true }),
        },
      };
    });
  }

  private prepare(
    target: Destination,
    body: unknown,
    media: Awaited<ReturnType<ManualReplyService['prepareMedia']>>,
    retry?: Retry,
    checked?: {
      cap: DirectMessageCapability;
      ref: TemplateRef;
      owned: boolean;
    }
  ) {
    const { organizationId, conversationId } = target;
    return this.locked(target, async (tx, channel) => {
      const { conversation, policy, provider, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      const intent = parseManualIntent(
        manualPayload(body),
        policy,
        conversation.platform
      );
      const existing = await lockIntent(
        tx,
        organizationId,
        intent.clientIdempotencyKey
      );
      if (retry) verifyRetry(existing, retry, policy);
      const reference =
        retry && existing?.replyToId
          ? { platformMessageId: existing.replyToId }
          : intent.quoteMessageId
          ? { id: intent.quoteMessageId }
          : undefined;
      let replyToId: string | undefined;
      if (reference) {
        const original = await findQuoteTarget(tx, conversation, reference);
        if (
          !intent.text ||
          !original?.platformMessageId ||
          !canQuoteMessage(conversation.platform, original.type)
        )
          reject('quote_unavailable', policy);
        replyToId = original.platformMessageId;
      }
      if (existing) {
        if (
          existing.conversationId !== conversationId ||
          !sameIntent(existing, intent, replyToId)
        )
          reject('key_conflict', policy);
        if (!retry)
          return {
            replay: { message: await messageDetail(tx, existing), ...policy },
          };
      }
      if (!policy.eligibility.allowed)
        reject(policy.eligibility.reason, policy);
      manualTag(body, policy);
      const { token } = await this.integrations.decryptTokens(
        await sendCredential(tx, cap)
      );
      if (!token) reject('missing_consent', policy, 403);
      if (cap.mediaBackoffUntil > policy.serverTime)
        reject('throttled', policy, 429);
      const draft =
        intent.uploadId &&
        (await currentDraft(tx, conversation, intent.uploadId, retry?.id));
      if (
        intent.uploadId &&
        (!draft ||
          media?.uploadId !== intent.uploadId ||
          media.probeId !== cap.probeId ||
          +draft.dispatchUntil !== +media.lease ||
          media.lease <= policy.serverTime ||
          replyFile(conversation.platform, draft.mimeType, draft.byteSize)
            .kind !== draft.kind)
      )
        throw new NotFoundException();
      if (intent.uploadId) requireImage(conversation, policy, media?.checkId);
      // Verify the signed list result locally. Retries already reference the
      // original, authorized message and reuse its archived card.
      let postTitle: string | undefined;
      if (intent.ownPostId && !retry) {
        try {
          postTitle = postSelection(
            cap,
            conversationId,
            intent.ownPostId
          ).decode(intent.postSelection);
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
        }
        if (!postTitle) reject('post_unverified', policy);
      }
      const snapshot = intent.template
        ? retry
          ? readSnapshot(existing.templateSnapshot, conversation.platform)
          : await savedTemplate(tx, cap, intent.template)
        : undefined;
      if (snapshot?.type === 'product') {
        if (!checked) return { catalog: { cap, provider, token, snapshot } };
        if (
          !sameChannelBinding(checked.cap, cap) ||
          !matchesTemplate(checked.ref, snapshot)
        )
          reject('template_changed', policy);
        if (!checked.owned) reject('product_unverified', policy);
      }
      const event = snapshot && templateEvent(snapshot);
      if (intent.template && !event) reject('template_changed', policy);
      const change = retry
        ? await pendingRetry(tx, this.repository, cap, conversationId, retry.id)
        : await this.repository.archive(
            tx,
            cap,
            {
              accountId: cap.internalId,
              correspondentId: conversation.correspondentId,
              eventKey: 'manual:' + randomUUID(),
              occurredAt: policy.serverTime,
              type:
                media?.attachment.type ??
                (intent.stickerId ? 'sticker' : 'text'),
              direction: 'outbound',
              text: intent.text,
              replyToId,
              stickerId: intent.stickerId,
              ...(postTitle && {
                type: 'sharedPost' as const,
                display: {
                  cards: [{ kind: 'post' as const, title: postTitle }],
                },
              }),
              ...event,
            },
            {
              conversation,
              clientIdempotencyKey: intent.clientIdempotencyKey,
              ownPostId: intent.ownPostId,
              templateSnapshot: snapshot,
            }
          );
      if (!change) throw new NotFoundException();
      if (draft && retry)
        await releaseDraft(tx, draft.id, media.lease, retry.id);
      else if (draft) await consumeDraft(tx, change.messageId, draft);
      // A denial here rolls the pending row and projection back together.
      const current = await this.authorize(tx, channel, target, true);
      parseManualIntent(
        manualPayload(body),
        current.policy,
        current.conversation.platform
      );
      if (!current.policy.eligibility.allowed)
        reject(current.policy.eligibility.reason, current.policy);
      const slot =
        'quotaPhase' in current.policy && current.policy.quotaPhase
          ? {
              replyCycleAnchor: current.conversation.cycleAnchor!,
              replyPhase: current.policy.quotaPhase,
            }
          : undefined;
      const tag = manualTag(body, current.policy);
      const dispatchKey =
        conversation.platform === 'facebook' ? 'dm:' + randomUUID() : undefined;
      await sending(tx, change.messageId, tag, slot, dispatchKey);
      return {
        change,
        actionAt: conversation.latestActionAt,
        generation: cap.archiveGeneration,
        probeId: cap.probeId,
        provider,
        dispatch: {
          dispatchKey,
          tag,
          accountId: cap.internalId,
          recipientId:
            conversation.platform === 'tiktok-business'
              ? conversation.platformConversationId!
              : conversation.correspondentId,
          token,
          text: intent.text,
          replyToId,
          stickerId: intent.stickerId,
          ownPostId: intent.ownPostId,
          attachment: media?.attachment,
          template: snapshot,
        },
      };
    }).catch(async (error) => {
      if (media)
        await this.locked(target, (tx) =>
          releaseDraft(tx, media.uploadId, media.lease, retry?.id)
        ).catch(() => {});
      throw error;
    });
  }

  async review(target: Destination, messageId: string, body: unknown) {
    const confirmation = z
      .object({
        expectedAttempt: z.number().int().positive(),
        echoId: z.string().uuid().nullable(),
      })
      .strict();
    const result = await this.locked(target, async (tx, channel) => {
      const { conversation, policy, provider, cap } = await this.authorize(
        tx,
        channel,
        target
      );
      const tiktok = conversation.platform === 'tiktok-business';
      if (
        !tiktok &&
        !['instagram', 'instagram-standalone'].includes(conversation.platform)
      )
        throw new NotFoundException();
      const input = (
        tiktok
          ? confirmation.extend({ checkedTikTok: z.literal(true) })
          : confirmation.extend({ checkedInstagram: z.literal(true) })
      ).safeParse(body);
      if (!input.success) reject('invalid_message', policy, 400);
      const { expectedAttempt, echoId } = input.data;
      const item = await originalReply(tx, conversation, messageId);
      if (item.attempt !== expectedAttempt) reject('retry_unavailable', policy);
      if (item.reviewedAt && item.reviewedEchoId === echoId)
        return { message: await messageDetail(tx, item), policy };
      const review =
        'quotaPhase' in policy ? policy.tiktokReview : policy.instagramReview;
      if (
        !review ||
        review.messageId !== item.id ||
        policy.serverTime < review.availableAt ||
        (echoId
          ? !review.echoes.some((echo) => echo.id === echoId)
          : !review.canCloseUnconfirmed)
      )
        reject('retry_unavailable', policy);
      const saved = await applyReplyReview(
        tx,
        this.repository,
        cap,
        conversation,
        item.id,
        target,
        echoId
      );
      return {
        change: saved.change,
        message: await messageDetail(tx, saved.message),
        policy: await replyPolicy(tx, saved.conversation, cap, provider),
      };
    });
    if (result.change) publishInboxChange(result.change);
    return { message: result.message, ...result.policy };
  }

  async send(target: Destination, body: unknown) {
    const { organizationId, integrationId } = target;
    const retry = await this.retry(target, body);
    if (retry) body = retry.body;
    const media = await this.prepareMedia(target, body, retry);
    let prepared = await this.prepare(target, body, media, retry);
    if (prepared.catalog) {
      // Graph I/O runs outside all locks. Only the very same saved revision
      // and credential probe can use this result. Repeat every local check.
      const { provider, token, cap, snapshot } = prepared.catalog;
      const owned = await provider.ownsTemplateProducts?.(
        cap.internalId,
        token,
        snapshot.content.productIds
      );
      prepared = await this.prepare(target, body, media, retry, {
        cap,
        ref: snapshot,
        owned: !!owned,
      });
    }
    if (prepared.replay) return prepared.replay;
    if (prepared.catalog) throw new NotFoundException();
    publishInboxChange(prepared.change);
    const response = prepared.provider
      .sendDirectMessage(prepared.dispatch)
      .catch(
        (): ManualOutcome => ({
          state: 'sending',
          reason: 'confirmation_pending',
        })
      );
    const record = async (outcome: ManualOutcome) => {
      const result = await this.repository.transaction(
        organizationId,
        integrationId,
        true,
        async (tx, channel) => {
          const cap = channel.directMessageCapability;
          if (cap?.archiveGeneration !== prepared.generation)
            throw new NotFoundException();
          if (outcome.state === 'failed' && outcome.reason === 'throttled')
            await deferMedia(tx, cap, outcome.until);
          const current =
            outcome.state === 'failed' &&
            outcome.reason === 'human_agent_rejected' &&
            prepared.dispatch.tag === 'HUMAN_AGENT'
              ? await declineHumanAgent(tx, cap)
              : outcome.state === 'failed' &&
                outcome.reason === 'missing_consent'
              ? await declineSendGrant(tx, cap, prepared.probeId)
              : cap;
          const saved = await finishReply(
            tx,
            this.repository,
            cap,
            prepared.change.messageId,
            outcome,
            prepared.actionAt
          );
          return {
            ...saved,
            message: await messageDetail(tx, saved.message),
            policy: await replyPolicy(
              tx,
              saved.conversation,
              current,
              prepared.provider
            ),
          };
        }
      );
      if (
        outcome.state === 'failed' &&
        outcome.reason === 'human_agent_rejected'
      )
        console.warn('direct_messages.human_agent_rejected', { integrationId });
      publishInboxChange(result.change);
      return { message: result.message, ...result.policy };
    };

    // Bound the synchronous wait independently from the provider transport.
    // Never abort and issue a second Send. An authoritative late answer goes
    // through the same locked update and the original cycle reservation.
    let timer: ReturnType<typeof setTimeout>;
    const wait = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), confirmationWaitMs);
    });
    const outcome = await Promise.race([response, wait]);
    clearTimeout(timer);
    if (outcome) return record(outcome);
    try {
      return await record({ state: 'sending', reason: 'confirmation_pending' });
    } finally {
      void response
        .then(async (late) => {
          if (late.state !== 'sending') await record(late);
        })
        .catch(() =>
          console.warn('direct_messages.late_confirmation_failed', {
            integrationId,
          })
        );
    }
  }
}
