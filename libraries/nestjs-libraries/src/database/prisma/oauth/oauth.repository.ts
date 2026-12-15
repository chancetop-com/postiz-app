import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

@Injectable()
export class OAuthRepository {
  constructor(
    private _oauthApp: PrismaRepository<'oAuthApp'>,
    private _oauthAuth: PrismaRepository<'oAuthAuthorization'>,
    private _oauthSelfHosted: PrismaRepository<'oAuthSelfHostedAuthorization'>
  ) {}

  getAppByOrgId(orgId: string) {
    return this._oauthApp.model.oAuthApp.findFirst({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
      include: {
        picture: true,
      },
    });
  }

  getAppByClientId(clientId: string) {
    return this._oauthApp.model.oAuthApp.findFirst({
      where: {
        clientId,
        deletedAt: null,
      },
      include: {
        picture: true,
      },
    });
  }

  createApp(
    orgId: string,
    data: {
      name: string;
      description?: string;
      pictureId?: string;
      redirectUrl: string;
      clientId: string;
      clientSecret: string;
    }
  ) {
    return this._oauthApp.model.oAuthApp.create({
      data: {
        organizationId: orgId,
        name: data.name,
        description: data.description,
        pictureId: data.pictureId,
        redirectUrl: data.redirectUrl,
        clientId: data.clientId,
        clientSecret: data.clientSecret,
      },
      include: {
        picture: true,
      },
    });
  }

  createDynamicApp(data: {
    name: string;
    redirectUrl: string;
    redirectUris: string;
    clientId: string;
    clientSecret?: string;
    tokenEndpointAuthMethod: string;
  }) {
    return this._oauthApp.model.oAuthApp.create({
      data: {
        name: data.name,
        redirectUrl: data.redirectUrl,
        redirectUris: data.redirectUris,
        clientId: data.clientId,
        clientSecret: data.clientSecret,
        tokenEndpointAuthMethod: data.tokenEndpointAuthMethod,
        dynamic: true,
      },
    });
  }

  // Dynamic clients register before the consent screen, so abandoned flows
  // leave orphan rows; prune the ones no user ever authorized
  deleteStaleDynamicApps(olderThan: Date) {
    return this._oauthApp.model.oAuthApp.deleteMany({
      where: {
        dynamic: true,
        createdAt: { lt: olderThan },
        authorizations: { none: {} },
        selfHostedAuthorizations: { none: {} },
      },
    });
  }

  updateApp(
    orgId: string,
    id: string,
    data: {
      name?: string;
      description?: string;
      pictureId?: string | null;
      redirectUrl?: string;
    }
  ) {
    return this._oauthApp.model.oAuthApp.update({
      where: { id, organizationId: orgId, deletedAt: null },
      data,
      include: {
        picture: true,
      },
    });
  }

