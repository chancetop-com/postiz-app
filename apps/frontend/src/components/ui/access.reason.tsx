'use client';

import type { ReactNode } from 'react';
import type { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export function AccessReason({
  channel,
  message,
}: {
  channel: Integrations & { directMessages?: { status: string } };
  message?: ReactNode;
}) {
  const t = useT();
  const reason = () => {
    switch (channel.directMessages?.status) {
      case 'missing_consent':
        return t('direct_messages_consent', 'Messaging permission required.');
      case 'ineligible':
        return t(
          'direct_messages_ineligible',
          'This account is not eligible for messaging.'
        );
      case 'unverified':
        return t(
          'direct_messages_unverified',
          'Messaging access has not been verified.'
        );
      default:
        return t(
          'direct_messages_unavailable',
          'Messaging is temporarily unavailable.'
        );
    }
  };
  return (
    <>
      <span>{message ?? reason()}</span>
      {!message && channel.identifier === 'tiktok-business' && (
        <span className="mt-2 block max-w-2xl text-sm">
          {t(
            'direct_messages_tiktok_requirements',
            'TikTok requires Advanced Access or a verified business account. Account holders must be at least 18. Accounts registered in the EEA, Switzerland or the UK are excluded. US accounts require additional approval. In TikTok settings, allow direct messages from everyone.'
          )}
        </span>
      )}
    </>
  );
}
