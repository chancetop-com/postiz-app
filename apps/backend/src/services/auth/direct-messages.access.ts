import { MiddlewareConsumer } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import {
  directMessagesAutomationsEnabled,
  directMessagesEnabled,
} from '@gitroom/helpers/utils/automations.enabled';

// Runs after dashboard authentication. Public, signed callbacks and deletion
// live under /public and must remain reachable independently of inbox access.
export function protectDirectMessages(consumer: MiddlewareConsumer) {
  consumer
    .apply(
      (
        req: Request & { org?: { id: string }; user?: { id: string } },
        res: Response,
        next: NextFunction
      ) => {
        if (!directMessagesEnabled()) return res.sendStatus(404);
        if (!req.user?.id || !req.org?.id) return res.sendStatus(403);
        const read = req.method === 'GET' || req.method === 'HEAD';
        if (!read && !directMessagesAutomationsEnabled()) {
          return res
            .status(403)
            .json({
              message: 'Direct Messages is read-only.',
              serverTime: new Date(),
              reason: 'read_only',
              eligibility: {
                allowed: false,
                reason: 'read_only',
                deadline: null,
              },
            });
        }
        next();
      }
    )
    .forRoutes('direct-messages/{*path}');
}