  async deleteApp(orgId: string) {
    const app = await this._oauthApp.model.oAuthApp.findFirst({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
    });
    if (!app) {
      return null;
    }
    return this._oauthApp.model.oAuthApp.update({
      where: { id: app.id },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  async updateClientSecret(orgId: string, newSecret: string) {
    const app = await this._oauthApp.model.oAuthApp.findFirst({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
    });
    if (!app) {
      return null;
    }
    return this._oauthApp.model.oAuthApp.update({
      where: { id: app.id },
      data: {
        clientSecret: newSecret,
      },
    });
  }

  createAuthorization(data: {
    oauthAppId: string;
    userId: string;
    organizationId: string;
    authorizationCode: string;
    codeExpiresAt: Date;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    redirectUri?: string;
  }) {
    return this._oauthAuth.model.oAuthAuthorization.upsert({
      where: {
        oauthAppId_userId_organizationId: {
          oauthAppId: data.oauthAppId,
          userId: data.userId,
          organizationId: data.organizationId,
        },
      },
      create: {
        oauthAppId: data.oauthAppId,
        userId: data.userId,
        organizationId: data.organizationId,
        authorizationCode: data.authorizationCode,
        codeExpiresAt: data.codeExpiresAt,
        codeChallenge: data.codeChallenge || null,
        codeChallengeMethod: data.codeChallengeMethod || null,
        redirectUri: data.redirectUri || null,
      },
      update: {
        authorizationCode: data.authorizationCode,
        codeExpiresAt: data.codeExpiresAt,
        codeChallenge: data.codeChallenge || null,
        codeChallengeMethod: data.codeChallengeMethod || null,
        redirectUri: data.redirectUri || null,
        accessToken: null,
        revokedAt: null,
      },
    });
  }

  findByCode(encryptedCode: string) {
    return this._oauthAuth.model.oAuthAuthorization.findFirst({
      where: {
        authorizationCode: encryptedCode,
        revokedAt: null,
      },
    });
  }

  consumeCode(
    id: string,
    organizationId: string,
    authorizationCode: string,
    encryptedToken: string
  ) {
    // Verification (including PKCE) precedes this write. Never consume a
    // replaced or already-used code, or exchange for an inactive membership.
    return this._oauthAuth.model.oAuthAuthorization.updateMany({
      where: {
        id,
        organizationId,
        authorizationCode,
        codeExpiresAt: { gt: new Date() },
        revokedAt: null,
        organization: { deletedAt: null },
        oauthApp: { deletedAt: null },
        user: {
          deletedAt: null,
          organizations: { some: { organizationId, disabled: false } },
        },
      },
      data: {
        accessToken: encryptedToken,
        authorizationCode: null,
        codeExpiresAt: null,
        codeChallenge: null,
        codeChallengeMethod: null,
        redirectUri: null,
      },
    });
  }

  findByAccessToken(encryptedToken: string) {
    return this._oauthAuth.model.oAuthAuthorization.findFirst({
      where: {
        accessToken: encryptedToken,
        revokedAt: null,
        organization: {
          deletedAt: null,
        },
        user: {
          deletedAt: null,
        },
      },
      include: {
        oauthApp: {
          select: {
            clientId: true,
            dynamic: true,
            redirectUris: true,
          },
        },
        organization: {
          include: {
            subscription: {
              select: {
                subscriptionTier: true,
                totalChannels: true,
                isLifetime: true,
              },
            },
          },
        },
        user: {
          select: {
            id: true,
            email: true,
            activated: true,
            isSuperAdmin: true,
            providerName: true,
            providerId: true,
            deletedAt: true,
            organizations: {
              where: {
                disabled: false,
              },
              select: {
                organizationId: true,
                role: true,
              },
            },
          },
        },
      },
    });
  }

  getApprovedApps(userId: string) {
    return this._oauthAuth.model.oAuthAuthorization.findMany({
      where: {
        userId,
        revokedAt: null,
        accessToken: { not: null },
      },
      // what the approved apps list shows: the rows hold the token and the
      // app its (encrypted) client secret
      select: {
        id: true,
        createdAt: true,
        oauthApp: {
          select: {
            name: true,
            description: true,
            organizationId: true,
            picture: {
              select: {
                path: true,
                organizationId: true,
                deletedAt: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  revokeAuthorization(userId: string, authId: string) {
    return this._oauthAuth.model.oAuthAuthorization.update({
      where: {
        id: authId,
        userId,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async revokeAllForApp(oauthAppId: string) {
    await this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.updateMany({
      where: {
        oauthAppId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    return this._oauthAuth.model.oAuthAuthorization.updateMany({
      where: {
        oauthAppId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  // holds the instance API key, so only the id comes back
  createSelfHostedAuthorization(data: {
    oauthAppId: string;
    mcpUrl: string;
    apiKey: string;
    email?: string;
    authorizationCode: string;
    codeExpiresAt: Date;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    redirectUri?: string;
  }) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.create({
      select: {
        id: true,
      },
      data: {
        oauthAppId: data.oauthAppId,
        mcpUrl: data.mcpUrl,
        apiKey: data.apiKey,
        email: data.email || null,
        authorizationCode: data.authorizationCode,
        codeExpiresAt: data.codeExpiresAt,
        codeChallenge: data.codeChallenge || null,
        codeChallengeMethod: data.codeChallengeMethod || null,
        redirectUri: data.redirectUri || null,
      },
    });
  }

  // Abandoned consent flows leave rows (and API keys) that never got a token
  deleteAbandonedSelfHostedAuthorizations(olderThan: Date) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.deleteMany(
      {
        where: {
          accessToken: null,
          createdAt: { lt: olderThan },
        },
      }
    );
  }

  findSelfHostedByCode(encryptedCode: string) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.findFirst({
      where: {
        authorizationCode: encryptedCode,
        revokedAt: null,
      },
      select: {
        id: true,
        oauthAppId: true,
        codeExpiresAt: true,
        codeChallenge: true,
        redirectUri: true,
      },
    });
  }

  exchangeSelfHostedCodeForToken(id: string, encryptedToken: string) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.update({
      where: { id },
      select: {
        id: true,
      },
      data: {
        accessToken: encryptedToken,
        authorizationCode: null,
        codeExpiresAt: null,
        codeChallenge: null,
        codeChallengeMethod: null,
        redirectUri: null,
      },
    });
  }

  findSelfHostedByAccessToken(encryptedToken: string) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.findFirst({
      where: {
        accessToken: encryptedToken,
        revokedAt: null,
      },
      select: {
        id: true,
        oauthAppId: true,
        mcpUrl: true,
        apiKey: true,
      },
    });
  }

  findSelfHostedUserInfo(encryptedToken: string) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.findFirst({
      where: {
        accessToken: encryptedToken,
        revokedAt: null,
      },
      select: {
        id: true,
        email: true,
        oauthApp: {
          select: {
            clientId: true,
            dynamic: true,
            redirectUris: true,
          },
        },
      },
    });
  }

  deleteSelfHostedAuthorization(id: string) {
    return this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.deleteMany(
      {
        where: { id },
      }
    );
  }
}
