import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Prisma, Role, ShortLinkPreference, SubscriptionTier } from '@prisma/client';
import { ConflictException, Injectable } from '@nestjs/common';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { ssoMerchantOwnerWhere } from '../browser-publishing/channel-access';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';

@Injectable()
export class OrganizationRepository {
  constructor(
    private _organization: PrismaRepository<'organization' | '$transaction'>,
    private _userOrg: PrismaRepository<'userOrganization'>,
    private _user: PrismaRepository<'user' | 'acceptedOrganizationInvite'>,
    private _oauthAuth: PrismaRepository<'oAuthAuthorization'>
  ) {}

  createMaxUser(id: string, name: string, saasName: string, email: string) {
    return this._organization.model.organization.create({
      select: {
        id: true,
        apiKey: true,
      },
      data: {
        name: name ? `${name}###${id}` : `Unnamed User###${id}`,
        apiKey: AuthService.fixedEncryption(makeSecureId(20)),
        isTrailing: false,
        subscription: {
          create: {
            totalChannels: 1000000,
            subscriptionTier: 'ULTIMATE',
            isLifetime: true,
            period: 'YEARLY',
          },
        },
        users: {
          create: {
            role: Role.SUPERADMIN,
            user: {
              create: {
                activated: true,
                email: email
                  ? email.split('@').join(`+${saasName}@`)
                  : `${saasName}+` + makeId(10) + '@postiz.com',
                name: name ? `${name}###${id}` : `Unnamed User###${id}`,
                providerName: 'LOCAL',
                password: AuthService.hashPassword(makeSecureId(500)),
                timezone: 0,
              },
            },
          },
        },
      },
    });
  }

  getOrgByApiKey(api: string) {
    return this._organization.model.organization.findFirst({
      where: {
        apiKey: api,
        deletedAt: null,
      },
      include: {
        subscription: {
          select: {
            subscriptionTier: true,
            totalChannels: true,
            isLifetime: true,
          },
        },
      },
    });
  }

  getCount() {
    return this._organization.model.organization.count();
  }

  // The org's owner (an invite only ever grants USER or ADMIN), so inviting a
  // super admin into an org can't turn its API key into the super-admin API
  getSuperAdminUser(orgId: string) {
    return this._userOrg.model.userOrganization.findFirst({
      where: {
        organizationId: orgId,
        disabled: false,
        role: Role.SUPERADMIN,
        user: {
          isSuperAdmin: true,
          deletedAt: null,
        },
      },
    });
  }

  getPrivilegedNonSuperAdminUser(orgId: string) {
    return this._userOrg.model.userOrganization.findFirst({
      where: {
        organizationId: orgId,
        disabled: false,
        role: {
          in: [Role.SUPERADMIN, Role.ADMIN],
        },
        user: {
          isSuperAdmin: false,
          deletedAt: null,
        },
      },
    });
  }

  getUserOrg(id: string) {
    return this._userOrg.model.userOrganization.findFirst({
      where: {
        id,
        disabled: false,
        organization: { deletedAt: null },
      },
      select: {
        user: true,
        organization: {
          include: {
            users: {
              select: {
                id: true,
                disabled: true,
                role: true,
                userId: true,
              },
            },
            subscription: {
              select: {
                subscriptionTier: true,
                totalChannels: true,
                isLifetime: true,
              },
            },
          },
        },
      },
    });
  }

