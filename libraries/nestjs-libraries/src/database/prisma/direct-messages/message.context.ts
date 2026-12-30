import type { DirectMessage, Prisma } from '@prisma/client';
import {
  stickerCards,
  type MessageCard,
  type MessageContent,
  type MessageDisplay,
} from '../../../integrations/social/direct-message-content';

// A mention can be delivered after the Story expired, with no usable ID or URL.
export function hasStory(message?: {
  storyId?: string | null;
  storyUrl?: string | null;
  display?: unknown;
}) {
  return !!(
    message?.storyId ||
    message?.storyUrl ||
    (message?.display as MessageDisplay | null)?.storyKind
  );
}

function isShare(card: MessageCard) {
  return ['post', 'reel', 'link'].includes(card.kind);
}

// Only combine individual share fields when there is a single unambiguous
// match. Explicit privacy or deletion takes precedence in either order.
function updatedCards(current: MessageCard[], incoming: MessageCard[]) {
  if (!incoming.length) return;
  if (!current.length) return incoming;
  if (incoming.some((card) => card.restricted)) {
    // Never reopen an earlier restriction. A new restriction may refer to
    // another card, and Graph can reorder shares between deliveries.
    const visible = new Set(
      incoming.flatMap((card) => (card.url ? [card.url] : []))
    );
    const redacted = current.map((card, index): MessageCard => {
      if (card.restricted || !isShare(card)) return card;
      if (card.url ? visible.has(card.url) : !incoming[index]?.restricted)
        return card;
      return { kind: card.kind, unavailable: true, restricted: true };
    });
    if (redacted.some((card, index) => card !== current[index]))
      return redacted;
    return;
  }
  if (current.some((card) => card.restricted)) return;
  if (
    current.every((card) => card.unavailable) &&
    incoming.some((card) => !card.unavailable)
  )
    return incoming;
  if (current.length !== 1 || incoming.length !== 1) return;
  const [old] = current;
  const [next] = incoming;
  if (
    old.kind !== next.kind ||
    !isShare(old) ||
    old.unavailable ||
    next.unavailable
  )
    return;
  if ((!old.url && next.url) || (!old.title && next.title))
    return [
      { ...old, title: old.title ?? next.title, url: old.url ?? next.url },
    ];
}

// Existing sticker rows may not receive another webhook or history refresh.
export function messageDisplay(row: Pick<DirectMessage, 'display' | 'type'>) {
  const display = row.display as MessageDisplay | null;
  if (row.type !== 'sticker' || !display?.cards?.length) return display;
  return { ...display, cards: stickerCards(display.cards) };
}

// Webhooks and backfill can arrive in either order. Fill gaps only. A Story
// supersedes a regular quote and can never itself be a message recipient.
export function missingContext(row: DirectMessage, event: MessageContent) {
  const patch: Prisma.DirectMessageUpdateInput = {};
  const current = row.display as MessageDisplay | null;
  const additions: MessageDisplay = {};
  if (hasStory(event)) {
    if (row.type === 'image' || row.type === 'video') patch.type = event.type;
    const kind = event.display?.storyKind;
    if (
      kind &&
      (!current?.storyKind ||
        (current.storyKind === 'story' && kind !== 'story'))
    )
      additions.storyKind = kind;
    if (!row.storyId && event.storyId) patch.storyId = event.storyId;
    if (!row.storyUrl && event.storyUrl) patch.storyUrl = event.storyUrl;
    if (row.replyToId) patch.replyToId = null;
  } else if (!hasStory(row) && !row.replyToId && event.replyToId) {
    patch.replyToId = event.replyToId;
  }
  if (!row.stickerId && event.stickerId) patch.stickerId = event.stickerId;
  // Old Facebook deliveries sometimes stored a duplicate share before the
  // sticker was identified. Do not let a later sparse replay recreate it.
  const sticker = event.type === 'sticker' || row.type === 'sticker';
  const existing = current?.cards ?? [];
  const kept = sticker ? stickerCards(existing) : existing;
  const incoming = event.display?.cards ?? [];
  const cards = updatedCards(kept, sticker ? stickerCards(incoming) : incoming);
  if (cards) additions.cards = cards;
  if (event.type === 'sticker' && row.type !== 'sticker')
    patch.type = 'sticker';
  else if (
    event.type !== 'unsupported' &&
    (row.type === 'unsupported' ||
      (cards && !sticker && (row.type === 'text' || existing.length)))
  )
    patch.type = event.type;
  if (!row.text && event.text) patch.text = event.text;
  if (event.display) {
    if (event.display.stickerUrl && !current?.stickerUrl)
      additions.stickerUrl = event.display.stickerUrl;
    if (event.display.marketing && !current?.marketing)
      additions.marketing = true;
    if (event.display.automation && !current?.automation) {
      additions.automation = event.display.automation;
      if (row.direction === 'outbound' && !row.origin)
        patch.origin = 'platformAutomation';
    }
  }
  if (kept !== existing || Object.keys(additions).length) {
    const display = { ...current, ...additions };
    if (!cards && kept !== existing) {
      if (kept.length) display.cards = kept;
      else delete display.cards;
    }
    patch.display = display;
  }
  return Object.keys(patch).length ? patch : undefined;
}
