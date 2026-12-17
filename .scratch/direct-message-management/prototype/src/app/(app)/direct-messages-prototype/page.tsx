// PROTOTYPE (throwaway) — DM inbox UI prototype route.
// Real destination route will be /direct-messages once a variant wins.
// Deliberately under (app) but OUTSIDE (site): the (site) layout fetches
// /user/self and renders blank until the backend answers, which makes a
// fake-data prototype unjudgeable without the full stack (Temporal etc.).
// The (app) layout still provides global styles, fonts and theme vars.
// Ticket: .scratch/direct-message-management/issues/03-dm-inbox-ui-prototype.md
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { DmPrototype } from '@gitroom/frontend/components/direct-messages-prototype/dm.prototype';

export const metadata: Metadata = {
  title: 'Postiz - 私信原型（Direct Messages Prototype）',
  description: 'Throwaway UI prototype — fake data only.',
};

export default function Page() {
  return (
    <div className="flex h-[100dvh] flex-col">
      <Suspense fallback={null}>
        <DmPrototype />
      </Suspense>
    </div>
  );
}
