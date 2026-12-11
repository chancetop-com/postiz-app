import { ThrottlerGuard } from '@nestjs/throttler';
import { ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { isIP } from 'node:net';

function clientIp(req: Record<string, any>): string {
  const ip = isIP(req.ip) ? req.ip : req.socket?.remoteAddress;
  if (!ip || !isIP(ip)) return 'unknown';
  // The same network address can reach Express through IPv4 or a mapped
  // IPv6 socket. URL's IPv6 serializer also normalizes alternative spellings.
  return new URL(
    'http://[' + (isIP(ip) === 4 ? '::ffff:' : '') + ip.split('%')[0] + ']'
  ).hostname;
}

const isPublicComment = (method: string, url: string) =>
  method === 'POST' && /^\/public\/posts\/[^/]+\/comments/.test(url);

@Injectable()
export class ThrottlerBehindProxyGuard extends ThrottlerGuard {
  public override async canActivate(
    context: ExecutionContext
  ): Promise<boolean> {
    const { url, method } = context.switchToHttp().getRequest<Request>();
    if (
      (method === 'POST' && url.includes('/public/v1/posts')) ||
      isPublicComment(method, url)
    ) {
      return super.canActivate(context);
    }

    return true;
  }

  protected override async getTracker(
    req: Record<string, any>
  ): Promise<string> {
    if (!req.org) {
      return 'ip_' + clientIp(req);
    }

    return (
      req.org.id + '_' + (req.url.indexOf('/posts') > -1 ? 'posts' : 'other')
    );
  }
}

// route-level guard for public endpoints, keyed by the client address the
// proxy forwards rather than the org the global guard expects
@Injectable()
export class ThrottlerRealIpGuard extends ThrottlerGuard {
  protected override async getTracker(
    req: Record<string, any>
  ): Promise<string> {
    return clientIp(req);
  }
}
