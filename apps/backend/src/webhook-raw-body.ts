import type { INestApplication } from '@nestjs/common';
import { raw } from 'express';

const WEBHOOK_RAW_BODY_PREFIXES = [
  '/public/webhooks',
  '/public/direct-messages/tiktok-business',
];

// Platform webhooks and TikTok privacy callbacks verify signatures over exact
// request bytes before parsing (Meta may deliver large comment batches up to
// 5mb). Keep the raw parser wrapped so Nest still registers its global json
// and urlencoded parsers for other routes such as Meta privacy callbacks.
export function registerWebhookRawBody(app: INestApplication) {
  app.use(WEBHOOK_RAW_BODY_PREFIXES, (req: any, res: any, next: any) => {
    raw({ type: '*/*', limit: '5mb' })(req, res, (err?: any) => {
      if (!err && Buffer.isBuffer(req.body)) {
        req.rawBody = req.body;
      }
      next(err);
    });
  });
}
