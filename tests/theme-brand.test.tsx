// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import ModeComponent, {
  modeEmitter,
} from '@gitroom/frontend/components/layout/mode.component';

import { NoMediaIcon } from '@gitroom/frontend/components/ui/icons';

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
  it('uses the light empty-media illustration until the user selects dark mode', () => {
    const illustration = () => {
      const { container, unmount } = render(<NoMediaIcon />);
      const image = container.querySelector('svg')!;
      expect(image).not.toBeNull();
      unmount();
      return image;
    };

    const initial = illustration();
    document.cookie = 'mode=light;path=/';
    expect(initial.isEqualNode(illustration())).toBe(true);
    document.cookie = 'mode=dark;path=/';
    expect(initial.isEqualNode(illustration())).toBe(false);
  });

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
