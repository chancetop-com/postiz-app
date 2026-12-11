// @vitest-environment jsdom
import React, { type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { useTrack } from '@gitroom/react/helpers/use.track';
import {
  useVariables,
  VariableContextComponent,
} from '@gitroom/react/helpers/variable.context';

function CheckoutPixels({ children }: PropsWithChildren) {
  return (
    <VariableContextComponent
      {...useVariables()}
      facebookPixel="fb-pixel"
      xPixel="x-pixel"
      xPixelEvents="InitiateCheckout:checkout"
      linkedinPixel="li-pixel"
      linkedinPixelEvents="InitiateCheckout:22"
    >
      {children}
    </VariableContextComponent>
  );
}

afterEach(() => vi.unstubAllGlobals());

it('uses the checkout event ID from the backend for all three browser pixels', async () => {
  const fetchEvent = vi.fn(async () => Response.json({ track: 'checkout-42' }));
  const fbq = vi.fn();
  const twq = vi.fn();
  const lintrk = vi.fn();
  vi.stubGlobal('fetch', fetchEvent);
  vi.stubGlobal('fbq', fbq);
  vi.stubGlobal('twq', twq);
  vi.stubGlobal('lintrk', lintrk);

  const { result } = renderHook(useTrack, { wrapper: CheckoutPixels });
  const purchase = { value: 12.34, currency: 'usd' };
  await result.current(TrackEnum.InitiateCheckout, purchase);

  expect(fetchEvent).toHaveBeenCalledWith(
    '/public/t',
    expect.objectContaining({ method: 'POST' })
  );
  expect(fbq).toHaveBeenCalledWith('track', 'InitiateCheckout', purchase, {
    eventID: 'checkout-42',
  });
  expect(twq).toHaveBeenCalledWith('event', 'tw-x-pixel-checkout', {
    ...purchase,
    conversion_id: 'checkout-42',
  });
  expect(lintrk).toHaveBeenCalledWith('track', {
    conversion_id: '22',
    event_id: 'checkout-42-InitiateCheckout',
    conversion_value: 12.34,
    conversion_currency: 'USD',
  });
});
