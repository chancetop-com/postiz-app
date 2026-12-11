// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiImage } from '@gitroom/frontend/components/launches/ai.image';
import { ModalManager } from '@gitroom/frontend/components/layout/new-modal';
import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import { Toaster } from '@gitroom/react/toaster/toaster';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps a failed image generation open and retries the same operation before attaching the image', async () => {
  const saved = { id: 'saved', path: '/generated.png' };
  const requests = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ message: 'Retry saving this image' }, { status: 503 })
    )
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal('fetch', requests);
  const attach = vi.fn();
  render(
    <FetchWrapperComponent baseUrl="">
      <ModalManager>
        <AiImage value="" onChange={attach} />
        <Toaster />
      </ModalManager>
    </FetchWrapperComponent>
  );
  fireEvent.click(screen.getByText('AI Image'));
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'Blue tile' },
  });
  const submit = screen.getByRole('button', { name: 'Generate' });
  fireEvent.click(submit);
  await screen.findByText('Retry saving this image');
  expect(attach).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(attach).toHaveBeenCalledWith(saved));
  const keys = requests.mock.calls.map(([, options]) =>
    new Headers(options.headers).get('idempotency-key')
  );
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});
