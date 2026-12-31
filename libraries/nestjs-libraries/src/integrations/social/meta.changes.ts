import type {
  DirectMessageEvent,
  MessageChange,
} from './social.integrations.interface';

// The outer sender/recipient and clock were checked by the Meta adapter.
// No content matching, reaction interpretation or fallback to the last send.
export function metaChange(
  item: any,
  accountId: string,
  object: 'instagram' | 'page'
): DirectMessageEvent | undefined {
  const fromAccount = String(item.sender.id) === accountId;
  const correspondentId = String(
    fromAccount ? item.recipient.id : item.sender.id
  );
  if (
    correspondentId === accountId ||
    (!fromAccount && String(item.recipient.id) !== accountId)
  )
    return;
  const edit = item.message_edit;
  const feedback = item.response_feedback;
  const deletion = item.message?.is_deleted === true;
  if ([!!edit, !!feedback, deletion].filter(Boolean).length !== 1) return;
  const mid = (deletion ? item.message : edit ?? feedback)?.mid;
  if (
    typeof mid !== 'string' ||
    !mid ||
    mid.trim() !== mid ||
    mid.length > 512 ||
    /[\u0000\uD800-\uDFFF]/u.test(mid)
  )
    return;
  let change: MessageChange;
  if (deletion) {
    if (object !== 'instagram') return;
    change = { kind: 'withdraw' };
  } else if (edit) {
    if (
      typeof edit.text !== 'string' ||
      !edit.text.trim() ||
      /[\u0000\uD800-\uDFFF]/u.test(edit.text) ||
      !Number.isSafeInteger(edit.num_edit) ||
      edit.num_edit < 1 ||
      edit.num_edit > 2147483647
    )
      return;
    change = { kind: 'edit', text: edit.text, number: edit.num_edit };
  } else {
    if (
      object !== 'page' ||
      fromAccount ||
      typeof feedback.feedback !== 'string'
    )
      return;
    const value = feedback.feedback.trim().toLowerCase().replace(/ +/g, '_');
    if (['positive', 'good', 'good_response', 'thumbs_up'].includes(value))
      change = { kind: 'feedback', value: 'positive' };
    else if (['negative', 'bad', 'bad_response', 'thumbs_down'].includes(value))
      change = { kind: 'feedback', value: 'negative' };
    else return;
  }
  return {
    accountId,
    correspondentId,
    occurredAt: new Date(item.timestamp),
    direction: fromAccount || feedback ? 'outbound' : 'inbound',
    type: 'unsupported',
    platformMessageId: mid,
    change,
  };
}
