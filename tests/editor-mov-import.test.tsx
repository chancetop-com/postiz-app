// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { SWRConfig } from 'swr';

const toastShow = vi.hoisted(() => vi.fn());
const modals = vi.hoisted(() => ({
  openModal: vi.fn(),
  closeCurrent: vi.fn(),
  closeAll: vi.fn(),
}));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: toastShow }),
}));

vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => modals,
}));

vi.mock('@uppy/react', () => ({ Dashboard: () => null }));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';
import { MediaBox } from '@gitroom/frontend/components/media/media.component';

const LEGACY_TRANSLOADIT_MP4 = {
  id: 'media-transloadit-1',
  name: '2025/02/10/legacy-transloadit.mp4',
  path: 'https://cdn.example.invalid/2025/02/10/legacy-transloadit.mp4',
  originalName: 'legacy-transloadit.mp4',
  thumbnail: null,
  alt: 'Pre-upgrade Transloadit MP4',
  thumbnailTimestamp: null,
  createdAt: '2025-02-10T10:00:00.000Z',
};

const cover = {
  id: 'cover',
  name: 'cover.png',
  originalName: 'cover.png',
  path: 'https://cdn.example.invalid/cover.png',
};

const partUrl = 'https://s3.example.invalid/part-1';
class FakeS3XMLHttpRequest {
  method = '';
  url = '';
  headers: Record<string, string> = {};
  status = 0;
  statusText = '';
  responseText = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  upload = {
    onprogress: null as ((event: any) => void) | null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  private listeners: Record<string, ((...args: any[]) => void)[]> = {};

  addEventListener(event: string, cb: (...args: any[]) => void) {
    (this.listeners[event] ||= []).push(cb);
  }
  removeEventListener(event: string, cb: (...args: any[]) => void) {
    this.listeners[event] = (this.listeners[event] || []).filter(
      (fn) => fn !== cb
    );
  }
  getResponseHeader(name: string) {
    return name.toLowerCase() === 'etag' ? '"part-etag-1"' : null;
  }
  getAllResponseHeaders() {
    return 'etag: "part-etag-1"\r\n';
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    if (this.method !== 'PUT' || this.url !== partUrl)
      throw new Error('Expected a PUT to the signed part URL');
    queueMicrotask(() => {
      this.status = 200;
      this.statusText = 'OK';
      this.onload?.();
      for (const cb of this.listeners['load'] || []) {
        cb({ target: this });
      }
    });
  }
}

const keyBase = 'r2-ef2d33d8-cba0-4f05-a995-e31cd1ad5504';
const cdn = 'https://cdn.example.invalid/';

async function openLibrary(mediaProcessing: boolean) {
  const setMedia = vi.fn();
  const uploadId = 'signed.up-1';
  let key: string | undefined;
  const startUpload = vi.fn();
  const status = vi.fn();
  vi.stubGlobal('XMLHttpRequest', FakeS3XMLHttpRequest);
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url === 'http://api/media?page=1')
        return Response.json({
          pages: 1,
          results: [cover, LEGACY_TRANSLOADIT_MP4],
        });
      if (method === 'GET' && url === 'http://api/third-party')
        return Response.json([]);
      if (
        method === 'GET' &&
        url === 'http://api/media/media-1/status' &&
        key
      ) {
        status();
        // Conversion replaces the extension while keeping the R2 object stem.
        const name = key.replace(/\.mov$/, '.mp4');
        return Response.json({
          id: 'media-1',
          name,
          path: cdn + name,
          status: 'ready',
        });
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body));
        if (url === 'http://api/media/create-multipart-upload') {
          startUpload(body.file.name);
          const extension = body.file.name.match(/\.(mp4|mov)$/i)?.[0];
          if (!extension) return new Response(null, { status: 400 });
          key = keyBase + extension.toLowerCase();
          return Response.json({ uploadId, key });
        }
        if (!key || body.key !== key || body.uploadId !== uploadId)
          return new Response(null, { status: 403 });
        if (
          url === 'http://api/media/sign-part' &&
          Number(body.partNumber) === 1
        )
          return Response.json({ url: partUrl });
        if (url === 'http://api/media/complete-multipart-upload') {
          const [part] = body.parts;
          if (
            body.parts.length !== 1 ||
            part.PartNumber !== 1 ||
            part.ETag !== '"part-etag-1"'
          )
            return new Response(null, { status: 400 });
          return Response.json({
            Key: key,
            Location: cdn + key,
            saved: {
              id: 'media-1',
              name: key,
              originalName: body.file.name,
              path: cdn + key,
              status: mediaProcessing ? 'processing' : 'ready',
            },
          });
        }
      }
      throw new Error('Unexpected media request: ' + method + ' ' + url);
    }
  );
  function Library() {
    return (
      <VariableContextComponent
        {...useVariables()}
        storageProvider="cloudflare"
        backendUrl="http://api"
        disableImageCompression={true}
        mediaProcessing={mediaProcessing}
      >
        <FetchWrapperComponent baseUrl="http://api">
          <MediaBox type="video" setMedia={setMedia} closeModal={vi.fn()} />
        </FetchWrapperComponent>
      </VariableContextComponent>
    );
  }
  const { container } = render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Library />
    </SWRConfig>
  );
  const existing = await screen.findByText(LEGACY_TRANSLOADIT_MP4.originalName);
  const insert = screen.getByRole('button', { name: 'Add selected media' });
  const pick = (file: File) =>
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    });
  return { existing, insert, pick, setMedia, startUpload, status };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

