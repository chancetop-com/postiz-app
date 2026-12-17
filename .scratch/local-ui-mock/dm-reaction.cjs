// A merchant removes a specific emoji. A correspondent replaces their own reaction.
module.exports = function reaction(
  row,
  c,
  emoji,
  actor = row.direction === 'outbound' ? 'correspondent' : 'merchant'
) {
  return {
    messageId: row.id,
    actor,
    reference: actor === 'merchant' ? emoji : c.correspondentId,
    emoji,
    operation: 'add',
    occurredAt: row.occurredAt,
  };
};
