// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';

afterEach(cleanup);

it('draws the web globe without a square background on a colored bar', () => {
  const { container } = render(
    <PlatformIcon identifier="browser-tiktok" size={20} white />
  );
  const globe = container.querySelector('svg')!;
  expect(globe.getAttribute('aria-label')).toBe('TikTok (Web)');
  // a white globe on a white square would disappear on the purple bar
  expect(globe.classList.contains('text-white')).toBe(true);
  expect(globe.classList.contains('bg-newBgColorInner')).toBe(false);
});

it('keeps the background square behind the web globe elsewhere', () => {
  const { container } = render(
    <PlatformIcon identifier="browser-tiktok" size={20} />
  );
  const globe = container.querySelector('svg')!;
  expect(globe.classList.contains('bg-newBgColorInner')).toBe(true);
  expect(globe.classList.contains('text-white')).toBe(false);
});
