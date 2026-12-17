import { DirectMessages } from '@gitroom/frontend/components/direct-messages/direct-messages.page';
import { redirect } from 'next/navigation';
import { directMessagesEnabled } from '@gitroom/helpers/utils/automations.enabled';

export const dynamic = 'force-dynamic';

export default async function DirectMessagesPage() {
  if (!directMessagesEnabled()) return redirect('/launches');
  return <DirectMessages />;
}
