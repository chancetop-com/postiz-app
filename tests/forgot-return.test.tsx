// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: '', isGeneral: true, isSecured: true }),
}));

vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { ForgotReturn } from '@gitroom/frontend/components/auth/forgot-return';

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ForgotReturn password reset entry', () => {
  it('shows the success message when the reset endpoint returns reset=true', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ reset: true }));
    vi.stubGlobal('fetch', fetchMock);

    render(<ForgotReturn token="valid-reset-token" />);

    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'new-secret-123' },
    });
    fireEvent.change(screen.getByPlaceholderText('Repeat Password'), {
      target: { value: 'new-secret-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(
        screen.getByText(/We successfully reset your password/i)
      ).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/auth/forgot-return',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('shows the expired-link error instead of success when reset=false', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ reset: false }));
    vi.stubGlobal('fetch', fetchMock);

    render(<ForgotReturn token="expired-reset-token" />);

    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'new-secret-123' },
    });
    fireEvent.change(screen.getByPlaceholderText('Repeat Password'), {
      target: { value: 'new-secret-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(
        screen.getByText('Your password reset link has expired. Please try again.')
      ).toBeTruthy();
    });
    expect(
      screen.queryByText(/We successfully reset your password/i)
    ).toBeNull();
  });
});
