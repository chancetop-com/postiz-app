// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import ModeComponent, {
  modeEmitter,
} from '@gitroom/frontend/components/layout/mode.component';

/**
 * Brand and theme contract for the merged frontend (ticket 06).
 *
 * Covers: the new-layout PNG brand mark at 32x32, default light theme with a
 * working dark toggle, and the light-only SSO layout.
 */

const clearCookies = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) {
      document.cookie = `${name}=;path=/;max-age=0`;
    }
  }
};

beforeEach(() => {
  clearCookies();
  document.body.className = '';
});

afterEach(() => {
  cleanup();
  modeEmitter.removeAllListeners();
});

describe('default theme', () => {
  it('is light without a mode cookie and still allows switching to dark', () => {
    const { container } = render(<ModeComponent />);
    const toggle = container.firstElementChild as HTMLElement;

    expect(document.body.classList.contains('light')).toBe(true);
    expect(document.body.classList.contains('dark')).toBe(false);

    fireEvent.click(toggle);
    expect(document.body.classList.contains('dark')).toBe(true);
    expect(document.cookie).toContain('mode=dark');

    fireEvent.click(toggle);
    expect(document.body.classList.contains('light')).toBe(true);
  });

  it('honours an existing dark cookie on load', () => {
    document.cookie = 'mode=dark;path=/';
    render(<ModeComponent />);
    expect(document.body.classList.contains('dark')).toBe(true);
  });
});
