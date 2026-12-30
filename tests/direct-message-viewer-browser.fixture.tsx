import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import { ConversationDrawer } from '@gitroom/frontend/components/direct-messages/conversation.drawer';
import { AttachmentViewer } from '@gitroom/frontend/components/direct-messages/message.attachments';
import i18next from '@gitroom/react/translation/i18next';

const photos = ['first', 'second'].map((id) => ({
  id,
  path: '/attachments/' + id,
  state: 'stored' as const,
  kind: 'image' as const,
}));

function Gallery() {
  const [id, select] = useState<string | undefined>('first');
  return id ? (
    <AttachmentViewer items={photos} id={id} select={select} />
  ) : null;
}

function Conversation() {
  return (
    <ConversationDrawer
      id="conversation"
      catalog={[]}
      refresh={() => {}}
      version="1"
      integrationId="channel"
      invalidate={() => {}}
      opener={document.body}
      close={() => {}}
      row={{
        id: 'conversation',
        version: '1',
        name: 'Alex',
        platform: 'facebook',
        correspondentId: '123',
        unreadCount: 0,
        lastActivityAt: new Date().toISOString(),
      }}
    />
  );
}

void i18next
  .changeLanguage('en')
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <FetchWrapperComponent baseUrl={location.origin}>
        {location.search === '?conversation' ? <Conversation /> : <Gallery />}
      </FetchWrapperComponent>
    )
  );
