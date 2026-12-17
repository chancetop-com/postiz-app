import { pipeline } from 'node:stream/promises';
import { TemplateService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/template.service';
import { DirectMessageDeletionService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/deletion.service';
import {
  Controller,
  Post,
  Param,
  Req,
  Res,
  Get,
  RawBodyRequest,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Controller('/public/direct-messages')
export class DirectMessagePrivacyController {
  constructor(
    private deletion: DirectMessageDeletionService,
    private templates: TemplateService
  ) {}

  // Only attached template images have a public URL. No arbitrary storage
  // path, private conversation ID or Azure credential is accepted here.
  @Get('/template-images/:id')
  async image(@Param('id') id: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const image = await this.templates.image(id);
    res.setHeader('Content-Type', image.type);
    res.setHeader('Content-Length', image.size);
    await pipeline(image.body, res);
  }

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
  async privacyStatus(@Param('code') code: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const result = await this.deletion.status(code);
    return result ? res.status(200).json(result) : res.status(404).send();
  }
}
