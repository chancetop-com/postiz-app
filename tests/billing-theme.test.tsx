// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EmbeddedBilling } from '@gitroom/frontend/components/billing/embedded.billing';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn((_props: unknown) => null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({ CheckoutProvider: checkout }));

afterEach(() => {
  cleanup();
  document.cookie = 'mode=;path=/;max-age=0';
});

it.each([
  ['', '#0e0e0e', '#FFFFFF'],
  ['dark', '#ffffff', '#1E1E1E'],
])('uses the Stripe checkout appearance for the "%s" theme', (mode, text, background) => {
  if (mode) document.cookie = `mode=${mode};path=/`;
  render(<EmbeddedBilling stripe={Promise.resolve({} as never)} secret="local-checkout" />);
  expect(checkout.mock.lastCall?.[0]).toMatchObject({
    options: { elementsOptions: { appearance: { variables: {
      colorText: text, colorBackground: background,
    } } } },
  });
});
