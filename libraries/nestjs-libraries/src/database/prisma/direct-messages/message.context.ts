import type { DirectMessage, Prisma } from '@prisma/client';
import type {
  MessageContent,
  MessageDisplay,
} from '../../../integrations/social/direct-message-content';

// Webhooks and backfill can arrive in either order. Fill gaps only. A Story
// supersedes a regular quote and can never itself be a message recipient.
export function missingContext(row: DirectMessage, event: MessageContent) {
  const patch: Prisma.DirectMessageUpdateInput = {};
  if (event.storyId || event.storyUrl) {
    if (!row.storyId && event.storyId) patch.storyId = event.storyId;
    if (!row.storyUrl && event.storyUrl) patch.storyUrl = event.storyUrl;
    if (row.replyToId) patch.replyToId = null;
  } else if (
    !row.storyId &&
    !row.storyUrl &&
    !row.replyToId &&
    event.replyToId
  ) {
    patch.replyToId = event.replyToId;
  }
  if (!row.stickerId && event.stickerId) patch.stickerId = event.stickerId;
  if (event.type === 'sticker' && row.type === 'image') patch.type = 'sticker';
  if (event.type !== 'unsupported' && row.type === 'unsupported')
    patch.type = event.type;
  if (!row.text && event.text) patch.text = event.text;
  if (event.display) {
    const current = row.display as MessageDisplay | null;
    const additions: MessageDisplay = {};
    if (event.display.cards && !current?.cards) {
      additions.cards = event.display.cards;
      if (row.type === 'text') patch.type = event.type;
    }
    if (event.display.marketing && !current?.marketing)
      additions.marketing = true;
    if (event.display.automation && !current?.automation) {
      additions.automation = event.display.automation;
      if (row.direction === 'outbound' && !row.origin)
        patch.origin = 'platformAutomation';
    }
    if (Object.keys(additions).length)
      patch.display = { ...current, ...additions };
  }
  return Object.keys(patch).length ? patch : undefined;
}
