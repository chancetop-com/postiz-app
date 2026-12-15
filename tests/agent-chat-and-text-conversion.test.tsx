// @vitest-environment jsdom
import 'reflect-metadata';
import React from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
  convertToAscii,
  stripHtmlValidation,
} from '@gitroom/helpers/utils/strip.html.validation';

const capturedKitProps = vi.hoisted(() => [] as any[]);
const mockMessages = vi.hoisted(() => [] as Array<{ content: unknown }>);

vi.mock('@copilotkit/react-core', () => ({
  CopilotKit: (props: any) => {
    capturedKitProps.push(props);
    return <>{props.children}</>;
  },
  useCopilotAction: () => {},
  useCopilotMessagesContext: () => ({
    messages: [],
    setMessages: vi.fn(),
  }),
}));

vi.mock('@copilotkit/react-ui', () => ({
  CopilotChat: (props: any) => {
    const UserMessage = props.UserMessage;
    return (
      <div data-testid="copilot-chat-mock">
        {mockMessages.map((message, index) => (
          <UserMessage key={index} message={message} />
        ))}
      </div>
    );
  },
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'new' }),
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({
    backendUrl: 'http://api.local',
  }),
}));

vi.mock('@gitroom/frontend/components/agents/agent', () => ({
  PropertiesContext: React.createContext({ properties: [] }),
  MediaPortal: () => null,
}));

vi.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: vi.fn(), closeModal: vi.fn() }),
}));

vi.mock('@gitroom/frontend/components/agents/agent.input', () => ({
  Input: () => null,
}));

vi.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({
  AddEditModal: () => null,
}));

vi.mock('@gitroom/frontend/components/launches/helpers/use.existing.data', () => ({
  ExistingDataContextProvider: ({ children }: any) => <>{children}</>,
}));

vi.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  fromUtc: (value: unknown) => value,
}));

vi.mock('@gitroom/nestjs-libraries/services/make.is', () => ({
  makeId: () => 'id-1',
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback || _key,
}));

vi.mock('@gitroom/helpers/utils/has.extension', () => ({
  hasExtension: () => false,
}));

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () =>
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ messages: [] }),
    })),
}));

import { AgentChat } from '@gitroom/frontend/components/agents/agent.chat';

beforeEach(() => {
  capturedKitProps.length = 0;
  mockMessages.length = 0;
  window.sessionStorage.clear();
  window.sessionStorage.setItem('auth', 'jwt-a');
  window.sessionStorage.setItem('showorg', 'org-a');
});

afterEach(() => {
  cleanup();
});

describe('Ticket 10 Slice 3: S-C3 agent chat escaping before media substitution', () => {
  it('renders hostile string markup as plain text while turning system media lines into video/img elements and keeping auth/showorg headers', () => {
    mockMessages.push({
      content:
        '<img src=x onerror=alert(1)> <script>alert(2)</script> & "quoted" \'single\'\n' +
        '[--Media--]Video: http://media.test/clip.mp4\nImage: http://media.test/pic.png\n[--Media--]\n' +
        '[--integrations--]{"secret":"hidden"}[--integrations--]',
    });

    const { container } = render(<AgentChat />);

    expect(capturedKitProps[0].headers).toEqual({
      auth: 'jwt-a',
      showorg: 'org-a',
    });

    expect(container.querySelectorAll('script')).toHaveLength(0);
    expect(container.querySelectorAll('[onerror]')).toHaveLength(0);

    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute('src')).toBe('http://media.test/pic.png');

    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(1);
    expect(videos[0].querySelector('source')?.getAttribute('src')).toBe(
      'http://media.test/clip.mp4'
    );

    const userText =
      container.querySelector('.copilotKitUserMessage')?.textContent ?? '';
    expect(userText).toContain(
      '<img src=x onerror=alert(1)> <script>alert(2)</script> & "quoted" \'single\''
    );
    expect(userText).not.toContain('hidden');
  });

  it('escapes hostile markup in array content parts and blocks attribute breakout inside media lines', () => {
    mockMessages.push(
      {
        content: [
          { type: 'text', text: '<img src=x onerror=alert(1)> ' },
          { type: 'image', text: '<svg onload=alert(9)>' },
          {
            type: 'text',
            text: 'team note\n[--Media--]Video: http://media.test/a.mp4\nImage: http://media.test/b.png\n[--Media--]',
          },
        ],
      },
      {
        content: 'Image: http://media.test/pic.png" onerror="alert(1)\n',
      }
    );

    const { container } = render(<AgentChat />);

    expect(container.querySelectorAll('svg, script, [onerror], [onload]')).toHaveLength(0);
    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(1);
    expect(videos[0].querySelector('source')?.getAttribute('src')).toBe(
      'http://media.test/a.mp4'
    );

    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute('src')).toBe('http://media.test/b.png');
    expect(imgs[1].getAttribute('src')).toBe(
      'http://media.test/pic.png" onerror="alert(1)'
    );

    const messages = container.querySelectorAll('.copilotKitUserMessage');
    expect(messages[0].textContent).toContain('<img src=x onerror=alert(1)> team note');
    expect(messages[0].textContent).not.toContain('<svg');
  });
});

