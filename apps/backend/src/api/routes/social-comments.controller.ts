import { PrivateReplyService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/private-reply.service';
import { DirectMessageService } from '@gitroom/nestjs-libraries/database/prisma/direct-messages/direct-message.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { SocialMentionService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-mention.service';
import { CommentEvents } from '@gitroom/nestjs-libraries/database/prisma/social-comments/comment.events';
import { resolveRequestSessionAuth } from '../../services/auth/auth.middleware';
import type { Request } from 'express';
import {
  Controller,
  createParamDecorator,
  ExecutionContext,
  Put,
  Delete,
  HttpCode,
  UploadedFile,
  UseInterceptors,
  Post,
  Body,
  Sse,
  Req,
  Get,
  Header,
  Param,
  Query,
} from '@nestjs/common';
import { SocialCommentService } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.service';

import type { CommentViewer } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.repository';

const CurrentCommentViewer = createParamDecorator(
  (_: unknown, context: ExecutionContext): CommentViewer => {
    const { org, user, params } = context.switchToHttp().getRequest();
    return {
      organizationId: org.id,
      userId: user.id,
      integrationId: params.integrationId,
    };
  }
);

@Controller('/social-comments/:integrationId')
export class SocialCommentsController {
  constructor(
    private privateReplies: PrivateReplyService,
    private mentions: SocialMentionService,
    private comments: SocialCommentService,
    private messages: DirectMessageService,
    private live: CommentEvents
  ) {}

  @Get('mentions')
  @Header('Cache-Control', 'private, no-store')
  mentionsPage(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown
  ) {
    return this.mentions.list(viewer, query);
  }

  @Get('mentions/order')
  @Header('Cache-Control', 'private, no-store')
  mentionOrder(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown
  ) {
    return this.mentions.order(viewer, query);
  }

  @Post('mentions/send')
  @HttpCode(200)
  sendMention(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.mentions.send(viewer, body);
  }

  @Post('mentions/handling')
  @HttpCode(200)
  handleMentions(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.mentions.handle(viewer, body);
  }

  @Sse('mentions/events')
  mentionEvents(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Req() req: Request
  ) {
    return this.live.stream(
      {
        ...viewer,
        ids: [viewer.integrationId],
        multiplex: true,
        subjectId: resolveRequestSessionAuth(req).id,
      },
      () =>
        this.comments.watermarks(viewer, resolveRequestSessionAuth(req), true)
    );
  }

  @Sse('events')
  events(@CurrentCommentViewer() viewer: CommentViewer, @Req() req: Request) {
    return this.live.stream(
      {
        ...viewer,
        ids: [viewer.integrationId],
        multiplex: true,
        subjectId: resolveRequestSessionAuth(req).id,
      },
      () => this.comments.watermarks(viewer, resolveRequestSessionAuth(req))
    );
  }

  @Get('capabilities')
  @Header('Cache-Control', 'private, no-store')
  capabilities(@CurrentCommentViewer() viewer: CommentViewer) {
    return this.comments.capabilities(viewer);
  }

  @Post('mute')
  mute(@CurrentCommentViewer() viewer: CommentViewer, @Body() body: unknown) {
    return this.comments.mute(viewer, body);
  }

  @Get('blocks')
  @Header('Cache-Control', 'private, no-store')
  blockedUsers(@CurrentCommentViewer() viewer: CommentViewer) {
    return this.comments.blockedUsers(viewer);
  }

  @Post('blocks')
  block(@CurrentCommentViewer() viewer: CommentViewer, @Body() body: unknown) {
    return this.comments.block(viewer, body);
  }

  @Get('keyword-hiding')
  @Header('Cache-Control', 'private, no-store')
  keywordHiding(@CurrentCommentViewer() viewer: CommentViewer) {
    return this.comments.keywordHiding(viewer);
  }

  @Put('keyword-hiding')
  saveKeywordHiding(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.saveKeywordHiding(viewer, body);
  }

  @Post('uploads')
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0 },
    })
  )
  upload(
    @CurrentCommentViewer() viewer: CommentViewer,
    @UploadedFile() file?: Express.Multer.File
  ) {
    return this.comments.upload(viewer, file);
  }

  @Post('send')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 5 },
    })
  )
  send(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown,
    @UploadedFile() image?: { buffer: Buffer; mimetype: string }
  ) {
    return this.comments.send(viewer, body, image);
  }

  @Post('private-reply')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  privateReply(
    @Req() req: Request,
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    const subject = resolveRequestSessionAuth(req);
    return this.privateReplies.send(
      {
        ...viewer,
        subject: subject?.conflictId ? undefined : subject,
      },
      body
    );
  }

  @Get('templates')
  @Header('Cache-Control', 'private, no-store')
  templates(@CurrentCommentViewer() viewer: CommentViewer) {
    return this.comments.templates(viewer);
  }

  @Post('templates')
  createTemplate(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.saveTemplate(viewer, body);
  }

  @Get('templates/:id')
  @Header('Cache-Control', 'private, no-store')
  template(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Param('id') id: string
  ) {
    return this.comments.templates(viewer, id);
  }

  @Put('templates/:id')
  updateTemplate(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    return this.comments.saveTemplate(viewer, body, id);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  deleteTemplate(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Param('id') id: string
  ) {
    return this.comments.deleteTemplate(viewer, id);
  }

  @Post('moderate')
  moderate(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.moderate(viewer, body);
  }

  @Post('bulk-hide/preview')
  previewHide(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.previewHide(viewer, body);
  }

  @Post('bulk-hide')
  bulkHide(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.bulkHide(viewer, body);
  }

  @Post('handling')
  handling(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Body() body: unknown
  ) {
    return this.comments.handle(viewer, body);
  }

  private discussionViewer(req: Request, viewer: CommentViewer) {
    const subject = resolveRequestSessionAuth(req);
    if (!subject?.id || subject.conflictId) return viewer;
    return {
      ...viewer,
      commentLinks: (accountId: string, provider: string, ids: string[]) =>
        this.messages.commentLinks(
          { ...viewer, subject },
          accountId,
          provider,
          ids
        ),
    };
  }

  @Get('target')
  @Header('Cache-Control', 'private, no-store')
  target(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown
  ) {
    return this.comments.target(viewer, query);
  }

  @Get('history')
  @Header('Cache-Control', 'private, no-store')
  history(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown
  ) {
    return this.comments.history(viewer, query);
  }

  @Get('discussion-order')
  @Header('Cache-Control', 'private, no-store')
  discussionOrder(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown,
    @Query('generation') generation: string,
    @Query('post') post?: string
  ) {
    return this.comments.discussionOrder(viewer, generation, query, post);
  }

  @Get('discussions')
  @Header('Cache-Control', 'private, no-store')
  discussions(
    @Req() req: Request,
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query() query: unknown,
    @Query('cursor') cursor?: string,
    @Query('generation') generation?: string,
    @Query('order') order?: string,
    @Query('post') post?: string
  ) {
    return this.comments.discussions(
      this.discussionViewer(req, viewer),
      cursor,
      query,
      generation,
      order,
      post
    );
  }
  @Get('native-post/:reference/:order')
  @Header('Cache-Control', 'private, no-store')
  nativePost(
    @Req() req: Request,
    @CurrentCommentViewer() viewer: CommentViewer,
    @Param('reference') reference: string,
    @Param('order') order: string,
    @Query() query: unknown,
    @Query('cursor') cursor?: string
  ) {
    return this.comments.nativePost(
      this.discussionViewer(req, viewer),
      reference,
      order,
      cursor,
      query
    );
  }

  @Get('replies')
  @Header('Cache-Control', 'private, no-store')
  replies(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query('cursor') cursor: string,
    @Query('generation') generation?: string,
    @Query('order') order?: string
  ) {
    return this.comments.replies(viewer, cursor, generation, order);
  }
  @Get('posts')
  @Header('Cache-Control', 'private, no-store')
  posts(
    @CurrentCommentViewer() viewer: CommentViewer,
    @Query('cursor') cursor?: string,
    @Query('generation') generation?: string,
    @Query() query?: unknown
  ) {
    return this.comments.posts(viewer, cursor, generation, query);
  }
}
