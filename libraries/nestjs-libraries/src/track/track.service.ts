import { Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { trackCookieOptions } from '@gitroom/nestjs-libraries/track/track.cookies';
import { PixelProviderManager } from '@gitroom/nestjs-libraries/track/pixel.provider.manager';
import {
  PixelDelivery,
  PixelEvent,
} from '@gitroom/nestjs-libraries/track/pixel.provider.interface';

export interface BrowserPixelEvent {
  fbclid?: string;
  twclid?: string;
  li_fat_id?: string;
  tt: TrackEnum;
  additional?: Record<string, any>;
}

@Injectable()
export class TrackService {
  constructor(private _pixelProviderManager: PixelProviderManager) {}

  // Sets the visitor cookies and returns the ids the server events are
  // matched with: the visitor id (also the event id the browser pixels get,
  // so the platforms keep one copy) and the ad click / browser ids of every
  // configured platform. Never throws: a cookie or provider failure costs the
  // ids, not the request.
  identify(req: Request, res: Response, body: Record<string, any>) {
    const uniqueId: string = req?.cookies?.track || makeId(10);
    try {
      if (!req?.cookies?.track) {
        res.cookie('track', uniqueId, trackCookieOptions(365, true));
      }

      const identifiers = this._pixelProviderManager
        .getProviders()
        .reduce((all, { name, provider }) => {
          try {
            if (!provider.isEnabled()) return all;
            return { ...all, ...provider.identify(req, res, body || {}) };
          } catch (err) {
            console.error(`Pixel provider ${name} failed to identify:`, err);
            return all;
          }
        }, {} as Record<string, string | undefined>);

      return { uniqueId, identifiers };
    } catch (err) {
      console.error('Pixel failed to identify the visitor:', err);
      return {
        uniqueId,
        identifiers: {} as Record<string, string | undefined>,
      };
    }
  }

  trackBrowserEvent(
    req: Request,
    res: Response,
    body: BrowserPixelEvent,
    ip: string,
    userAgent: string,
    user?: PixelEvent['user']
  ) {
    const { uniqueId, identifiers } = this.identify(req, res, body);
    void this.track({
      eventId: uniqueId,
      event: body?.tt,
      identifiers,
      ip,
      userAgent,
      user,
      value: body?.additional?.value,
      currency: body?.additional?.currency,
    });
    return { track: uniqueId };
  }

  // Sends the event to every configured platform. Never throws and never
  // rejects: a pixel failure (bad token, outage, timeout) must not break the
  // request or the webhook that fired it, so callers fire it in the background.
  async track(event: PixelEvent) {
    const outcomes: Record<string, PixelDelivery> = {};
    try {
      await Promise.all(
        this._pixelProviderManager
          .getProviders()
          .map(async ({ name, provider }) => {
            try {
              outcomes[name] =
                provider.isEnabled() &&
                typeof TrackEnum[event?.event] === 'string'
                  ? await provider.track(event)
                  : 'skipped';
            } catch (err) {
              outcomes[name] = 'rejected';
              console.error(`Pixel provider ${name} failed to send:`, err);
            }
          })
      );
    } catch (err) {
      console.error('Pixel provider lookup failed:', err);
    }
    return outcomes;
  }
}
