import { NotFoundException } from '@nestjs/common';
import type { DirectMessageCapability } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ConversationQuery {
  cursor?: string;
  keyword?: string;
  unreadOnly?: string;
  tag?: string;
  folder?: string;
}

export interface HistoryQuery {
  before?: string;
  after?: string;
}

// Sign the boundary values, not a reference to the boundary row. That row
// may already have moved to the top when the next request arrives.
function token<T>(scope: DirectMessageCapability, view: string[]) {
  const {
    organizationId,
    integrationId,
    archiveGeneration,
    minimumChangeCursor,
  } = scope;
  const signature = (value: string) =>
    createHmac('sha256', process.env.JWT_SECRET!)
      .update(
        JSON.stringify([
          'dm-archive',
          organizationId,
          integrationId,
          archiveGeneration,
          String(minimumChangeCursor),
          view,
          value,
        ])
      )
      .digest('base64url');
  return {
    encode(boundary: T) {
      const value = Buffer.from(JSON.stringify(boundary)).toString('base64url');
      return value + '.' + signature(value);
    },
    decode(cursor?: string) {
      if (cursor === undefined) return;
      if (typeof cursor !== 'string' || cursor.length > 1024)
        throw new NotFoundException();
      const [value, mac, extra] = cursor.split('.');
      const expected = Buffer.from(signature(value));
      if (
        !mac ||
        extra !== undefined ||
        Buffer.byteLength(mac) !== expected.length ||
        !timingSafeEqual(Buffer.from(mac), expected)
      )
        throw new NotFoundException();
      return JSON.parse(Buffer.from(value, 'base64url').toString()) as T;
    },
  };
}

// A picker row belongs to a specific conversation and account binding.
// Keep the caption authenticated, without persisting a list of TikTok posts.
export function postSelection(
  scope: DirectMessageCapability,
  conversationId: string,
  postId: string
) {
  return token<string>(scope, [
    'tiktok-post',
    scope.internalId,
    scope.probeId,
    scope.credentialRevision ?? '',
    conversationId,
    postId,
  ]);
}

export function archiveCursor(scope: DirectMessageCapability, view: string[]) {
  const cursor = token<[Date, string]>(scope, view);
  return {
    encode: (at: Date, id: string) => cursor.encode([at, id]),
    decode(value?: string) {
      const position = cursor.decode(value);
      if (position) return { at: new Date(position[0]), id: position[1] };
    },
  };
}

export interface ChangesQuery extends ConversationQuery {
  sinceVersion: string;
  checkpoint?: string;
  conversationId?: string;
}

export function checkpoint(
  scope: DirectMessageCapability,
  query: ConversationQuery & { conversationId?: string }
) {
  return token<string>(scope, [
    'checkpoint',
    query.keyword,
    query.tag,
    query.folder,
    query.unreadOnly,
    query.conversationId,
  ]);
}

export function changeWindow(
  scope: DirectMessageCapability,
  query: ChangesQuery
) {
  const { sinceVersion, keyword, tag, folder, unreadOnly, conversationId } =
    query;
  if (
    typeof sinceVersion !== 'string' ||
    !/^(0|[1-9]\d{0,18})$/.test(sinceVersion)
  )
    return;
  const cursor = token<{ through: string; version: string; id: string }>(
    scope,
    ['changes', sinceVersion, keyword, tag, folder, unreadOnly, conversationId]
  );
  const resume = checkpoint(scope, query);
  let position: ReturnType<typeof cursor.decode>;
  try {
    if (
      query.checkpoint !== undefined &&
      resume.decode(query.checkpoint) !== sinceVersion
    )
      return;
    position = cursor.decode(query.cursor);
  } catch (error) {
    if (error instanceof NotFoundException) return;
    throw error;
  }
  // Freeze the upper bound for all pages so ongoing writes cannot keep
  // extending a catch-up. headVersion signals a subsequent pass. Beyond
  // 10,000 sequence steps, bound recovery work by requesting a new baseline.
  const through = position ? BigInt(position.through) : scope.syncSeq;
  const since = BigInt(sinceVersion);
  if (
    through - since > 10000n ||
    since > through ||
    through > scope.syncSeq ||
    since < scope.minimumChangeCursor
  )
    return;
  const version = String(through);
  const where = position
    ? {
        syncSeq: { lte: through },
        OR: [
          { syncSeq: { gt: BigInt(position.version) } },
          { syncSeq: BigInt(position.version), id: { gt: position.id } },
        ],
      }
    : { syncSeq: { gt: since, lte: through } };
  return {
    where,
    through,
    page(rows: { id: string; syncSeq: bigint }[]) {
      const more = rows.length > 50;
      if (more) rows.pop();
      const last = rows[rows.length - 1];
      return {
        version,
        checkpoint: resume.encode(version),
        headVersion: String(scope.syncSeq),
        cursor: more
          ? cursor.encode({
              through: version,
              version: String(last.syncSeq),
              id: last.id,
            })
          : null,
      };
    },
  };
}
