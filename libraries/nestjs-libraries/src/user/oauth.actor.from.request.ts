import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { BrowserChannelActor } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/channel-access';

export const GetOAuthActorFromRequest = createParamDecorator(
  (data: unknown, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    return request.oauthActor as BrowserChannelActor;
  }
);
