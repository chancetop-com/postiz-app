'use client';

import { useState } from 'react';
import { customFetch } from '@gitroom/helpers/utils/custom.fetch.func';
import { Button } from '@gitroom/react/form/button';
import { debugDraftPayload } from '@gitroom/frontend/components/launches/helpers/debug-draft-payload';

const api = customFetch({ baseUrl: '/api' });

export default function Draft() {
  const [text, edit] = useState('');
  const [saved, setSaved] = useState('');
  const [panel, setPanel] = useState(null);

  async function save() {
    const payload = debugDraftPayload(
      {
        _debug: { providerIdentifier: 'instagram' },
        posts: [
          {
            settings: { __type: 'instagram' },
            value: [{ content: text, image: [], delay: 0 }],
          },
        ],
      },
      'fixture'
    );
    const response = await api('/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (response.ok) setSaved(text);
  }

  async function open(load) {
    const { default: Panel } = await load();
    const response = await api('/posts/group/fixture');
    const draft = await response.json();
    if (draft.state !== 'DRAFT') throw Error('Draft not found');
    edit(draft.content);
    setPanel(<Panel draft={draft} />);
  }

  return (
    <main>
      <h1>Postiz __BUILD__</h1>
      <textarea
        aria-label="Draft"
        onChange={(event) => edit(event.target.value)}
        value={text}
      />
      <Button onClick={save}>Save draft</Button>
      <output>{saved}</output>
      <Button onClick={() => open(() => import('./preview'))}>Preview</Button>
      <Button onClick={() => open(() => import('./details'))}>Details</Button>
      {panel}
    </main>
  );
}
