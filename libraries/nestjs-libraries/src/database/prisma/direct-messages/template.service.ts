import { canSend, sameChannelBinding } from './send.permission';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { DirectMessageCapability, Prisma } from '@prisma/client';
import {
  directMessagesAutomationsEnabledFor,
  isMetaDirectMessageProvider,
} from '@gitroom/helpers/utils/automations.enabled';
import { IntegrationService } from '../integrations/integration.service';
import { sendCredential } from './manual.reply.repository';
import { requireViewer, type InboxViewer } from './viewer.access';
import { DirectMessageRepository } from './direct-message.repository';
import { Readable } from 'node:stream';
import { templateImageStore } from '../../../upload/direct-message.storage';
import { detectMediaType } from '../../../upload/custom.upload.validation';
import { MAX_UPLOAD_IMAGE_BYTES } from '@gitroom/helpers/utils/media.upload';
import { DirectMessageMediaDispatch } from './media.dispatch';
import { DirectMessageMediaRepository } from './media.repository';
import {
  templateImageUrl,
  templateSchema,
  templateUploadSchema,
  type Template,
} from '@gitroom/helpers/utils/message.template';
import { DirectMessageService } from './direct-message.service';
import {
  loadTemplate,
  reserveTemplateImage,
  listTemplates,
  saveTemplate,
  removeTemplate,
} from './template.repository';

import { IntegrationManager } from '../../../integrations/integration.manager';

interface Target extends InboxViewer {
  org: string;
  channel: string;
}

@Injectable()
export class TemplateService {
  constructor(
    private repository: DirectMessageRepository,
    private messages: DirectMessageService,
    private manager: IntegrationManager,
    private integrations: IntegrationService,
    private media: DirectMessageMediaRepository,
    private dispatch: DirectMessageMediaDispatch
  ) {}

  private access<T>(
    { org, channel, userId, subject }: Target,
    write: boolean,
    run: (
      tx: Prisma.TransactionClient,
      cap: DirectMessageCapability
    ) => Promise<T>
  ) {
    return this.messages.authorized(org, channel, write, async (tx, cap) => {
      await requireViewer(this.repository, tx, org, { userId, subject });
      if (
        !directMessagesAutomationsEnabledFor(cap.providerIdentifier) ||
        !isMetaDirectMessageProvider(cap.providerIdentifier)
      )
        throw new ForbiddenException();
      const provider = this.manager.getSocialIntegration(
        cap.providerIdentifier
      );
      if (!canSend(cap, provider)) throw new ForbiddenException();
      return run(tx, cap);
    });
  }

  list(target: Target) {
    return this.access(target, false, listTemplates);
  }

  async image(id: string) {
    if (!/^[a-f0-9-]{36}\.(jpg|png)$/.test(id)) throw new NotFoundException();
    const image = await this.media.publishedTemplateImage(id);
    if (!image || !image.storageKey.endsWith('/' + id))
      throw new NotFoundException();
    return {
      body: await templateImageStore(image.storageKey).read(0, image.byteSize),
      size: image.byteSize,
      type: id.endsWith('.png') ? 'image/png' : 'image/jpeg',
    };
  }

  async save(
    target: Target,
    body: unknown,
    id?: string,
    file?: Express.Multer.File
  ) {
    const draft = (file ? templateUploadSchema : templateSchema).safeParse(
      body
    );
    if (!draft.success) throw new BadRequestException();
    const template = draft.data;
    const result = file
      ? await this.saveWithImage(target, template, file, id)
      : template.type === 'product'
      ? await this.saveProduct(target, template, id)
      : await this.access(target, true, (tx, cap) =>
          saveTemplate(tx, cap, template, id)
        );
    if (result.obsolete)
      await this.dispatch.removeTemplateImages(result.obsolete);
    return result.saved;
  }

  private async saveWithImage(
    target: Target,
    template: Template,
    file: Express.Multer.File,
    id?: string
  ) {
    if (
      template.type !== 'generic' ||
      template.content.imageUrl ||
      !file.buffer?.length ||
      file.buffer.length > MAX_UPLOAD_IMAGE_BYTES
    )
      throw new BadRequestException();
    const detected = await detectMediaType(
      file.buffer,
      async () => file.buffer
    ).catch(() => undefined);
    if (
      !detected ||
      detected.mime !== file.mimetype ||
      !['image/png', 'image/jpeg'].includes(detected.mime)
    )
      throw new BadRequestException();
    const extension = detected.mime === 'image/png' ? 'png' : 'jpg';
    const base = process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/+$/, '') || '';
    const { cap, previous, upload, imageUrl } = await this.access(
      target,
      true,
      async (tx, cap) => {
        const previous = id ? await loadTemplate(tx, cap, id) : null;
        const upload = await reserveTemplateImage(
          tx,
          cap,
          extension,
          file.buffer.length
        );
        const imageUrl =
          base + '/public/direct-messages/template-images/' + upload.id;
        if (!templateImageUrl.safeParse(imageUrl).success)
          throw new ServiceUnavailableException();
        return { cap, previous, upload, imageUrl };
      }
    );
    // Storage runs outside the channel transaction. Only a committed
    // attachment makes this opaque URL readable.
    await templateImageStore(upload.storageKey).write(
      Readable.from(file.buffer),
      AbortSignal.timeout(120000)
    );
    return this.access(target, true, async (tx, current) => {
      if (
        !sameChannelBinding(cap, current) ||
        (id &&
          (await loadTemplate(tx, current, id)).revision !== previous.revision)
      )
        throw new ForbiddenException();
      return saveTemplate(
        tx,
        current,
        { ...template, content: { ...template.content, imageUrl } },
        id,
        upload.id
      );
    });
  }

  private async saveProduct(
    target: Target,
    template: Extract<Template, { type?: 'product' }>,
    id?: string
  ) {
    // Check the catalog outside the transaction. Another request may
    // rotate the credential or edit the template during that I/O, so the
    // write must re-authorize and compare both revisions under its lock.
    const check = await this.access(target, false, async (tx, cap) => {
      if (cap.providerIdentifier !== 'facebook')
        throw new BadRequestException();
      const previous = id ? await loadTemplate(tx, cap, id) : null;
      const { token } = await this.integrations.decryptTokens(
        await sendCredential(tx, cap)
      );
      return { token, cap, previous };
    });
    const provider = this.manager.getSocialIntegration(
      check.cap.providerIdentifier
    );
    if (
      !check.token ||
      !(await provider.ownsTemplateProducts?.(
        check.cap.internalId,
        check.token,
        template.content.productIds
      ))
    )
      throw new BadRequestException({ reason: 'product_unverified' });
    return this.access(target, true, async (tx, cap) => {
      if (
        !sameChannelBinding(check.cap, cap) ||
        (id &&
          (await loadTemplate(tx, cap, id)).revision !==
            check.previous.revision)
      )
        throw new ForbiddenException();
      return saveTemplate(tx, cap, template, id);
    });
  }

  async remove(target: Target, id: string) {
    const imageId = await this.access(target, true, (tx, cap) =>
      removeTemplate(tx, cap, id)
    );
    if (imageId) await this.dispatch.removeTemplateImages(imageId);
  }
}
