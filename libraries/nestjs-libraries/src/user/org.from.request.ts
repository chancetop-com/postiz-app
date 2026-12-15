import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Organization, Role } from '@prisma/client';

export type PolicyOrganization = Organization & {
  users: { role: Role }[];
};

export const GetOrgFromRequest = createParamDecorator(
  (data: unknown, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    return request.org;
  }
);
