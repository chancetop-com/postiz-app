import { BadRequestException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CommentChannel } from './social-comment.repository';

// A continuation refers to an edge observed through this exact binding. Do not
// accept arbitrary object IDs, follow Graph URLs, or retain an on-demand copy.
export function commentCursor<T>(channel: CommentChannel, resource: string) {
  const signature = (value: string) =>
    createHmac('sha256', process.env.JWT_SECRET!)
      .update(
        JSON.stringify([
          'social-comments',
          channel.organizationId,
          channel.id,
          channel.providerIdentifier,
          channel.internalId,
          channel.credentialRevision,
          resource,
          value,
        ])
      )
      .digest('base64url');

  return {
    encode(position: T) {
      const value = Buffer.from(JSON.stringify(position)).toString('base64url');
      return value + '.' + signature(value);
    },
    decode(cursor: string): T {
      if (typeof cursor !== 'string' || cursor.length > 8192)
        throw new BadRequestException();
      const [value, mac, extra] = cursor.split('.');
      const expected = Buffer.from(signature(value));
      if (
        !mac ||
        extra !== undefined ||
        Buffer.byteLength(mac) !== expected.length ||
        !timingSafeEqual(Buffer.from(mac), expected)
      )
        throw new BadRequestException();
      return JSON.parse(Buffer.from(value, 'base64url').toString());
    },
  };
}
