import { DirectMessages } from '@gitroom/frontend/components/direct-messages/direct-messages.page';
import { redirect } from 'next/navigation';
import { directMessagesEnabled } from '@gitroom/helpers/utils/automations.enabled';

export const dynamic = 'force-dynamic';

export default async function DirectMessagesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  if (!directMessagesEnabled()) return redirect('/launches');
  const { integrationId, conversationId } = (await searchParams) ?? {};
  const target =
    typeof integrationId === 'string' &&
    typeof conversationId === 'string' &&
    integrationId &&
    conversationId
      ? { integrationId, conversationId }
      : undefined;
  return <DirectMessages target={target} />;
}
