import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Put,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { MerchantCatalogService } from '@gitroom/nestjs-libraries/database/prisma/merchant-catalog/merchant-catalog.service';
import type { BrowserBindingSaveRequest } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';

@Controller('/admin/merchants')
export class AdminMerchantsController {
  constructor(private service: MerchantCatalogService) {}

  private requireOperator(user: User) {
    if (!user?.isSuperAdmin)
      throw new ForbiddenException('Platform operator required');
  }

  @Get()
  list(@GetUserFromRequest() user: User) {
    this.requireOperator(user);
    return this.service.list();
  }

  @Get(':organizationId')
  detail(
    @GetUserFromRequest() user: User,
    @Param('organizationId') organizationId: string
  ) {
    this.requireOperator(user);
    return this.service.detail(organizationId);
  }

  // Candidate windows a worker recently reported. Proxied from the Gateway so
  // the admin page never needs the internal listener address.
  @Get(':organizationId/candidates')
  candidates(
    @GetUserFromRequest() user: User,
    @Param('organizationId') organizationId: string
  ) {
    this.requireOperator(user);
    return this.service.candidates(organizationId);
  }

  // Whole-merchant save: the payload is the complete desired set of bindings
  // plus the ids the operator confirmed removing.
  @Put(':organizationId/bindings')
  saveBindings(
    @GetUserFromRequest() user: User,
    @Param('organizationId') organizationId: string,
    @Body() body: BrowserBindingSaveRequest
  ) {
    this.requireOperator(user);
    return this.service.saveBindings(organizationId, body);
  }
}
