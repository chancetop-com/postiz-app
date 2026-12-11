// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

/**
 * Ticket05 evidence, part D: what the merged dashboard chooser sends.
 *
 * `with-continue-provider.tsx` and `continue.provider.tsx` were not touched by
 * the custom side, so the merge brings upstream's multi-page chooser into the
 * dashboard. This renders the merged component with the props the merged
 * dashboard passes for a workspace that has any channel quota, and records
 * what `onSave` receives.
 */

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
 useT: () => (key: string, fallback?: string) => fallback || key,
}));
vi.mock('@gitroom/react/form/button', () => ({
 Button: ({ children, onClick, disabled }: any) => (
 <button type="button" disabled={disabled} onClick={onClick}>
 {children}
 </button>
 ),
}));
vi.mock('@gitroom/frontend/components/launches/helpers/use.custom.provider.function', () => ({
 useCustomProviderFunction: () => ({ get: async () => [] }),
}));

import { FacebookContinue } from '@gitroom/frontend/components/new-launch/providers/continue-provider/facebook/facebook.continue';

const pages = [
 {
 id: 'page-1',
 name: 'Shop page',
 username: 'shop',
 picture: { data: { url: 'https://cdn.test/1.png' } },
 },
 {
 id: 'page-2',
 name: 'Brand page',
 username: 'brand',
 picture: { data: { url: 'https://cdn.test/2.png' } },
 },
];

afterEach(cleanup);

describe('D. what the merged dashboard chooser sends', () => {
 it('sends { pages: [...] } when the workspace has a quota', async () => {
 const onSave = vi.fn(async () => undefined);
 const { getByText, container } = render(
 <FacebookContinue
 onSave={onSave}
 existingId={[]}
 initialData={pages}
 allowMultiple={true}
 maxNew={3}
 connectedIds={[]}
 channelQuota={{ used:0, total:3 }}
 />
 );

 // both pickable pages
 fireEvent.click(getByText('Shop page'));
 fireEvent.click(getByText('Brand page'));
 const save = [...container.querySelectorAll('button')].find(
 (button) => button.textContent === 'Save'
 )!;
 fireEvent.click(save);

 await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
 expect(onSave.mock.calls[0][0]).toEqual({
 pages: [{ page: 'page-1' }, { page: 'page-2' }],
 });
 });

 it('sends a single page when the workspace has no quota', async () => {
 const onSave = vi.fn(async () => undefined);
 const { getByText, container } = render(
 <FacebookContinue
 onSave={onSave}
 existingId={[]}
 initialData={pages}
 allowMultiple={false}
 maxNew={0}
 connectedIds={[]}
 channelQuota={{ used:0, total:0 }}
 />
 );

 fireEvent.click(getByText('Shop page'));
 const save = [...container.querySelectorAll('button')].find(
 (button) => button.textContent === 'Save'
 )!;
 fireEvent.click(save);

 await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
 expect(onSave.mock.calls[0][0]).toEqual({ page: 'page-1' });
 });
});
