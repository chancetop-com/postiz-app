import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import type { CollaborationDecision } from '@gitroom/helpers/utils/collaboration';
import type { SentInvitationFilters } from '@gitroom/nestjs-libraries/database/prisma/collaboration/sent-invitations';
import { CollaborationService } from '@gitroom/nestjs-libraries/database/prisma/collaboration/collaboration.service';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';

@ApiTags('Collaborations')
@Controller('/collaborations/:id')
export class CollaborationController {
  constructor(private readonly collaborations: CollaborationService) {}

  @Get('accepted')
  @Header('Cache-Control', 'no-store')
  accepted(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query('cursor') cursor?: string,
    @Headers('accept-language') language?: string
  ) {
    return this.collaborations.accepted(org.id, id, cursor, language);
  }

  @Get('pending')
  @Header('Cache-Control', 'no-store')
  pending(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query('cursor') cursor?: string,
    @Headers('accept-language') language?: string
  ) {
    return this.collaborations.pending(org.id, id, cursor, language);
  }

  @Post('respond')
  respond(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() decision: CollaborationDecision,
    @Headers('accept-language') language?: string
  ) {
    return this.collaborations.respond(org.id, id, decision, language);
  }

  @Get('sent')
  @Header('Cache-Control', 'no-store')
  sent(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() { cursor, ...filters }: SentInvitationFilters & { cursor?: string }
  ) {
    return this.collaborations.sent(org.id, id, cursor, filters);
  }

  @Get('sent/:postId')
  @Header('Cache-Control', 'no-store')
  sentDetail(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Headers('accept-language') language?: string
  ) {
    return this.collaborations.sentDetail(org.id, id, postId, language);
  }
}