// Minimal ISO BMFF file type boxes with QuickTime and MP4 brands.
const mov = () =>
  new File(['\x00\x00\x00\x10ftypqt  \x00\x00\x00\x00'], 'clip.mov', {
    type: 'video/quicktime',
  });
const mp4 = () =>
  new File(['\x00\x00\x00\x10ftypisom\x00\x00\x00\x00'], 'clip.mp4', {
    type: 'video/mp4',
  });

it('rejects MOV in the media picker without starting an upload when processing is disabled', async () => {
  const { pick, insert, startUpload } = await openLibrary(false);
  pick(mov());

  await waitFor(() =>
    expect(toastShow).toHaveBeenCalledWith(
      expect.stringMatching(/video\/quicktime.*not allowed.*video\/mp4/),
      'warning'
    )
  );
  expect(startUpload).not.toHaveBeenCalled();
  expect(insert.hasAttribute('disabled')).toBe(true);
});

it('selects an uploaded MP4 together with an existing Transloadit video without re-uploading it', async () => {
  const { pick, insert, existing, setMedia, startUpload, status } =
    await openLibrary(false);
  expect(screen.queryByText(cover.originalName)).toBeNull();
  pick(mp4());
  await waitFor(() => expect(insert.hasAttribute('disabled')).toBe(false));
  fireEvent.click(existing);
  fireEvent.click(insert);

  expect(setMedia).toHaveBeenCalledWith([
    expect.objectContaining({
      id: 'media-1',
      path: cdn + keyBase + '.mp4',
      originalName: 'clip.mp4',
    }),
    expect.objectContaining({
      id: LEGACY_TRANSLOADIT_MP4.id,
      path: LEGACY_TRANSLOADIT_MP4.path,
    }),
  ]);
  expect(startUpload).toHaveBeenCalledExactlyOnceWith('clip.mp4');
  expect(status).not.toHaveBeenCalled();
});

it('waits for the MOV conversion and inserts the ready MP4 when processing is enabled', async () => {
  const { pick, insert, setMedia, startUpload, status } = await openLibrary(
    true
  );
  pick(mov());
  await waitFor(() => expect(insert.hasAttribute('disabled')).toBe(false), {
    timeout: 5000,
  });
  fireEvent.click(insert);

  expect(startUpload).toHaveBeenCalledExactlyOnceWith('clip.mov');
  expect(status).toHaveBeenCalled();
  expect(toastShow).not.toHaveBeenCalled();
  expect(setMedia).toHaveBeenCalledWith([
    expect.objectContaining({
      id: 'media-1',
      path: cdn + keyBase + '.mp4',
      status: 'ready',
    }),
  ]);
});
