import { readSnapshot } from './template.snapshot';
import type {
  Template,
  TemplateRef,
} from '@gitroom/helpers/utils/message.template';
import type { Prisma, DirectMessageCapability } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

type Tx = Prisma.TransactionClient;
function scope({
  organizationId,
  integrationId,
  archiveGeneration,
}: DirectMessageCapability) {
  return { organizationId, integrationId, archiveGeneration };
}
const select = {
  id: true,
  revision: true,
  name: true,
  type: true,
  content: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function listTemplates(tx: Tx, cap: DirectMessageCapability) {
  return tx.directMessageTemplate.findMany({
    where: scope(cap),
    select,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

export async function loadTemplate(
  tx: Tx,
  cap: DirectMessageCapability,
  id: string
) {
  const saved = await tx.directMessageTemplate.findFirst({
    where: { ...scope(cap), id },
    select,
  });
  if (!saved) throw new NotFoundException();
  return saved;
}

// Reserve before storage I/O. An interrupted upload remains private and
// becomes eligible for cleanup after the transfer timeout.
export function reserveTemplateImage(
  tx: Tx,
  cap: DirectMessageCapability,
  extension: 'jpg' | 'png',
  byteSize: number
) {
  const id = randomUUID() + '.' + extension;
  return tx.directMessageTemplateImage.create({
    data: {
      id,
      storageKey: [cap.organizationId, cap.integrationId, 'templates', id].join(
        '/'
      ),
      byteSize,
      cleanupAt: new Date(Date.now() + 180_000),
    },
  });
}

export async function saveTemplate(
  tx: Tx,
  cap: DirectMessageCapability,
  draft: Template,
  id?: string,
  uploadId?: string
) {
  const previous = id ? await loadTemplate(tx, cap, id) : undefined;
  const imageUrl =
    draft.type === 'generic' ? draft.content.imageUrl : undefined;
  const keep =
    !!imageUrl &&
    previous?.type === 'generic' &&
    (previous.content as { imageUrl?: string }).imageUrl === imageUrl;
  // Never adopt a managed link pasted from a different template or draft.
  if (
    imageUrl &&
    !keep &&
    !uploadId &&
    new URL(imageUrl).pathname.includes(
      '/public/direct-messages/template-images/'
    )
  )
    throw new BadRequestException();

  const saved = id
    ? await tx.directMessageTemplate.update({
        where: { ...scope(cap), id },
        data: { ...draft, revision: randomUUID() },
        select,
      })
    : await tx.directMessageTemplate.create({
        data: {
          ...scope(cap),
          name: draft.name,
          type: draft.type,
          content: draft.content,
        },
        select,
      });
  let obsolete: string | undefined;
  if (id && !keep) {
    const old = await tx.directMessageTemplateImage.findUnique({
      where: { templateId: id },
    });
    if (old) {
      obsolete = old.id;
      await tx.directMessageTemplateImage.update({
        where: { id: old.id },
        data: { templateId: null },
      });
    }
  }
  if (uploadId) {
    const claimed = await tx.directMessageTemplateImage.updateMany({
      where: { id: uploadId, templateId: null, cleanupAt: { gt: new Date() } },
      data: { templateId: saved.id, cleanupAt: new Date() },
    });
    if (!claimed.count) throw new BadRequestException();
  }
  return { saved, obsolete };
}

export async function removeTemplate(
  tx: Tx,
  cap: DirectMessageCapability,
  id: string
) {
  const row = await tx.directMessageTemplate.findFirst({
    where: { ...scope(cap), id },
    select: { image: { select: { id: true } } },
  });
  if (!row) throw new NotFoundException();
  await tx.directMessageTemplate.delete({ where: { ...scope(cap), id } });
  return row.image?.id;
}

export async function savedTemplate(
  tx: Tx,
  cap: DirectMessageCapability,
  ref: TemplateRef
) {
  const row = await tx.directMessageTemplate.findFirst({
    where: { ...scope(cap), ...ref },
    select,
  });
  return row && readSnapshot(row, cap.providerIdentifier);
}
