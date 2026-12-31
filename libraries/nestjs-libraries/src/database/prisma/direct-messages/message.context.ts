import type { DirectMessage, Prisma } from '@prisma/client';
import {
  mergeCard,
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

// A later history page may omit privacy flags on the same attachment.
export function restrictedOrdinals(display?: MessageDisplay | null) {
  const hidden = new Set<number>();
  for (const item of display?.missing ?? [])
    if (item.reason === 'restricted') hidden.add(item.ordinal);
  display?.cards?.forEach((card, index) => {
    if (card.restricted) hidden.add(card.ordinal ?? index);
  });
  return hidden;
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
      if (card.restricted) return card;
      if (!isShare(card)) {
        return incoming.some(
          (item, i) =>
            item.restricted && (item.ordinal ?? i) === (card.ordinal ?? index)
        )
          ? {
              kind: card.kind,
              unavailable: true,
              restricted: true,
              ...(card.ordinal != null && { ordinal: card.ordinal }),
            }
          : card;
      }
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
  const used = new Set<number>();
  const merged = current.map((old, index) => {
    const match = incoming.findIndex(
      (item, i) =>
        !used.has(i) &&
        item.kind === old.kind &&
        ((old.url && old.url === item.url) ||
          (old.title && old.title === item.title && (!old.url || !item.url)))
    );
    const position = match >= 0 ? match : index;
    const next = incoming[position];
    if (
      !next ||
      used.has(position) ||
      old.kind !== next.kind ||
      (old.url && next.url && old.url !== next.url) ||
      (old.title &&
        next.title &&
        old.title !== next.title &&
        !matchByLink(old, next))
    )
      return old;
    used.add(position);
    return mergeCard(old, next);
  });
  if (incoming.length > current.length)
    incoming.forEach((item, i) => {
      if (!used.has(i) && merged.length < 10) merged.push(item);
    });
  if (JSON.stringify(merged) !== JSON.stringify(current)) return merged;
}

function matchByLink(old: MessageCard, next: MessageCard) {
  return !!old.url && next.url === old.url;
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
  if (row.withdrawn) return;
  const patch: Prisma.DirectMessageUpdateInput = {};
  const current = row.display as MessageDisplay | null;
  // A message-wide restriction also covers attachments omitted from this
  // delivery. Later backfill may supply a different number of items.
  if (current?.mediaRestricted || event.display?.mediaRestricted) {
    if (!row.text && event.text) patch.text = event.text;
    if (!current?.mediaRestricted) {
      patch.display = event.display;
      patch.storyId = null;
      patch.storyUrl = null;
      patch.stickerId = null;
    }
    return Object.keys(patch).length ? patch : undefined;
  }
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
  const hidden = new Set(
    [...(current?.missing ?? []), ...(event.display?.missing ?? [])]
      .filter((issue) => issue.reason === 'restricted')
      .map((issue) => issue.ordinal)
  );
  const safeCards = (items: MessageCard[]) =>
    hidden.size
      ? items.filter((card, i) => !hidden.has(card.ordinal ?? i))
      : items;
  const keptBefore = sticker ? stickerCards(existing) : existing;
  const kept = keptBefore.some((card, i) => hidden.has(card.ordinal ?? i))
    ? safeCards(keptBefore)
    : keptBefore;
  const incoming = safeCards(event.display?.cards ?? []);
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
    for (const field of [
      'source',
      'sourceTitle',
      'sourceImage',
      'commands',
      'teamHint',
      'selfReply',
      'qaResponse',
      'optionKey',
    ] as const)
      if (event.display[field] && !current?.[field])
        Object.assign(additions, { [field]: event.display[field] });
    if (
      event.display.stickerUrl &&
      event.display.stickerUrl !== current?.stickerUrl
    )
      additions.stickerUrl = event.display.stickerUrl;
    if (event.display.marketing && !current?.marketing)
      additions.marketing = true;
    if (event.display.automation && !current?.automation) {
      additions.automation = event.display.automation;
      if (row.direction === 'outbound' && !row.origin)
        patch.origin = 'platformAutomation';
    }
  }
  const missing = current?.missing ?? [];
  const issues = missing.filter(
    (issue) =>
      issue.reason === 'restricted' ||
      (!event.attachments?.some((file) => file.ordinal === issue.ordinal) &&
        !incoming.some(
          (card, index) => (card.ordinal ?? index) === issue.ordinal
        ))
  );
  for (const issue of event.display?.missing ?? []) {
    const at = issues.findIndex((item) => item.ordinal === issue.ordinal);
    if (at !== -1) {
      if (issue.reason === 'restricted') issues[at] = issue;
    } else if (
      issue.reason === 'restricted' ||
      !kept.some((card, index) => (card.ordinal ?? index) === issue.ordinal)
    )
      issues.push(issue);
  }
  if (JSON.stringify(missing) !== JSON.stringify(issues))
    additions.missing = issues;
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
