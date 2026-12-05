// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

vi.mock('@uppy/react', () => ({
  Dashboard: () => <div data-testid="uppy-dashboard" />,
  FileInput: () => null,
  ProgressBar: () => null,
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

import { FetchWrapperComponent } from '@gitroom/helpers/utils/custom.fetch';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import { useUppyUploader } from '@gitroom/frontend/components/media/new.uploader';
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

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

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
    this.listeners[event] = (this.listeners[event] || []).filter((fn) => fn !== cb);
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

let fetchCalls: { url: string; init?: RequestInit }[];
let uploadResults: any[];
let capturedUppy: any;

const UploaderHarness = ({
  allowedFileTypes = 'image/*,video/mp4',
  onUploadSuccess,
}: {
  allowedFileTypes?: string;
  onUploadSuccess: (res: any) => void;
}) => {
  const uppy = useUppyUploader({
    allowedFileTypes,
    onUploadSuccess,
    onStart: vi.fn(),
    onEnd: vi.fn(),
  });
  capturedUppy = uppy;

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    for (const file of Array.from(e.dataTransfer.files)) {
      try {
        uppy.addFile({ name: file.name, type: file.type, data: file });
      } catch {
        // Uppy rejects invalid files via preProcessor
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          try {
            uppy.addFile({ name: file.name, type: file.type, data: file });
          } catch {
            // Uppy rejects invalid files via preProcessor
          }
        }
      }
    }
  };

  const handlePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    for (const file of Array.from(e.target.files || [])) {
      try {
        uppy.addFile({ name: file.name, type: file.type, data: file });
      } catch {
        // Uppy rejects invalid files via preProcessor
      }
    }
  };

  return (
    <div>
      <div
        data-testid="editor-dropzone"
        onDrop={handleDrop}
        onPaste={handlePaste}
      />
      <input data-testid="file-picker" type="file" onChange={handlePick} />
    </div>
  );
};

function renderWithCloudflare(
  node: React.ReactNode,
  { mediaProcessing }: { mediaProcessing: boolean }
) {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <VariableContextComponent
        storageProvider="cloudflare"
        backendUrl="http://api"
        disableImageCompression={true}
        mediaProcessing={mediaProcessing}
        transloadit={mediaProcessing ? [] : ['legacy-template']}
        {...({} as any)}
      >
        <FetchWrapperComponent baseUrl="http://api">
          {node}
        </FetchWrapperComponent>
      </VariableContextComponent>
    </SWRConfig>
  );
}