describe('Ticket 10 Slice 4: Link-preserving text conversion alongside fork entity handling', () => {
  it('keeps bold/underlined links as clickable <a> elements in html mode while preserving fork entity non-decoding and convertImages checks', () => {
    const htmlInput =
      '<p><b><a href="https://example.com/a">https://example.com/a</a></b> ' +
      '<strong><a href="https://example.com/b?x=1&amp;y=2" title="Q &lt; R &amp; &quot;S&quot;">https://example.com/b?x=1&amp;y=2</a></strong> ' +
      '<u><a href="https://example.com/c">https://example.com/c</a></u> &lt;script&gt;</p>' +
      '<img src="https://cdn.example/ok.png" alt="ok">' +
      '<img src="https://cdn.example/bad.png" alt="bad&quot;onerror=alert(1)">';

    const out = stripHtmlValidation(
      'html',
      htmlInput,
      false,
      false,
      false,
      undefined,
      true
    );

    expect(out).toContain('title="Q &lt; R &amp; &quot;S&quot;"');
    expect(out).toContain('&lt;script&gt;');
    expect(out).not.toContain('onerror=alert(1)');

    const frag = JSDOM.fragment(out);
    const links = Array.from(frag.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.com/a',
      'https://example.com/b?x=1&y=2',
      'https://example.com/c',
    ]);
    expect(links.map((a) => a.textContent)).toEqual([
      'https://example.com/a',
      'https://example.com/b?x=1&y=2',
      'https://example.com/c',
    ]);
  });

  it('preserves URLs, anchors, and mentions in plain ASCII during bold/underline conversion', () => {
    const converted = convertToAscii(
      '<strong>Bold https://example.com/a and <a href="https://example.com/b">https://example.com/b</a> and postiz.com/docs <span data-mention-id="m1">@alice</span></strong> ' +
        '<u>Underlined https://example.com/c and <a href="https://example.com/d">https://example.com/d</a></u>'
    );

    expect(converted).toContain('𝗕𝗼𝗹𝗱');
    expect(converted).toContain('U̲n̲d̲e̲r̲l̲i̲n̲e̲d̲');
    expect(converted).toContain('https://example.com/a');
    expect(converted).toContain('<a href="https://example.com/b">https://example.com/b</a>');
    expect(converted).toContain('postiz.com/docs');
    expect(converted).toContain('<span data-mention-id="m1">@alice</span>');
    expect(converted).toContain('https://example.com/c');
    expect(converted).toContain('<a href="https://example.com/d">https://example.com/d</a>');

    const normalized = stripHtmlValidation(
      'normal',
      '<p><b><a href="https://example.com/a">https://example.com/a</a></b></p>' +
        '<p><strong>Bold https://example.com/b</strong></p>' +
        '<p><u>Underlined https://example.com/c</u></p>',
      true
    );
    expect(normalized).toBe(
      'https://example.com/a\n𝗕𝗼𝗹𝗱 https://example.com/b\nU̲n̲d̲e̲r̲l̲i̲n̲e̲d̲ https://example.com/c'
    );
  });
});
