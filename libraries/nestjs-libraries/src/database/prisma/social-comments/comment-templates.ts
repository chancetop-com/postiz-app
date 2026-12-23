import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CommentChannel } from './social-comment.repository';

export type TemplateRequest =
  | { type: 'list' }
  | { type: 'get'; id: string }
  | { type: 'remove'; id: string }
  | { type: 'save'; id?: string; data: { title: string; body: string } };

// Called under the binding lock after the viewer's membership check.
export async function commentTemplates(
  tx: Prisma.TransactionClient,
  channel: CommentChannel,
  userId: string,
  request: TemplateRequest
) {
  const integrationId = channel.id;
  const scope = {
    integrationId,
    internalId: channel.internalId,
    providerIdentifier: channel.providerIdentifier,
  };
  const select = { id: true, title: true, body: true };
  if (request.type === 'list')
    return tx.socialCommentTemplate.findMany({
      where: scope,
      select,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    });
  if (request.type === 'save' && !request.id) {
    return tx.socialCommentTemplate.create({
      data: { ...scope, ...request.data, updatedBy: userId },
      select,
    });
  }
  const where = { ...scope, id: request.id };
  const current = await tx.socialCommentTemplate.findFirst({
    where,
    select,
  });
  if (!current) throw new NotFoundException();
  if (request.type === 'get') return current;
  if (request.type === 'remove') {
    await tx.socialCommentTemplate.delete({ where });
    return;
  }
  return tx.socialCommentTemplate.update({
    where,
    data: { ...request.data, updatedBy: userId },
    select,
  });
}