beforeEach(() => {
  fetchCalls = [];
  uploadResults = [];
  toastShow.mockClear();
  modals.openModal.mockClear();
  capturedUppy = null;
  window.sessionStorage.setItem('auth', 'jwt-test');
  window.sessionStorage.setItem('showorg', 'org-cf');
  vi.stubGlobal('XMLHttpRequest', FakeS3XMLHttpRequest as any);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({ url, init });
      if (url.endsWith('/media/create-multipart-upload')) {
        return json({ uploadId: 'up-1', key: 'org-cf/video.mp4' });
      }
      if (url.endsWith('/media/sign-part')) {
        return json({ url: 'https://s3.example.invalid/part-1' });
      }
      if (url.endsWith('/media/complete-multipart-upload')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const isMov = String(body.file?.name || '').endsWith('.mov');
        return json({
          location: 'https://cdn.example.invalid/org-cf/video.mp4',
          saved: {
            id: isMov ? 'media-mov-1' : 'media-mp4-1',
            name: body.file?.name || 'video.mp4',
            path: 'https://cdn.example.invalid/org-cf/video.mp4',
            status: isMov ? 'processing' : 'ready',
          },
        });
      }
      if (url.endsWith('/media/save-media')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const isMov = String(body.fileName || '').endsWith('.mov');
        return json({
          saved: {
            id: isMov ? 'media-mov-1' : 'media-mp4-1',
            name: body.fileName,
            path: body.filePath,
            status: isMov ? 'processing' : 'ready',
          },
        });
      }
      if (url.endsWith('/media/media-mov-1/status')) {
        return json({
          id: 'media-mov-1',
          name: 'org-cf/clip.mp4',
          path: 'https://cdn.example.invalid/org-cf/clip.mp4',
          status: 'ready',
        });
      }
      if (url.includes('/media?page=')) {
        return json({ pages: 1, results: [LEGACY_TRANSLOADIT_MP4] });
      }
      return json({});
    })
  );
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('Cloudflare + legacy Transloadit (no RunPod)', () => {
  it('rejects MOV (video/quicktime) on drop, paste, and file-picker with allowed formats toast and adds nothing to media library', async () => {
    renderWithCloudflare(
      <UploaderHarness onUploadSuccess={(res) => uploadResults.push(res)} />,
      { mediaProcessing: false }
    );

    const mov = new File([new Uint8Array([1, 2, 3])], 'clip.mov', {
      type: 'video/quicktime',
    });

    // 1. Drop
    fireEvent.drop(screen.getByTestId('editor-dropzone'), {
      dataTransfer: { files: [mov] },
    });
    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith(
        'File type "video/quicktime" is not allowed. Allowed types: image/*,video/mp4',
        'warning'
      );
    });

    // 2. Paste
    toastShow.mockClear();
    fireEvent.paste(screen.getByTestId('editor-dropzone'), {
      clipboardData: {
        items: [{ kind: 'file', getAsFile: () => mov }],
      },
    });
    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith(
        'File type "video/quicktime" is not allowed. Allowed types: image/*,video/mp4',
        'warning'
      );
    });

    // 3. File picker
    toastShow.mockClear();
    fireEvent.change(screen.getByTestId('file-picker'), {
      target: { files: [mov] },
    });
    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith(
        'File type "video/quicktime" is not allowed. Allowed types: image/*,video/mp4',
        'warning'
      );
    });

    expect(capturedUppy.getFiles()).toHaveLength(0);
    expect(
      fetchCalls.filter((c) => c.url.includes('/media/'))
    ).toHaveLength(0);
    expect(uploadResults).toHaveLength(0);
  });

  it('uploads MP4 normally and allows reusing existing Transloadit-generated MP4 from media library', async () => {
    const onSelect = vi.fn();
    renderWithCloudflare(
      <>
        <UploaderHarness onUploadSuccess={(res) => uploadResults.push(res)} />
        <MediaBox setMedia={onSelect} type="video" />
      </>,
      { mediaProcessing: false }
    );

    // MP4 upload succeeds
    const mp4 = new File([new Uint8Array([0, 0, 0, 24])], 'clip.mp4', {
      type: 'video/mp4',
    });
    fireEvent.change(screen.getByTestId('file-picker'), {
      target: { files: [mp4] },
    });

    await waitFor(() => {
      expect(uploadResults).toHaveLength(1);
    });
    expect(uploadResults[0][0]).toMatchObject({
      id: 'media-mp4-1',
      path: 'https://cdn.example.invalid/org-cf/video.mp4',
    });

    // Existing Transloadit-generated MP4 in media library is selectable without re-upload
    const existing = await screen.findByText('legacy-transloadit.mp4');
    fireEvent.click(existing);
    fireEvent.click(screen.getByRole('button', { name: 'Add selected media' }));
    expect(onSelect).toHaveBeenCalledWith([
      expect.objectContaining({
        id: LEGACY_TRANSLOADIT_MP4.id,
        path: LEGACY_TRANSLOADIT_MP4.path,
      }),
    ]);
  });
});

describe('Cloudflare + RunPod enabled', () => {
  it('accepts MOV (video/quicktime), polls processing status, and returns transcoded MP4 attachment', async () => {
    renderWithCloudflare(
      <UploaderHarness onUploadSuccess={(res) => uploadResults.push(res)} />,
      { mediaProcessing: true }
    );

    const mov = new File([new Uint8Array([1, 2, 3, 4])], 'clip.mov', {
      type: 'video/quicktime',
    });
    fireEvent.change(screen.getByTestId('file-picker'), {
      target: { files: [mov] },
    });

    await waitFor(
      () => {
        expect(uploadResults).toHaveLength(1);
      },
      { timeout: 5000 }
    );

    expect(toastShow).not.toHaveBeenCalled();
    expect(
      fetchCalls.some((c) => c.url.endsWith('/media/media-mov-1/status'))
    ).toBe(true);
    expect(uploadResults[0][0]).toMatchObject({
      id: 'media-mov-1',
      path: 'https://cdn.example.invalid/org-cf/clip.mp4',
      status: 'ready',
    });
  });
});
