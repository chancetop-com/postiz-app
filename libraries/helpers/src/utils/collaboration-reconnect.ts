const reconnectMarker = '#reconnect-';

export function collaborationReconnectLink(url: string, provider: string) {
  return url + reconnectMarker + provider;
}

export function localizedReconnectContent(
  link?: string | null,
  language?: string
) {
  const parts = link?.split(reconnectMarker);
  if (
    parts?.length !== 2 ||
    !/^(?:https?:\/\/[^?#\s]+)?\/launches$/.test(parts[0])
  )
    return null;
  const subject = collaborationReconnect(parts[1], language);
  return subject ? `${subject} ${parts[0]}` : null;
}

// Shared by the plain-text email sender and the in-app notification. Only
// these fixed templates and provider names can appear in a reconnect notice.
const reconnect = new Map([
  ['en', 'Reconnect your {channel} channel'],
  ['he', 'יש לחבר מחדש את ערוץ {channel}'],
  ['ru', 'Повторно подключите канал {channel}'],
  ['zh', '请重新连接 {channel} 渠道'],
  ['fr', 'Reconnectez votre canal {channel}'],
  ['es', 'Vuelve a conectar tu canal de {channel}'],
  ['pt', 'Reconecte seu canal do {channel}'],
  ['de', 'Verbinde deinen {channel}-Kanal erneut'],
  ['it', 'Ricollega il tuo canale {channel}'],
  ['ja', '{channel} チャンネルを再接続してください'],
  ['ko', '{channel} 채널을 다시 연결하세요'],
  ['ar', 'أعِد ربط قناة {channel}'],
  ['tr', '{channel} kanalınızı yeniden bağlayın'],
  ['vi', 'Kết nối lại kênh {channel} của bạn'],
]);

export function collaborationReconnect(provider: string, language?: string) {
  if (provider !== 'instagram' && provider !== 'facebook') return null;
  const locale = language
    ?.split(/[-,;_]/, 1)[0]
    .trim()
    .toLowerCase();
  const template = reconnect.get(locale) || reconnect.get('en')!;
  return template.replace(
    '{channel}',
    provider === 'instagram' ? 'Instagram' : 'Facebook'
  );
}
