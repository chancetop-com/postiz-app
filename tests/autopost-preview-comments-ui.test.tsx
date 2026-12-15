// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { AddOrEditWebhook } from '@gitroom/frontend/components/autopost/autopost';
import { CommentsComponents } from '@gitroom/frontend/components/preview/comments.components';
import { UserContext } from '@gitroom/frontend/components/layout/user.context';

const ui = vi.hoisted(() => ({
  fetch: vi.fn(),
  closeAll: vi.fn(),
  openModal: vi.fn(),
  toast: vi.fn(),
  user: undefined as
    | { id: string; orgId: string }
    | undefined,
  commentsCtx: {
    previewId: 'preview-1',
    postIds: ['post-1'],
    organizationId: 'org-owner',
    comments: [] as any[],
    isLoading: false,
    mutate: vi.fn(async () => undefined),
    pending: null,
    setPending: vi.fn(),
    activeThread: null,
    setActiveThread: vi.fn(),
    hoveredThread: null,
    setHoveredThread: vi.fn(),
  },
}));

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => ui.fetch,
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: ui.toast }),
}));
vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({
    closeAll: ui.closeAll,
    openModal: ui.openModal,
  }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ recaptchaSiteKey: '' }),
}));
vi.mock('@gitroom/frontend/components/layout/user.context', async (orig) => {
  const actual = await orig<typeof import('@gitroom/frontend/components/layout/user.context')>();
  return {
    ...actual,
    useUser: () => ui.user,
  };
});
vi.mock('@gitroom/frontend/components/preview/preview.comments.context', () => ({
  usePreviewComments: () => ui.commentsCtx,
}));
vi.mock('@copilotkit/react-textarea', () => ({
  CopilotTextarea: (props: any) => (
    <textarea
      value={props.value || ''}
      onChange={props.onChange}
      placeholder={props.placeholder}
    />
  ),
}));
vi.mock(
  '@gitroom/frontend/components/launches/helpers/pick.platform.component',
  () => ({
    PickPlatforms: () => null,
  })
);
vi.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: vi.fn(async () => true),
}));

beforeEach(() => {
  ui.fetch.mockReset();
  ui.closeAll.mockReset();
  ui.openModal.mockReset();
  ui.toast.mockReset();
  ui.commentsCtx.mutate.mockClear();
  ui.user = undefined;
  ui.commentsCtx.comments = [];
});

afterEach(() => {
  cleanup();
});

describe('S-V6 UI: AddOrEditWebhook keeps form open and skips success toast on HTTP error', () => {
  it('keeps form inputs intact and does not close modal or show success toast on HTTP 402/500', async () => {
    const reload = vi.fn();
    ui.fetch.mockImplementation(async (url: string) => {
      if (url === '/integrations/list') {
        return new Response(JSON.stringify({ integrations: [] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          statusCode: 402,
          message:
            'Auto Post is not included in your subscription. Please upgrade your subscription to use Auto Post.',
        }),
        { status: 402 }
      );
    });

    render(
      <AddOrEditWebhook
        data={{
          title: 'My RSS Feed',
          url: 'https://example.test/feed.xml',
          syncLast: true,
          generateContent: true,
          addPicture: false,
          onSlot: false,
          active: true,
          integrations: '[]',
        }}
        reload={reload}
      />
    );

    const saveBtn = await screen.findByRole('button', { name: 'Save' });
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(ui.fetch).toHaveBeenCalledWith(
        '/autopost',
        expect.objectContaining({ method: 'POST' })
      )
    );

    expect(ui.closeAll).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(ui.toast).not.toHaveBeenCalledWith(
      expect.any(String),
      'success'
    );
    expect(screen.getByDisplayValue('My RSS Feed')).toBeTruthy();
    expect(screen.getByDisplayValue('https://example.test/feed.xml')).toBeTruthy();
  });

  it('closes modal, reloads list, and shows success toast when HTTP 2xx succeeds', async () => {
    const reload = vi.fn();
    ui.fetch.mockImplementation(async (url: string) => {
      if (url === '/integrations/list') {
        return new Response(JSON.stringify({ integrations: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ id: 'ap-1' }), { status: 201 });
    });

    render(
      <AddOrEditWebhook
        data={{
          id: 'ap-1',
          title: 'Updated Feed',
          url: 'https://example.test/feed.xml',
          syncLast: true,
          generateContent: true,
          addPicture: false,
          onSlot: false,
          active: true,
          integrations: '[]',
        }}
        reload={reload}
      />
    );

    const saveBtn = await screen.findByRole('button', { name: 'Save' });
    fireEvent.click(saveBtn);

    await waitFor(() => expect(ui.closeAll).toHaveBeenCalledTimes(1));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(ui.toast).toHaveBeenCalledWith(
      'Autopost updated successfully',
      'success'
    );
  });
});

describe('S-V7 UI: CommentsComponents checks user.orgId === organizationId before choosing member vs public comment route', () => {
  it('posts to member route and shows Resolve for same-organization member', async () => {
    ui.user = { id: 'user-1', orgId: 'org-owner' };
    ui.commentsCtx.comments = [
      {
        id: 'c-1',
        postId: 'post-1',
        parentId: null,
        content: 'Existing comment',
        anchorStart: null,
        anchorEnd: null,
        anchorQuote: null,
        resolvedAt: null,
        createdAt: '2026-12-10T10:00:00.000Z',
        name: 'Member',
      },
    ];
    ui.fetch.mockResolvedValue(new Response(JSON.stringify({ id: 'c-2' }), { status: 201 }));

    render(
      <UserContext.Provider value={ui.user as never}>
        <CommentsComponents previewId="preview-1" />
      </UserContext.Provider>
    );

    expect(screen.getByRole('button', { name: 'Resolve' })).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('Add a comment...'), {
      target: { value: 'Same org reply' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    await waitFor(() =>
      expect(ui.fetch).toHaveBeenCalledWith(
        '/posts/preview-1/comments',
        expect.objectContaining({ method: 'POST' })
      )
    );
    expect(ui.openModal).not.toHaveBeenCalled();
  });

  it('routes cross-organization logged-in user to /public/posts/:id/comments and hides Resolve', async () => {
    ui.user = { id: 'user-other', orgId: 'org-foreign' };
    ui.commentsCtx.comments = [
      {
        id: 'c-1',
        postId: 'post-1',
        parentId: null,
        content: 'Existing comment',
        anchorStart: null,
        anchorEnd: null,
        anchorQuote: null,
        resolvedAt: null,
        createdAt: '2026-12-10T10:00:00.000Z',
        name: 'Owner',
      },
    ];
    ui.openModal.mockImplementation(({ children }: any) => {
      const formEl = children(vi.fn());
      // Render modal children in-memory or resolve via DOM — render helper below
      const container = document.createElement('div');
      document.body.appendChild(container);
      render(formEl, { container });
    });
    ui.fetch.mockResolvedValue(new Response(JSON.stringify({ id: 'c-3' }), { status: 201 }));

    render(
      <UserContext.Provider value={ui.user as never}>
        <CommentsComponents previewId="preview-1" />
      </UserContext.Provider>
    );

    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('Add a comment...'), {
      target: { value: 'Cross org public comment' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    const nameInput = await screen.findByPlaceholderText('Your name');
    fireEvent.change(nameInput, { target: { value: 'Foreign User' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(ui.fetch).toHaveBeenCalledWith(
        '/public/posts/preview-1/comments',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"displayName":"Foreign User"'),
        })
      )
    );
  });
});
