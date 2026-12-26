import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import {
  Controller,
  Get,
  Param,
  Post,
  RawBodyRequest,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { privacyStatusPage } from './privacy-status.page';

@Controller('/public/privacy')
export class PlatformPrivacyController {
  constructor(private deletion: DirectMessageDeletionService) {}

  @Post('/:platform/:action')
  async privacyCallback(
    @Param('platform') platform: string,
    @Param('action') action: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response
  ) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const receipt = await this.deletion.callback(platform, action, req);
      return receipt ? res.status(200).json(receipt) : res.status(403).send();
    } catch {
      return res.status(503).send();
    }
  }

  @Get('/status/:code')
  async privacyStatus(
    @Param('code') code: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    res.vary('Accept');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const result = await this.deletion.status(code);
    if (!result) return res.status(404).send();
    if (req.accepts(['json', 'html']) !== 'html') return res.json(result);
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    );
    return res.type('html').send(privacyStatusPage(result.status, code));
  }
}
