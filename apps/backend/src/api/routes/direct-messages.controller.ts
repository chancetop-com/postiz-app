import { isTikTokPostCursor } from '@gitroom/helpers/utils/direct-message.files';
import { TemplateService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/template.service';
import { ManualReplyService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/manual.reply.service';
import { InboxEvents } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/inbox.events';
import { DirectMessageMediaService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.service';
import { MAX_UPLOAD_IMAGE_BYTES } from '@gitroom/helpers/utils/media.upload';
import { FileInterceptor } from '@nestjs/platform-express';
import { attachmentFilename } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/media.filename';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { resolveRequestSessionAuth } from '../../services/auth/auth.middleware';
import type {
  ChangesQuery,
  ConversationQuery,
  HistoryQuery,
} from '@gitroom/nestjs-libraries/database/prisma/direct-messages/archive.cursor';
import {
  Res,
  UseInterceptors,
  UploadedFile,
  Controller,
  BadRequestException,
  Body,
  Patch,
  Put,
  Delete,
  HttpCode,
  Get,
  Post,
  Query,
  Param,
  Header,
  Req,
  Sse,
} from '@nestjs/common';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { DirectMessageService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.service';

const templateImage = FileInterceptor('image', {
  limits: {
    files: 1,
    fields: 1,
    fileSize: MAX_UPLOAD_IMAGE_BYTES,
    fieldSize: 64 * 1024,
  },
});

function templateBody(body: unknown, file?: Express.Multer.File) {
  if (!file) return body;
  try {
    return JSON.parse((body as { template: string }).template);
  } catch {
    throw new BadRequestException();
  }
}

function templateTarget(
  org: Organization,
  user: { id: string },
  req: Request,
  channel: string
) {
  return {
    org: org.id,
    channel,
    userId: user.id,
    subject: resolveRequestSessionAuth(req),
  };
}

function destination(
  org: Organization,
  user: { id: string },
  req: Request,
  integrationId: string,
  conversationId: string
) {
  return {
    organizationId: org.id,
    userId: user.id,
    subject: resolveRequestSessionAuth(req),
    integrationId,
    conversationId,
  };
}

@Controller('/direct-messages')
export class DirectMessagesController {
  constructor(
    private templates: TemplateService,
    private replies: ManualReplyService,
    private messages: DirectMessageService,
    private media: DirectMessageMediaService,
    private live: InboxEvents
  ) {}

  @Get('templates')
  @Header('Cache-Control', 'private, no-store')
  listTemplates(
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string
  ) {
    return this.templates.list(templateTarget(org, user, req, integrationId));
  }

  @Post('templates')
  @UseInterceptors(templateImage)
  createTemplate(
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @UploadedFile() image: Express.Multer.File,
    @Body() body: unknown
  ) {
    return this.templates.save(
      templateTarget(org, user, req, integrationId),
      templateBody(body, image),
      undefined,
      image
    );
  }

  @Put('templates/:id')
  @UseInterceptors(templateImage)
  editTemplate(
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') id: string,
    @UploadedFile() image: Express.Multer.File,
    @Body() body: unknown
  ) {
    return this.templates.save(
      templateTarget(org, user, req, integrationId),
      templateBody(body, image),
      id,
      image
    );
  }

  @Delete('templates/:id')
  @HttpCode(204)
  removeTemplate(
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') id: string
  ) {
    return this.templates.remove(
      templateTarget(org, user, req, integrationId),
      id
    );
  }

  @Post('labels')
  createLabel(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Body('name') name: unknown,
    @Body('conversationId') conversationId?: string
  ) {
    return this.messages.editLabel(org.id, integrationId, {
      name,
      conversationId,
    });
  }

  @Patch('labels/:labelId')
  renameLabel(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('labelId') labelId: string,
    @Body('name') name: unknown
  ) {
    return this.messages.editLabel(org.id, integrationId, {
      name,
      id: labelId,
    });
  }

  @Delete('labels/:labelId')
  deleteLabel(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('labelId') labelId: string
  ) {
    return this.messages.editLabel(org.id, integrationId, { id: labelId });
  }

  @Put('conversations/:id/labels/:labelId')
  attachLabel(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Param('labelId') labelId: string
  ) {
    return this.messages.setLabel(
      org.id,
      integrationId,
      conversationId,
      labelId,
      true
    );
  }

  @Delete('conversations/:id/labels/:labelId')
  detachLabel(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Param('labelId') labelId: string
  ) {
    return this.messages.setLabel(
      org.id,
      integrationId,
      conversationId,
      labelId,
      false
    );
  }

  @Sse('events')
  events(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Query('integrationId') integrationId: string | string[] | undefined,
    @Req() req: Request
  ) {
    // Older clients can still narrow a stream to one or more channels.
    const ids =
      integrationId === undefined ? undefined : [integrationId].flat();
    if (
      ids &&
      (!ids.length ||
        ids.some((id) => typeof id !== 'string' || !id || id.length > 128))
    ) {
      throw new BadRequestException();
    }
    const subject = resolveRequestSessionAuth(req);
    return this.live.stream(
      {
        ids: ids && [...new Set(ids)],
        multiplex: !ids || ids.length > 1 || req.query.multiplex === '1',
        organizationId: org.id,
        userId: user.id,
        subjectId: subject.id,
      },
      // Verify expiry on every check, including silent streams.
      (channels) =>
        this.messages.watermarks(
          org.id,
          channels,
          user.id,
          resolveRequestSessionAuth(req)
        )
    );
  }

  @Post('recovery')
  recovery(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Query('mode') mode: string,
    @Query('conversationId') conversationId?: string
  ) {
    return this.messages.requestRecovery(
      org.id,
      integrationId,
      mode,
      conversationId
    );
  }

  @Get('conversations')
  @Header('Cache-Control', 'private, no-store')
  conversations(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Query() query: ConversationQuery
  ) {
    return this.messages.conversations(org.id, integrationId, query);
  }

  @Get('conversations/changes')
  @Header('Cache-Control', 'private, no-store')
  changes(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Query() query: ChangesQuery
  ) {
    return this.messages.changes(org.id, integrationId, query);
  }

  @Post('conversations/:id/uploads')
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { files: 1, fields: 0, fileSize: 25 * 1024 * 1024 + 1 },
    })
  )
  upload(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @UploadedFile() file: Express.Multer.File
  ) {
    return this.replies.upload(
      destination(org, user, req, integrationId, conversationId),
      file
    );
  }

  @Post('conversations/:id/messages')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  reply(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Body() body: unknown
  ) {
    return this.replies.send(
      destination(org, user, req, integrationId, conversationId),
      body
    );
  }

  @Post('conversations/:id/messages/:messageId/review')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  review(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Param('messageId') messageId: string,
    @Body() body: unknown
  ) {
    return this.replies.review(
      destination(org, user, req, integrationId, conversationId),
      messageId,
      body
    );
  }

  @Get('conversations/:id/own-posts')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  ownPosts(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Query('cursor') cursor?: string
  ) {
    if (cursor !== undefined && !isTikTokPostCursor(cursor))
      throw new BadRequestException();
    return this.replies.ownPosts(
      destination(org, user, req, integrationId, conversationId),
      cursor
    );
  }

  @Post('conversations/:id/image-capability')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  imageCapability(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string
  ) {
    return this.replies.imageCapability(
      destination(org, user, req, integrationId, conversationId)
    );
  }

  @Post('conversations/:id/reactions')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  react(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Body() body: unknown
  ) {
    return this.replies.react(
      destination(org, user, req, integrationId, conversationId),
      body
    );
  }

  @Post('conversations/:id/typing')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  typing(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Req() req: Request,
    @Query('integrationId') integrationId: string,
    @Param('id') conversationId: string,
    @Body() body: unknown
  ) {
    return this.replies.typing(
      destination(org, user, req, integrationId, conversationId),
      body
    );
  }

  @Post('conversations/:id/read')
  @HttpCode(204)
  read(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') id: string,
    @Body('messageId') messageId: unknown
  ) {
    return this.messages.read(org.id, integrationId, id, messageId);
  }

  @Get('conversations/:id/messages')
  @Header('Cache-Control', 'private, no-store')
  history(
    @GetOrgFromRequest() org: Organization,
    @Query('integrationId') integrationId: string,
    @Param('id') id: string,
    @Query() query: HistoryQuery
  ) {
    return this.messages.messages(org.id, integrationId, id, query);
  }

  @Get(
    'conversations/:conversationId/messages/:messageId/attachments/:attachmentId'
  )
  async attachment(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: { id: string },
    @Query('integrationId') integrationId: string,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Param('attachmentId') attachmentId: string,
    @Query('download') download: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    const owner = {
      ...destination(org, user, req, integrationId, conversationId),
      messageId,
      attachmentId,
    };
    const range = req.headers.range;
    if (req.query.preview === '1' && !range && download !== '1') {
      const preview = await this.media.preview(owner);
      if (preview)
        return res.set('Cache-Control', 'private, no-store').json(preview);
    }
    const { size, body } = await this.media.open(owner, range);
    res.set({
      'Cache-Control': 'private, no-store, no-transform',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    });
    if (!body)
      return res
        .status(416)
        .set('Content-Range', 'bytes */' + size)
        .end();
    const { start, end, length, mime, stream, kind, fileName } = body;
    const name = attachmentFilename(mime, fileName);
    const disposition =
      download === '1' || kind === 'file' ? 'attachment' : 'inline';
    res.set({
      'Content-Type': mime,
      'Content-Disposition':
        disposition +
        '; filename="' +
        attachmentFilename(mime) +
        '"' +
        (name === attachmentFilename(mime)
          ? ''
          : "; filename*=UTF-8''" +
            encodeURIComponent(name).replace(
              /[()]/g,
              (c) => '%' + c.charCodeAt(0).toString(16)
            )),
      'Content-Length': String(length),
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    if (range)
      res
        .status(206)
        .set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    await pipeline(stream, res).catch(() => res.destroy());
  }
}
