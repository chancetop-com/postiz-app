import {
  commentUploadStore,
  privateMediaStore,
  templateImageStore,
} from '../../../upload/direct-message.storage';
import { Injectable, Logger } from '@nestjs/common';
import { TemporalService } from 'nestjs-temporal-core';
import {
  directMessagesEnabled,
  directMessagesEnabledFor,
  directMessagesProviders,
} from '@gitroom/helpers/utils/automations.enabled';
import { DirectMessageMediaRepository } from './media.repository';

@Injectable()
export class DirectMessageMediaDispatch {
  constructor(
    private repository: DirectMessageMediaRepository,
    private temporal: TemporalService
  ) {}

  async start(attachmentId: string, provider: string) {
    if (!directMessagesEnabledFor(provider)) return;
    try {
      await this.temporal.client
        .getRawClient()
        .workflow.start('directMessageMediaWorkflow', {
          workflowId: 'direct_message_media_' + attachmentId,
          taskQueue: 'main',
          args: [{ attachmentId }],
        });
      await this.repository.acknowledge(attachmentId);
    } catch {
      Logger.warn({
        operation: 'directMessageMediaDispatch',
        correlationId: attachmentId,
        outcome: 'retry',
      });
    }
  }

  async removeStories(messageId?: string) {
    for (const { id, storageKey } of await this.repository.storyFiles(
      messageId
    )) {
      try {
        if (storageKey) await privateMediaStore(storageKey).remove();
        await this.repository.clearStory(id);
      } catch {
        Logger.warn({
          operation: 'directMessageStoryCleanup',
          correlationId: id,
          outcome: 'retry',
        });
      }
    }
  }

  // The nullable FK also handles channel deletion and integration cascades.
  // Keep failed removals for the next recovery sweep.
  async removeTemplateImages(imageId?: string) {
    for (const {
      id,
      storageKey,
    } of await this.repository.detachedTemplateImages(imageId)) {
      try {
        await templateImageStore(storageKey).remove();
        await this.repository.clearTemplateImage(id);
      } catch {
        if (!imageId) await this.repository.deferTemplateImage(id);
        Logger.warn({
          operation: 'directMessageTemplateImageCleanup',
          outcome: 'retry',
        });
      }
    }
  }

  async recover() {
    await this.removeStories();
    await this.removeTemplateImages();
    for (const { id, storageKey } of await this.repository.abandonedDrafts()) {
      try {
        await privateMediaStore(storageKey).remove();
        await this.repository.clearDraft(id);
      } catch {
        Logger.warn({
          operation: 'directMessageDraftCleanup',
          correlationId: id,
          outcome: 'retry',
        });
      }
    }
    for (const upload of await this.repository.expiredCommentUploads()) {
      try {
        await commentUploadStore(upload).remove();
        await this.repository.clearCommentUpload(upload.id);
      } catch {
        Logger.warn({
          operation: 'commentUploadCleanup',
          correlationId: upload.id,
          outcome: 'retry',
        });
      }
    }
    if (!directMessagesEnabled()) return;
    const items = await this.repository.claim(directMessagesProviders());
    await Promise.all(
      items.map(({ id, platform }) => this.start(id, platform))
    );
  }
}
