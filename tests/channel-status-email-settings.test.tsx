// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { SWRConfig } from 'swr';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import {
  defaultNS,
  fallbackLng,
  languages,
} from '@gitroom/react/translation/i18n.config';

const { requestMock, toasterShowMock } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  toasterShowMock: vi.fn(),
}));

vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => requestMock,
}));

vi.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: toasterShowMock }),
}));

import EmailNotificationsComponent from '@gitroom/frontend/components/settings/email-notifications.component';

const LOCALES_ROOT = path.resolve(
  import.meta.dirname,
  '../libraries/react-shared-libraries/src/translation/locales'
);

function messages(locale: string) {
  const file = path.resolve(LOCALES_ROOT, locale, 'translation.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function renderSettings(lng: string) {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    supportedLngs: languages,
    fallbackLng,
    defaultNS,
    // Leave French out to exercise fallback even after translations ship.
    resources: {
      en: { [defaultNS]: messages('en') },
      zh: { [defaultNS]: messages('zh') },
    },
  });

  return render(
    <I18nextProvider i18n={instance}>
      <SWRConfig value={{ provider: () => new Map() }}>
        <EmailNotificationsComponent />
      </SWRConfig>
    </I18nextProvider>
  );
}

beforeEach(() => {
  requestMock.mockReset();
  toasterShowMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('EmailNotificationsComponent channel-status email toggle', () => {
  it('loads the saved channel preference and changes only that preference', async () => {
    const settings = {
      sendSuccessEmails: true,
      sendFailureEmails: true,
      sendStreakEmails: true,
      sendInfoEmails: false,
    };
    const writes: unknown[] = [];
    requestMock.mockImplementation(async (url: string, init?: RequestInit) => {
      expect(url).toBe('/user/email-notifications');
      if (!init?.method || init.method === 'GET')
        return Response.json(settings);
      expect(init.method).toBe('POST');
      writes.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 201 });
    });

    await renderSettings('en');
    await screen.findByText(messages('en').info_emails);
    // The only saved opt-out must become visible after the fetch. The
    // switches currently have no accessible names and may be reordered.
    const toggle = await screen.findByRole('switch', { checked: false });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(writes).toEqual([{ ...settings, sendInfoEmails: true }])
    );
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toasterShowMock).toHaveBeenCalledWith(
      messages('en').settings_updated,
      'success'
    );

    fireEvent.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual(settings);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('renders Chinese copy and falls back to English for a missing translation', async () => {
    requestMock.mockImplementation(async () =>
      Response.json({
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: true,
      })
    );

    await renderSettings('zh');
    await screen.findByText('渠道状态邮件');
    expect(
      screen.getByText(messages('zh').info_emails_description)
    ).toBeTruthy();

    cleanup();
    await renderSettings('fr');
    await screen.findByText('Channel Status Emails');
    expect(
      screen.getByText(messages('en').info_emails_description)
    ).toBeTruthy();
  });
});
