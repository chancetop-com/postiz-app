// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob } from 'node:buffer';
import { readFileSync } from 'node:fs';

import { getUppyUploadPlugin } from '@gitroom/react/helpers/uppy.upload';
import { customFetch } from '@gitroom/helpers/utils/custom.fetch.func';

const data = new Blob([readFileSync('tests/fixtures/playback/blue.mp4')], {
  type: 'video/mp4',
});
const video = { name: 'blue.mp4', type: data.type, size: data.size, data };

beforeEach(() => {
  window.sessionStorage.setItem('auth', 'jwt-a');
  window.sessionStorage.setItem('showorg', 'org-a');
  window.sessionStorage.setItem('impersonate', 'imp-a');
});

afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('local XHR upload', () => {
  it('drops identity headers when the tab signs out between uploads', () => {
    const plugin = getUppyUploadPlugin('local', vi.fn(), 'http://api');
    const signedIn = new Headers(plugin.options.headers());
    expect(signedIn.get('auth')).toBe('jwt-a');
    expect(signedIn.get('showorg')).toBe('org-a');

    window.sessionStorage.clear();
    const signedOut = new Headers(plugin.options.headers());
    for (const name of ['auth', 'showorg', 'impersonate']) {
      expect(signedOut.has(name)).toBe(false);
    }
  });
});

describe('multipart upload through the shared fetch', () => {
  it('carries auth/showorg/impersonate on the create-multipart-upload call', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ key: 'r2-test.mp4', uploadId: 'signature.upload-1' })
    );
    vi.stubGlobal('fetch', fetchMock);
    const plugin = getUppyUploadPlugin(
      'cloudflare',
      customFetch({ baseUrl: 'http://api' }),
      'http://api'
    );

    await plugin.options.createMultipartUpload(video);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://api/media/create-multipart-upload');
    const headers = new Headers(init?.headers);
    expect(headers.get('auth')).toBe('jwt-a');
    expect(headers.get('showorg')).toBe('org-a');
    expect(headers.get('impersonate')).toBe('imp-a');
  });

  it('turns a non-2xx upload step into an error instead of a silent success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upload rejected', { status: 402 }))
    );
    const plugin = getUppyUploadPlugin(
      'cloudflare',
      customFetch({ baseUrl: 'http://api' }),
      'http://api'
    );

    await expect(
      plugin.options.createMultipartUpload(video)
    ).rejects.toThrow('upload rejected');
  });
});

it('returns the handled billing response to a caller that requests it', async () => {
  const paywall = Response.json({ message: 'Trial limit' }, { status: 406 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(paywall));
  const afterRequest = vi.fn().mockResolvedValue(false);
  const request = customFetch({ baseUrl: 'http://api', afterRequest });
  const response = await request(
    '/media/generate-video',
    { method: 'POST' },
    { returnHandledResponse: true }
  );
  expect(afterRequest).toHaveBeenCalledOnce();
  expect(response.status).toBe(406);
});
