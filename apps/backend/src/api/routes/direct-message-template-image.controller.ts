import { pipeline } from 'node:stream/promises';
import { TemplateService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/template.service';
import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';

@Controller('/public/direct-messages')
export class DirectMessageTemplateImageController {
  constructor(private templates: TemplateService) {}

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
}
