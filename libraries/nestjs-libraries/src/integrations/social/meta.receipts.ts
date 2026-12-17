import type { DirectMessageEvent } from './social.integrations.interface';

// A Messenger watermark covers all earlier messages. Instagram can
// report an exact mid instead. Never infer a read from a delivery.
export function metaReceipts(item: any, accountId: string) {
  const events: DirectMessageEvent[] = [];
  const base = {
    accountId,
    correspondentId: String(item.sender.id),
    occurredAt: new Date(item.timestamp),
    direction: 'outbound',
    type: 'unsupported',
  } as const;
  for (const [read, receipt] of [
    [true, item.read],
    [false, item.delivery],
  ] as const) {
    if (!receipt) continue;
    const ids =
      receipt.mids ?? (receipt.mid != null ? [receipt.mid] : undefined);
    if (ids !== undefined) {
      if (Array.isArray(ids))
        for (const id of new Set(ids))
          if (
            typeof id === 'string' &&
            id.trim() &&
            id.length <= 512 &&
            !/[\u0000\uD800-\uDFFF]/u.test(id)
          )
            events.push({ ...base, platformMessageId: id, receipt: { read } });
    } else if (
      Number.isSafeInteger(receipt.watermark) &&
      receipt.watermark > 0 &&
      receipt.watermark <= item.timestamp
    ) {
      events.push({
        ...base,
        receipt: { read, through: new Date(receipt.watermark) },
      });
    }
  }
  return events;
}
