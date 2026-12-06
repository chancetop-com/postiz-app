import {
  getActor,
  getAuth,
} from '@gitroom/nestjs-libraries/chat/async.storage';
import type { BrowserChannelActor } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/channel-access';

export const checkAuth = (
  inputData: any,
  context: any
) => {
  const auth = getAuth();
  const authInfo = context?.mcp?.extra?.authInfo || auth;
  if (authInfo && context?.requestContext) {
    (context.requestContext as any).set(
      'organization',
      JSON.stringify(authInfo)
    );
    (context.requestContext as any).set('ui', 'false');
    const actor = getActor();
    if (actor !== undefined) {
      (context.requestContext as any).set('user', JSON.stringify(actor));
    }
  }
};

export const actorFrom = (context: any): BrowserChannelActor => {
  const raw = (context?.requestContext as any)?.get?.('user');
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as BrowserChannelActor;
    } catch {
      return null;
    }
  }
  return raw as BrowserChannelActor;
};