  getImpersonateUser(name: string) {
    return this._userOrg.model.userOrganization.findMany({
      where: {
        OR: [
          {
            organizationId: {
              contains: name,
            },
          },
          {
            organization: {
              OR: [
                {
                  paymentId: {
                    equals: name,
                  },
                },
                {
                  subscription: {
                    identifier: {
                      equals: name,
                    },
                  },
                },
                {
                  Integration: {
                    some: {
                      id: name,
                    },
                  },
                },
                {
                  post: {
                    some: {
                      id: name,
                    },
                  },
                },
              ],
            },
          },
          {
            user: {
              OR: [
                {
                  name: {
                    contains: name,
                    mode: 'insensitive',
                  },
                },
                {
                  email: {
                    contains: name,
                    mode: 'insensitive',
                  },
                },
                {
                  id: {
                    contains: name,
                  },
                },
              ],
            },
          },
        ],
      },
      select: {
        id: true,
        role: true,
        disabled: true,
        organization: {
          select: {
            id: true,
            name: true,
            paymentId: true,
            deletedAt: true,
            subscription: {
              select: {
                subscriptionTier: true,
                identifier: true,
                isLifetime: true,
                period: true,
                cancelAt: true,
              },
            },
          },
        },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            activated: true,
            providerName: true,
            deletedAt: true,
          },
        },
      },
    });
  }

  updateApiKey(orgId: string) {
    return this._organization.model.organization.update({
      where: {
        id: orgId,
      },
      data: {
        apiKey: AuthService.fixedEncryption(makeSecureId(20)),
      },
      select: {
        id: true,
      },
    });
  }

  getSsoWorkspaces(userId: string | undefined, merchantId: string) {
    return this._organization.model.organization.findMany({
      where: {
        deletedAt: null,
        OR: [
          // A binding can survive a missing account. Do not provision a
          // second workspace or sign in as a different owner in that case.
          { browserPublishing: { merchantId } },
          ...(userId ? [{ users: { some: { ...ssoMerchantOwnerWhere, userId } } }] : []),
        ],
      },
      take: 2, // More than one match is ambiguous.
      select: {
        id: true,
        browserPublishing: { select: { merchantId: true } },
        users: {
          where: ssoMerchantOwnerWhere,
          select: {
            userId: true,
            user: {
              select: { providerId: true, providerName: true, email: true },
            },
          },
        },
      },
    });
  }

  async getOrgsByUserId(userId: string) {
    return this._organization.model.organization.findMany({
      where: {
        deletedAt: null,
        users: {
          some: {
            userId,
          },
        },
      },
      include: {
        users: {
          where: {
            userId,
          },
          select: {
            disabled: true,
            role: true,
          },
        },
        subscription: {
          select: {
            subscriptionTier: true,
            totalChannels: true,
            isLifetime: true,
            createdAt: true,
          },
        },
      },
    });
  }

  async getOrgById(id: string) {
    return this._organization.model.organization.findUnique({
      where: {
        id,
      },
    });
  }

  getOrgByIdWithSubscription(id: string) {
    return this._organization.model.organization.findUnique({
      where: {
        id,
      },
      include: {
        subscription: {
          select: {
            subscriptionTier: true,
            totalChannels: true,
            isLifetime: true,
            createdAt: true,
          },
        },
      },
    });
  }

  async getAccountOverview(orgId: string) {
    const [organization, members] = await Promise.all([
      this._organization.model.organization.findUnique({
        where: {
          id: orgId,
        },
        select: {
          id: true,
          name: true,
          createdAt: true,
          deletedAt: true,
          allowTrial: true,
          isTrailing: true,
          subscription: {
            select: {
              subscriptionTier: true,
              period: true,
              identifier: true,
              totalChannels: true,
              isLifetime: true,
              cancelAt: true,
              createdAt: true,
              updatedAt: true,
              deletedAt: true,
            },
          },
        },
      }),
      this._userOrg.model.userOrganization.findMany({
        where: {
          organizationId: orgId,
        },
        orderBy: {
          createdAt: 'asc',
        },
        select: {
          role: true,
          disabled: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              email: true,
              activated: true,
              providerName: true,
              lastOnline: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);

    if (!organization) {
      return null;
    }

    const owner = members.find((member) => member.role === Role.SUPERADMIN);
    const lastOnlineMax = members.reduce<Date | null>(
      (latest, member) =>
        !latest || member.user.lastOnline > latest
          ? member.user.lastOnline
          : latest,
      null
    );

    return {
      organization: {
        id: organization.id,
        name: organization.name,
        createdAt: organization.createdAt,
        deletedAt: organization.deletedAt,
        allowTrial: organization.allowTrial,
        isTrailing: organization.isTrailing,
      },
      subscription: organization.subscription || null,
      owner: owner
        ? {
            ...owner.user,
            role: owner.role,
            memberSince: owner.createdAt,
          }
        : null,
      users: {
        total: members.length,
        activated: members.filter((member) => member.user.activated).length,
        disabled: members.filter((member) => member.disabled).length,
        lastOnlineMax,
      },
    };
  }

  getUsersByEmail(email: string) {
    return this._user.model.user.findMany({
      where: {
        email,
      },
    });
  }

  async getActiveMembership(userId: string, organizationId: string) {
    const membership = await this._userOrg.model.userOrganization.findFirst({
      where: {
        userId,
        organizationId,
        disabled: false,
        organization: { deletedAt: null },
      },
      select: { organizationId: true },
    });
    return membership || false;
  }

  async activationInvitation(userId: string, inviteId: string) {
    const receipt =
      await this._user.model.acceptedOrganizationInvite.findUnique({
        where: { userId_inviteId: { userId, inviteId } },
      });
    if (receipt?.organizationId) {
      return {
        addedOrg: await this.getActiveMembership(
          userId,
          receipt.organizationId
        ),
      };
    }
    // Older invitations stored only an opaque ID. When several memberships
    // survive, let the recipient identify their workspace after activation.
    const memberships = await this._userOrg.model.userOrganization.findMany({
      where: { userId, disabled: false, organization: { deletedAt: null } },
      select: { organization: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      addedOrg: false as const,
      organizations:
        memberships.length > 1
          ? memberships.map(({ organization }) => organization)
          : undefined,
    };
  }

  async addUserToOrg(
    userId: string,
    id: string,
    orgId: string,
    role: 'USER' | 'ADMIN'
  ) {
    const checkIfInviteExists = await this._user.model.user.findFirst({
      where: {
        inviteId: id,
      },
    });

    const receipt =
      await this._user.model.acceptedOrganizationInvite.findUnique({
        where: { userId_inviteId: { userId, inviteId: id } },
      });
    if (checkIfInviteExists || receipt) {
      return false;
    }

    const checkIfMemberExists =
      await this._userOrg.model.userOrganization.findFirst({
        where: {
          userId,
          organizationId: orgId,
        },
      });

    if (checkIfMemberExists) {
      return false;
    }

    const checkForSubscription =
      await this._organization.model.organization.findFirst({
        where: {
          id: orgId,
          deletedAt: null,
        },
        select: {
          subscription: true,
        },
      });

    if (
      !checkForSubscription ||
      (process.env.STRIPE_PUBLISHABLE_KEY &&
        checkForSubscription.subscription?.subscriptionTier ===
          SubscriptionTier.STANDARD)
    ) {
      return false;
    }

    await this.revokeOAuthAuthorizations(orgId, userId);

    const user = await this._user.model.user.findUniqueOrThrow({
      where: { id: userId },
      select: { inviteId: true },
    });
    try {
      await this._user.model.user.update({
        where: { id: userId },
        data: {
          inviteId: id,
          organizations: { create: { role, organizationId: orgId } },
          acceptedInvites: {
            create: { inviteId: id, organizationId: orgId },
            ...(user.inviteId
              ? {
                  createMany: {
                    data: [{ inviteId: user.inviteId }],
                    skipDuplicates: true,
                  },
                }
              : {}),
          },
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      )
        return false;
      throw err;
    }

    return { organizationId: orgId };
  }

  async createOrgAndUser(
    body: Omit<CreateOrgUserDto, 'providerToken'> & { providerId?: string },
    hasEmail: boolean,
    ip: string,
    userAgent: string
  ) {
    return this._organization.model.organization.create({
      data: {
        name: body.company,
        apiKey: AuthService.fixedEncryption(makeSecureId(20)),
        allowTrial: true,
        isTrailing: true,
        users: {
          create: {
            role: Role.SUPERADMIN,
            user: {
              create: {
                activated: body.provider !== 'LOCAL' || !hasEmail,
                email: body.email,
                password: body.password
                  ? AuthService.hashPassword(body.password)
                  : '',
                providerName: body.provider,
                providerId: body.providerId || '',
                timezone: 0,
                ip,
                agent: userAgent,
              },
            },
          },
        },
      },
      select: {
        id: true,
        users: {
          select: {
            user: true,
          },
        },
      },
    });
  }

  getOrgByCustomerId(customerId: string) {
    return this._organization.model.organization.findFirst({
      where: {
        paymentId: customerId,
      },
    });
  }

  async setStreak(organizationId: string, type: 'start' | 'end') {
    try {
      await this._organization.model.organization.update({
        where: {
          id: organizationId,
          ...(type === 'start'
            ? {
                streakSince: null,
              }
            : {}),
        },
        data: {
          ...(type === 'end' ? { streakSince: null } : {}),
          ...(type === 'start' ? { streakSince: new Date() } : {}),
        },
      });
    } catch (err) {}
  }

  async getLastPublishDate(organizationId: string) {
    // Still publishing, or about to: a post scheduled exactly a day after the
    // previous one must not end the streak
    const lookahead = Date.now() + 5 * 60 * 1000;
    const [org, recurring] = await Promise.all([
      this._organization.model.organization.findUnique({
        where: {
          id: organizationId,
        },
        select: {
          post: {
            where: {
              deletedAt: null,
              parentPostId: null,
              intervalInDays: null,
              OR: [
                { state: 'PUBLISHED' },
                { state: 'QUEUE', publishDate: { lte: new Date(lookahead) } },
              ],
            },
            orderBy: {
              publishDate: 'desc',
            },
            take: 1,
            select: {
              publishDate: true,
            },
          },
        },
      }),
      // Recurring posts keep their first publishDate and are republished on
      // the interval grid, count their latest occurrence instead
      this._organization.model.organization.findUnique({
        where: {
          id: organizationId,
        },
        select: {
          post: {
            where: {
              deletedAt: null,
              parentPostId: null,
              intervalInDays: { not: null },
              state: { in: ['PUBLISHED', 'QUEUE'] },
              publishDate: { lte: new Date(lookahead) },
            },
            select: {
              publishDate: true,
              intervalInDays: true,
            },
          },
        },
      }),
    ]);

    const dates = [
      ...(org?.post || []).map((p) => p.publishDate.getTime()),
      ...(recurring?.post || []).map((p) => {
        const first = p.publishDate.getTime();
        const interval = p.intervalInDays * 24 * 60 * 60 * 1000;
        return first + Math.floor((lookahead - first) / interval) * interval;
      }),
    ];

    // Never in the future, the streak workflow sleeps until a day after it
    return dates.length ? Math.min(Math.max(...dates), Date.now()) : null;
  }

  async getTeam(orgId: string) {
    return this._organization.model.organization.findUnique({
      where: {
        id: orgId,
      },
      select: {
        users: {
          select: {
            role: true,
            user: {
              select: {
                email: true,
                id: true,
                sendSuccessEmails: true,
                sendFailureEmails: true,
                sendStreakEmails: true,
              },
            },
          },
        },
      },
    });
  }

  getAllUsersOrgs(orgId: string, activeOnly = false) {
    return this._organization.model.organization.findUnique({
      where: {
        id: orgId,
      },
      select: {
        users: {
          ...(activeOnly && {where:{disabled:false}}),
          select: {
            user: {
              select: {
                email: true,
                id: true,
                sendSuccessEmails: true,
                sendFailureEmails: true,
                sendInfoEmails: true,
              },
            },
          },
        },
      },
    });
  }

  deleteOrganization(
    organizationId: string,
    ownerId: string,
    retireIntegrations: (tx: Prisma.TransactionClient) => Promise<void>
  ) {
    return this._organization.model.$transaction(async (tx) => {
      const active = await tx.$queryRaw<{ id: string }[]>
        `SELECT id FROM "Organization" WHERE id = ${organizationId}
          AND "deletedAt" IS NULL FOR UPDATE`;
      if (!active.length) return;
      // Recheck after billing I/O. Never convert a team departure into
      // a workspace deletion after an ownership change.
      const members = await tx.$queryRaw<{ userId: string; role: Role }[]>
        `SELECT "userId", role FROM "UserOrganization"
           WHERE "organizationId" = ${organizationId} FOR UPDATE`;
      const owners = members.filter((member) => member.role === Role.SUPERADMIN);
      if (owners.length !== 1 || owners[0].userId !== ownerId)
        throw new ConflictException('Workspace ownership changed');

      const request = await tx.directMessageDeletion.create({
        data: { organizationId, scope: 'workspace' },
        select: { id: true },
      });
      const channels = await tx.directMessageCapability.findMany({
        where: { organizationId },
        select: { integrationId: true, syncSeq: true },
      });
      const others = { organizationId, userId: { not: ownerId } };
      await tx.oAuthAuthorization.updateMany({
        where: { ...others, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.userOrganization.deleteMany({ where: others });
      await retireIntegrations(tx);
      await tx.organization.update({
        where: { id: organizationId },
        data: { deletedAt: new Date() },
      });
      return { id: request.id, channels };
    }, { timeout: 60000 });
  }

  updateTeamMemberRole(orgId: string, userId: string, role: 'USER' | 'ADMIN') {
    return this._userOrg.model.userOrganization.update({
      where: {
        userId_organizationId: {
          userId,
          organizationId: orgId,
        },
      },
      data: {
        role,
      },
      select: {
        id: true,
      },
    });
  }

  private revokeOAuthAuthorizations(orgId: string, userId: string) {
    return this._oauthAuth.model.oAuthAuthorization.updateMany({
      where: {
        organizationId: orgId,
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async deleteTeamMember(orgId: string, userId: string) {
    await this.revokeOAuthAuthorizations(orgId, userId);

    return this._userOrg.model.userOrganization.delete({
      where: {
        userId_organizationId: {
          userId,
          organizationId: orgId,
        },
      },
    });
  }

  disableOrEnableNonSuperAdminUsers(orgId: string, disable: boolean) {
    return this._userOrg.model.userOrganization.updateMany({
      where: {
        organizationId: orgId,
        role: {
          not: Role.SUPERADMIN,
        },
      },
      data: {
        disabled: disable,
      },
    });
  }

  getShortlinkPreference(orgId: string) {
    return this._organization.model.organization.findUnique({
      where: {
        id: orgId,
      },
      select: {
        shortlink: true,
      },
    });
  }

  getAutoLinkPreview(orgId: string) {
    return this._organization.model.organization.findUnique({
      where: {
        id: orgId,
      },
      select: {
        autoLinkPreview: true,
      },
    });
  }

  updateAutoLinkPreview(orgId: string, autoLinkPreview: boolean) {
    return this._organization.model.organization.update({
      where: {
        id: orgId,
      },
      data: {
        autoLinkPreview,
      },
      select: {
        autoLinkPreview: true,
      },
    });
  }

  updateShortlinkPreference(orgId: string, shortlink: ShortLinkPreference) {
    return this._organization.model.organization.update({
      where: {
        id: orgId,
      },
      data: {
        shortlink,
      },
    });
  }
}
