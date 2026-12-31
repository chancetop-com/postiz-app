import { retireComments } from '../social-comments/retire';
import { instagramAccountId } from '@gitroom/nestjs-libraries/integrations/social/instagram.account';
import {
  identifyPendingPageCleanup,
  retireChannel,
} from '../direct-messages/deletion.repository';
import {
  directMessagesEnabled,
  isMetaDirectMessageProvider,
} from '@gitroom/helpers/utils/automations.enabled';
import type { DirectMessageObservation } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  availableBrowserChannel,
  BrowserChannelActor,
  officialChannel,
  postableChannel,
  postableChannelFor,
} from '../browser-publishing/channel-access';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import dayjs from 'dayjs';
import { Integration, Prisma } from '@prisma/client';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import {
  ENCRYPTED_PREFIX,
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

export interface ConnectLinkBinding {
  migration?: Pick<Integration, 'id' | 'internalId' | 'providerIdentifier'>;
  rootInternalId?: string;
  channelLimit?: number;
  appScopedId?: string;
  scopes?: string[];
  dashboard?: boolean;
  selectedPage?: {
    login: Pick<Integration, 'id' | 'credentialRevision'>;
    target: Pick<
      Integration,
      | 'id'
      | 'credentialRevision'
      | 'disabled'
      | 'refreshNeeded'
      | 'inBetweenSteps'
    > | null;
    postingTimes: string;
    customerId: string | null;
  };
  requireSameProvider?: boolean;
  customFieldsState?: { state: string; verifier: string };
}

// Only the Login account owns this ID. Empty credential fields must not
// turn an unchecked binding into a completed comment identity probe.
function instagramAppScopedId(provider: string, value?: string) {
  return provider === 'instagram-standalone' ? instagramAccountId(value) : undefined;
}

// A Meta revocation can leave the channel card in place. Move the cutoff
// to the new login so an intervening signed request cannot revoke it.
function restoringMetaLogin(
  channel: Pick<
    Integration,
    'refreshNeeded' | 'directMessageUnlinkedAt' | 'providerIdentifier'
  > | null
) {
  return (
    channel?.refreshNeeded &&
    channel.directMessageUnlinkedAt &&
    isMetaDirectMessageProvider(channel.providerIdentifier)
  );
}

@Injectable()
export class IntegrationRepository {
  constructor(
    private _integration: PrismaRepository<'integration' | '$transaction'>,
    private _posts: PrismaRepository<'post'>,
    private _plugs: PrismaRepository<'plugs'>,
    private _exisingPlugData: PrismaRepository<'exisingPlugData'>,
    private _customers: PrismaRepository<'customer'>,
    private _mentions: PrismaRepository<'mentions'>,
    private _encryptionService: EncryptionService
  ) {}

  private async decryptTokens<T extends Partial<Integration>>(
    integration: T | null
  ) {
    return integration
      ? this._encryptionService.decryptFields(
          integration,
          integrationEncryptedFields
        )
      : integration;
  }

  getMentions(platform: string, q: string) {
    return this._mentions.model.mentions.findMany({
      where: {
        platform,
        OR: [
          {
            name: {
              contains: q,
              mode: 'insensitive',
            },
          },
          {
            username: {
              contains: q,
              mode: 'insensitive',
            },
          },
        ],
      },
      orderBy: {
        name: 'asc',
      },
      take: 100,
      select: {
        name: true,
        username: true,
        image: true,
      },
    });
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    if (mentions.length === 0) {
      return [] as any[];
    }
    return this._mentions.model.mentions.createMany({
      data: mentions.map((mention) => ({
        platform,
        name: mention.name,
        username: mention.username,
        image: mention.image,
      })),
      skipDuplicates: true,
    });
  }

  async checkPreviousConnections(org: string, id: string) {
    // Deleted accounts keep their integrations with an md5 hashed
    // rootInternalId, so match both the raw id and its hash to still catch
    // channels that were connected by a deleted account.
    const findIt = await this._integration.model.integration.findMany({
      where: {
        rootInternalId: {
          in: [id, createHash('md5').update(id).digest('hex')],
        },
      },
      select: {
        organizationId: true,
        id: true,
      },
    });

    if (findIt.some((f) => f.organizationId === org)) {
      return false;
    }

    return findIt.length > 0;
  }

  updateProviderSettings(org: string, id: string, settings: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        additionalSettings: settings,
      },
    });
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customName: name.trim() || null,
      },
    });
  }

  async setTimes(org: string, id: string, times: IntegrationTimeDto) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        postingTimes: JSON.stringify(times.time),
      },
    });
  }

  async getPlug(plugId: string) {
    const plug = await this._plugs.model.plugs.findFirst({
      where: {
        id: plugId,
      },
      include: {
        integration: true,
      },
    });

    return plug
      ? { ...plug, integration: await this.decryptTokens(plug.integration) }
      : plug;
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        integrationId,
        organizationId: orgId,
        activated: true,
      },
      include: {
        integration: {
          select: {
            id: true,
            providerIdentifier: true,
          },
        },
      },
    });
  }

  // `read` is the channel as it was when the page was picked: the page lookup
  // runs in between, and a channel that became another one meanwhile (another
  // provider, another id) must not get the picked page and its token
  async updateIntegration(
    id: string,
    params: Partial<Integration>,
    read: Pick<
      Integration,
      'providerIdentifier' | 'internalId' | 'credentialRevision' | 'disabled' | 'inBetweenSteps'
    >,
    target: Pick<
      Integration,
      'id' | 'credentialRevision' | 'disabled' | 'refreshNeeded' | 'inBetweenSteps'
    > | null
  ) {
    const stillPicked = {
      id,
      organizationId: params.organizationId,
      deletedAt: null,
      refreshNeeded: false,
      disabled: read.disabled,
      inBetweenSteps: read.inBetweenSteps,
      credentialRevision: read.credentialRevision ?? null,
      providerIdentifier: read.providerIdentifier,
      internalId: read.internalId,
    };

    const encrypted = await this._encryptionService.encryptFields(
      params,
      integrationEncryptedFields
    );
    return this._integration.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${params.organizationId} FOR UPDATE`;
      const picked = await tx.integration.findFirst({
        where: stillPicked,
        select: {
          directMessageCapability: { select: { archiveGeneration: true } },
          providerIdentifier: true,
          rootInternalId: true,
          refreshToken: true,
          tokenExpiration: true,
          scopes: true,
        },
      });

      if (!picked) {
        return null;
      }

      const detached = await tx.integration.updateMany({
        where: {
          organizationId: params.organizationId,
          internalId: params.internalId,
          deletedAt: { not: null },
        },
        data: { internalId: makeId(10) },
      });

      const existing = await tx.integration.findFirst({
        where: {
          organizationId: params.organizationId!,
          internalId: params.internalId,
          NOT: { id },
          deletedAt: null,
        },
        select: {
          id: true,
          providerIdentifier: true,
          refreshNeeded: true,
          rootInternalId: true,
          directMessageCleanup: true,
          directMessageUnlinkedAt: true,
        },
      });

      if (existing?.id !== target?.id) {
        throw new HttpException(
          'The selected channel changed. Please select it again.',
          409
        );
      }

      if (target || read.internalId !== params.internalId)
        await retireComments(tx, params.organizationId!, id);
      if (
        picked.directMessageCapability &&
        (target || read.internalId !== params.internalId)
      ) {
        await retireChannel(tx, params.organizationId!, id);
      }
      // The page was picked through a fresh login: the row that keeps living
      // must also take that login's identity and refresh token, otherwise the
      // next refresh runs as the old identity and cannot find the page.
      const fresh = existing ? picked : null;
      const credentialRevision = randomUUID();
      const rootInternalId = picked.rootInternalId || read.internalId;
      await identifyPendingPageCleanup(tx, existing, rootInternalId);

      const { count } = await tx.integration.updateMany({
        where: target
          ? {
              id: target.id,
              organizationId: params.organizationId,
              internalId: params.internalId,
              deletedAt: null,
              providerIdentifier: picked.providerIdentifier,
              credentialRevision: target.credentialRevision ?? null,
              disabled: target.disabled,
              refreshNeeded: target.refreshNeeded,
              inBetweenSteps: target.inBetweenSteps,
            }
          : stillPicked,
        data: {
          ...encrypted,
          // Page selection can also use a new local ID for an unlinked account.
          ...((detached.count || restoringMetaLogin(existing)) && {
            directMessageUnlinkedAt: new Date(),
          }),
          rootInternalId,
          // copied the way it is stored, and with the root even when empty: the
          // previous login's refresh token must not stay under the new root
          ...(fresh?.refreshToken || fresh?.rootInternalId
            ? { refreshToken: fresh.refreshToken }
            : {}),
          ...(fresh?.tokenExpiration
            ? { tokenExpiration: fresh.tokenExpiration }
            : {}),
          // the permissions of the login that picked the page
          ...(fresh?.scopes ? { scopes: fresh.scopes } : {}),
          credentialRevision,
          disabled: false,
          deletedAt: null,
          refreshNeeded: false,
        },
      });

      if (!count) {
        throw new HttpException(
          'The selected channel changed. Please select it again.',
          409
        );
      }
      if (target?.refreshNeeded)
        await tx.socialCommentArchive.updateMany({
          where: { integrationId: target.id },
          data: { recoveryPending: true },
        });
      if (target) {
        const retired = await tx.integration.updateMany({
          where: stillPicked,
          data: {
            internalId: `deleted_${params.internalId}_${makeId(10)}`,
            deletedAt: new Date(),
          },
        });
        if (!retired.count) {
          throw new HttpException('The pending channel changed. Please reconnect it.', 409);
          }
        await tx.post.updateMany({
          where: { integrationId: id },
          data: { deletedAt: new Date() },
        });
      }
      return { id: existing ? existing.id : id, credentialRevision };
    });
  }

  // only a channel that still has none saved: a reconnect in the meantime
  // saved the newer ones
  async telegramCallbackState(state: string) {
    const [verifier, org, refresh, onboarding] = await Promise.all(
      ['login', 'organization', 'refresh', 'onboarding'].map(key => ioRedis.get(`${key}:${state}`))
    );
    return { verifier, org, refresh, onboarding };
  }

  completeTelegramCallback(state: string) {
    return ioRedis.del(`login:${state}`, `refresh:${state}`, `onboarding:${state}`);
  }

  claimScopeProbe(id: string) {
    return ioRedis.set(`fill_scopes:${id}`, '1', 'EX', 86400, 'NX');
  }

  fillScopes(org: string, id: string, scopes: string[]) {
    return this._integration.model.integration.updateMany({
      where: {
        id,
        organizationId: org,
        scopes: null,
        deletedAt: null,
      },
      data: {
        scopes: JSON.stringify(scopes),
      },
    });
  }


  disconnectChannel(org: string, id: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        refreshNeeded: true,
      },
    });
  }

  async getIntegrationByInternalId(org: string, internalId: string) {
    return this.decryptTokens(
      await this._integration.model.integration.findFirst({
        where: {
          organizationId: org,
          internalId,
          deletedAt: null,
        },
      })
    );
  }

  async createOrUpdateIntegration(
    additionalSettings:
      | {
          title: string;
          description: string;
          type: 'checkbox' | 'text' | 'textarea';
          value: any;
          regex?: string;
        }[]
      | undefined,
    oneTimeToken: boolean,
    org: string,
    name: string,
    picture: string | undefined,
    type: 'article' | 'social',
    internalId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn = 999999999,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string,
    bindingOrRoot?: ConnectLinkBinding | string
  ) {
    const binding: ConnectLinkBinding | undefined =
      typeof bindingOrRoot === 'string'
        ? { rootInternalId: bindingOrRoot }
        : bindingOrRoot;
    const rootInternalId = binding?.rootInternalId;
    token = await this._encryptionService.encrypt(token);
    refreshToken = await this._encryptionService.encrypt(refreshToken);
    const postTimes = timezone
      ? {
          postingTimes: JSON.stringify([
            { time: 560 - timezone },
            { time: 850 - timezone },
            { time: 1140 - timezone },
          ]),
          }
      : {};
    const credentialProviders = ['linkedin', 'linkedin-page'].includes(provider)
      ? ['linkedin', 'linkedin-page']
      : [provider];

    const write = async (db: Prisma.TransactionClient, detached = false) => {
      // A connect that lands on another provider's channel with the same id
      // replaces it: it starts from its own id as root, and keeps no refresh
      // token of the previous provider's login
      const previous = await db.integration.findUnique({
        where: {
          organizationId_internalId: { organizationId: org, internalId },
        },
        select: {
          id: true,
          deletedAt: true,
          refreshNeeded: true,
          directMessageCleanup: true,
          directMessageUnlinkedAt: true,
          providerIdentifier: true,
          rootInternalId: true,
          directMessageCapability: { select: { archiveGeneration: true } },
          socialCommentArchive: { select: { generation: true } },
        },
      });
      const providerChanges =
        !!previous && previous.providerIdentifier !== provider;
      if (providerChanges && binding?.requireSameProvider) {
        throw new HttpException(
          'This account is already connected to this workspace as another channel',
          409
        );
      }
      if (providerChanges)
        await retireComments(db, org, previous.id);
      if (providerChanges && previous.directMessageCapability)
        await retireChannel(db, org, previous.id);
      const movesTo =
        rootInternalId || (providerChanges ? internalId : undefined);
      const rootChanges =
        !!previous && !!movesTo && previous.rootInternalId !== movesTo;
      if (rootChanges) await identifyPendingPageCleanup(db, previous, movesTo);

      const credentialRevision = randomUUID();
      const scopes =
        binding?.scopes === undefined
          ? {}
          : { scopes: JSON.stringify(binding.scopes) };
      const appScopedId = instagramAppScopedId(provider, binding?.appScopedId);
      const update: Prisma.IntegrationUncheckedUpdateInput = {
        ...scopes,
        ...(appScopedId
          ? { appScopedId }
          : providerChanges
          ? { appScopedId: null }
          : {}),
        ...((previous?.deletedAt || restoringMetaLogin(previous)) && {
          directMessageUnlinkedAt: new Date(),
        }),
        credentialRevision,
        ...(additionalSettings
          ? { additionalSettings: JSON.stringify(additionalSettings) }
          : {}),
        ...(customInstanceDetails ? { customInstanceDetails } : {}),
        type: type as any,
        ...(!refresh
          ? {
              inBetweenSteps: isBetweenSteps,
            }
          : {}),
        ...(picture ? { picture } : {}),
        profile: username,
        providerIdentifier: provider,
        token,
        // never wipe a stored refresh token with an empty one, unless the
        // channel moves to another login: the previous login's refresh token
        // would keep renewing its tokens under the new login's root
        ...(refreshToken || rootChanges || providerChanges
          ? { refreshToken }
          : {}),
        ...(expiresIn
          ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
          : {}),
        internalId,
        organizationId: org,
        deletedAt: null,
        refreshNeeded: false,
        // a reconnect can be done with another login: the channel moves to
        // it, otherwise the oneTimeToken copy below would hand the new
        // tokens to every channel of the previous login, in any organization
        ...(movesTo ? { rootInternalId: movesTo } : {}),
        ...(binding?.selectedPage && { disabled: false, name }),
      };

      const upsert = await db.integration.upsert({
        where: {
          organizationId_internalId: {
            internalId,
            organizationId: org,
          },
        },
        create: {
          ...scopes,
          ...(appScopedId ? { appScopedId } : {}),
          ...(detached && { directMessageUnlinkedAt: new Date() }),
          credentialRevision,
          type: type as any,
          name,
          providerIdentifier: provider,
          token,
          profile: username,
          ...(picture ? { picture } : {}),
          inBetweenSteps: isBetweenSteps,
          refreshToken,
          ...(expiresIn
            ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
            : {}),
          internalId,
          ...postTimes,
          ...(binding?.selectedPage && {
            postingTimes: binding.selectedPage.postingTimes,
            customerId: binding.selectedPage.customerId,
          }),
          organizationId: org,
          refreshNeeded: false,
          rootInternalId: rootInternalId ?? internalId,
          ...(customInstanceDetails ? { customInstanceDetails } : {}),
          additionalSettings: additionalSettings
            ? JSON.stringify(additionalSettings)
            : '[]',
        },
        update,
      });

      // Reauthorization can complete before anybody visits the inbox.
      // Remember expired access until comment consent and subscription are verified.
      if (previous?.refreshNeeded && previous.socialCommentArchive)
        await db.socialCommentArchive.updateMany({
          where: { generation: previous.socialCommentArchive.generation },
          data: { recoveryPending: true },
        });

      // Only a completed consent can replace a prior write denial. Token
      // rotation goes through saveRefreshedCredentials and preserves it.
      if (
        provider === 'tiktok-business' &&
        binding?.scopes &&
        previous?.socialCommentArchive
      )
        await db.socialCommentArchive.updateMany({
          where: {
            integrationId: upsert.id,
            generation: previous.socialCommentArchive.generation,
          },
          data: { managementDenied: false, manage: false },
        });
      if (oneTimeToken) {
        await db.integration.updateMany({
          where: {
            NOT: { id: upsert.id },
            rootInternalId: upsert.rootInternalId || internalId,
            providerIdentifier: { in: credentialProviders },
            organizationId: org,
            deletedAt: null,
          },
          data: {
            credentialRevision,
            token,
            ...(refreshToken || rootChanges || providerChanges
              ? { refreshToken }
              : {}),
            refreshNeeded: false,
            ...(expiresIn
              ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
              : {}),
          },
        });
      }

      return upsert;
    };

    const limit = binding?.channelLimit;
    const upsert =
      await this._integration.model.$transaction(
        async (tx) => {
          const organization = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM "Organization" WHERE id = ${org} AND "deletedAt" IS NULL FOR UPDATE`;
          if (!organization.length)
            throw new HttpException('Organization not found', 404);
          if (!binding) return write(tx);
          const scope = { organizationId: org, deletedAt: null };
          if (binding.migration) {
            const source = await tx.integration.findFirst({
              where: { ...scope, ...binding.migration },
              include: {
                directMessageCapability: { select: { archiveGeneration: true } },
              },
            });
            if (!source)
              throw new HttpException(
                'The channel changed during authorization. Please reconnect it.',
                409
              );
            if (
              source.providerIdentifier !== provider ||
              source.internalId !== internalId
            )
              await retireComments(tx, org, source.id);
            if (
              source.directMessageCapability &&
              (source.providerIdentifier !== provider ||
                source.internalId !== internalId)
            ) {
              await retireChannel(tx, org, source.id);
            }
            await tx.integration.updateMany({
              where: {
                organizationId: org,
                internalId,
                deletedAt: { not: null },
              },
              data: { internalId: makeId(10) },
            });
            await tx.integration.update({
              where: { id: source.id },
              data: {
                internalId,
                providerIdentifier: provider,
                ...((source.providerIdentifier !== provider ||
                  source.internalId !== internalId) && { appScopedId: null }),
                rootInternalId:
                  source.rootInternalId === source.internalId
                    ? internalId
                    : source.rootInternalId,
              },
            });
          }
          const existing = await tx.integration.findFirst({
            where: { ...scope, internalId },
            select: {
              id: true,
              credentialRevision: true,
              refreshNeeded: true,
              disabled: true,
              inBetweenSteps: true,
              rootInternalId: true,
              providerIdentifier: true,
            },
          });
          if (binding.selectedPage) {
            const { login, target } = binding.selectedPage;
            const anchor = await tx.integration.findFirst({
              where: {
                ...scope,
                ...login,
                providerIdentifier: provider,
                refreshNeeded: false,
                disabled: false,
              },
              select: { id: true },
            });
            if (
              !anchor ||
              existing?.id !== target?.id ||
              existing?.credentialRevision !== target?.credentialRevision ||
              existing?.disabled !== target?.disabled ||
              existing?.refreshNeeded !== target?.refreshNeeded ||
              existing?.inBetweenSteps !== target?.inBetweenSteps
            ) {
              throw new HttpException(
                'The selected channel changed. Please select it again.',
                409
              );
            }
          }
          if (
            (!binding.dashboard || !!rootInternalId || binding.requireSameProvider) &&
            existing &&
            existing.providerIdentifier !== provider
          ) {
            throw new HttpException(
              'A channel on a different platform already uses this identifier',
              409
            );
          }
          if (limit !== undefined) {
            const restored = oneTimeToken
              ? await tx.integration.count({
                  where: {
                    ...scope,
                    providerIdentifier: { in: credentialProviders },
                    rootInternalId:
                      binding.rootInternalId ??
                      existing?.rootInternalId ??
                      internalId,
                    internalId: { not: internalId },
                    refreshNeeded: true,
                  },
                })
              : 0;
            const added =
              (existing && !existing.refreshNeeded ? 0 : 1) + restored;
            if (
              added &&
              (await tx.integration.count({
                where: {
                  ...scope,
                  browserBindingId: null,
                  refreshNeeded: false,
                },
              })) +
                added >
                limit
            ) {
              throw new HttpException(
                'This workspace has reached its channel limit',
                400
              );
            }
          }
          // Preserve the history of removed pages and identically named native
          // IDs on other platforms. A same-platform, single-step reconnect can reuse its row.
          if (!binding.dashboard || rootInternalId) {
            const detached = await tx.integration.updateMany({
              where: {
                organizationId: org,
                internalId,
                deletedAt: { not: null },
                ...(!binding.rootInternalId && {
                  providerIdentifier: { not: provider },
                }),
              },
              data: { internalId: makeId(10) },
            });
            return write(tx, detached.count > 0);
          }
          return write(tx);
        }
      );
    return this.decryptTokens(upsert);
  }

  // Compare the original plaintext credentials, then use the stored ciphertext
  // for the conditional write. Encryption uses a fresh IV for each write.
  private async credentialSnapshot(
    db: Pick<Prisma.TransactionClient, 'integration'>,
    attempted: Integration
  ) {
    const where = {
      id: attempted.id,
      organizationId: attempted.organizationId,
      internalId: attempted.internalId,
      providerIdentifier: attempted.providerIdentifier,
      deletedAt: null,
    };
    const raw = await db.integration.findFirst({ where });
    const current = await this.decryptTokens(raw);
    const matches =
      raw &&
      current &&
      current.rootInternalId === attempted.rootInternalId &&
      (current.credentialRevision ?? null) ===
        (attempted.credentialRevision ?? null) &&
      current.token === attempted.token &&
      current.refreshToken === attempted.refreshToken;
    return {
      current,
      condition: matches
        ? {
            ...where,
            rootInternalId: raw.rootInternalId,
            credentialRevision: raw.credentialRevision ?? null,
            token: raw.token,
            refreshToken: raw.refreshToken,
            refreshNeeded: false,
            inBetweenSteps: attempted.inBetweenSteps,
          }
        : null,
    };
  }

  async saveRefreshedCredentials(
    attempted: Integration,
    credentials: {
      accessToken: string;
      refreshToken?: string;
      expiresIn?: number;
      appScopedId?: string;
    },
    shareLogin: boolean
  ) {
    const appScopedId = instagramAppScopedId(
      attempted.providerIdentifier,
      credentials.appScopedId
    );
    const data = {
      credentialRevision: randomUUID(),
      token: await this._encryptionService.encrypt(credentials.accessToken),
      ...(credentials.refreshToken && {
        refreshToken: await this._encryptionService.encrypt(
          credentials.refreshToken
        ),
      }),
      ...(credentials.expiresIn && {
        tokenExpiration: new Date(Date.now() + credentials.expiresIn * 1000),
      }),
    };
    return this._integration.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${attempted.organizationId} FOR UPDATE`;
      const { current, condition } = await this.credentialSnapshot(
        tx,
        attempted
      );
      if (!condition) return current;
      const { count } = await tx.integration.updateMany({
        where: condition,
        data: appScopedId ? { ...data, appScopedId } : data,
      });
      if (count && shareLogin && attempted.rootInternalId) {
        await tx.integration.updateMany({
          where: {
            organizationId: attempted.organizationId,
            deletedAt: null,
            rootInternalId: attempted.rootInternalId,
            NOT: { id: attempted.id },
            providerIdentifier: ['linkedin', 'linkedin-page'].includes(
              attempted.providerIdentifier
            )
              ? { in: ['linkedin', 'linkedin-page'] }
              : attempted.providerIdentifier,
          },
          data,
        });
      }
      return this.decryptTokens(
        await tx.integration.findFirst({
          where: {
            id: attempted.id,
            organizationId: attempted.organizationId,
            internalId: attempted.internalId,
            providerIdentifier: attempted.providerIdentifier,
            deletedAt: null,
          },
        })
      );
    });
  }

  async needsToBeRefreshed() {
    const integrations = await this._integration.model.integration.findMany({
      where: {
        tokenExpiration: {
          lte: dayjs().add(1, 'day').toDate(),
        },
        inBetweenSteps: false,
        deletedAt: null,
        refreshNeeded: false,
      },
    });

    return Promise.all(integrations.map((p) => this.decryptTokens(p)));
  }

  async setBetweenRefreshSteps(attempted: Integration) {
    const { condition } = await this.credentialSnapshot(
      this._integration.model,
      attempted
    );
    if (!condition || attempted.inBetweenSteps) return false;
    const { count } = await this._integration.model.integration.updateMany({
      where: condition,
      data: { inBetweenSteps: true },
    });
    return count === 1;
  }
  // Only the attempt that flips the flag reports it, so parallel failed
  // refreshes of an already flagged channel do not notify again
  async refreshNeeded(org: string, id: string, attempted?: Integration) {
    const snapshot =
      attempted &&
      (await this.credentialSnapshot(this._integration.model, attempted));
    if (snapshot && !snapshot.condition) return false;
    const { count } = await this._integration.model.integration.updateMany({
      where: {
        ...snapshot?.condition,
        id,
        organizationId: org,
        refreshNeeded: false,
      },
      data: {
        refreshNeeded: true,
      },
    });

    return count === 1;
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
      },
      data: {
        ...(name ? { name } : {}),
        ...(url ? { picture: url } : {}),
      },
    });
  }

  // An HTTP caller passes the requesting user, so a browser channel is
  // only found for the merchant it belongs to. A server-internal caller
  // (workflow, automation, public API) keeps the plain channel filter.
  async getIntegrationById(
    org: string,
    id: string,
    actor?: BrowserChannelActor
  ) {
    return this.decryptTokens(
      await this._integration.model.integration.findFirst({
        include: { browserBinding: { select: { provider: true } } },
        where: {
          ...(actor === undefined
          ? postableChannel
          : postableChannelFor(actor)),
          organizationId: org,
          id,
        },
      })
    );
  }

  async getIntegrationForOrder(
    id: string,
    order: string,
    user: string,
    org: string
  ) {
    const integration = await this._posts.model.post.findFirst({
      where: {
        integrationId: id,
        submittedForOrder: {
          id: order,
          messageGroup: {
            OR: [
              { sellerId: user },
              { buyerId: user },
              { buyerOrganizationId: org },
            ],
          },
        },
      },
      select: {
        integration: {
          select: {
            id: true,
            name: true,
            picture: true,
            inBetweenSteps: true,
            providerIdentifier: true,
          },
        },
      },
    });

    return integration?.integration;
  }

  async updateOnCustomerName(org: string, id: string, name: string) {
    const customer = !name
      ? undefined
      : (await this._customers.model.customer.findFirst({
          where: {
            orgId: org,
            name,
          },
        })) ||
        (await this._customers.model.customer.create({
          data: {
            name,
            orgId: org,
          },
        }));

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customer: !customer
          ? { disconnect: true }
          : {
              connect: {
                id: customer.id,
              },
            },
      },
    });
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: !group
        ? {
            customer: {
              disconnect: true,
            },
          }
        : {
            customer: {
              connect: {
                id: group,
              },
            },
          },
    });
  }

  getCustomerByName(orgId: string, name: string) {
    return this._customers.model.customer.findFirst({
      where: {
        orgId,
        name,
        deletedAt: null,
      },
    });
  }

  updateCustomerName(orgId: string, id: string, name: string) {
    return this._customers.model.customer.update({
      where: {
        id,
        orgId,
      },
      data: {
        name,
      },
    });
  }

  customers(orgId: string) {
    return this._customers.model.customer.findMany({
      where: {
        orgId,
        deletedAt: null,
      },
    });
  }

  // Claim before provider I/O. A second probe of the same credential also
  // invalidates the first attempt, without changing the archive generation.
  async claimDirectMessageProbe(channel: Integration) {
    const {
      id: integrationId,
      organizationId,
      providerIdentifier,
      internalId,
      credentialRevision,
    } = channel;
    return this._integration.model.$transaction(async (tx) => {
      const org = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Organization" WHERE id = ${organizationId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (!org.length) return;
      const binding = {
        integrationId,
        organizationId,
        providerIdentifier,
        internalId,
      };
      const probeId: string = randomUUID();
      const active = await tx.integration.findFirst({
        where: {
          id: integrationId,
          organizationId,
          providerIdentifier,
          internalId,
          credentialRevision,
          disabled: false,
          deletedAt: null,
          refreshNeeded: false,
          inBetweenSteps: false,
          browserBindingId: null,
        },
        select: { directMessageCapability: true },
      });
      if (!active) return;
      const old = active.directMessageCapability;
      if (old?.retired) {
        // A new grant can finish while the old archive is draining.
        // Start fresh and keep directMessageCleanup blocking every use.
        await tx.directMessageCapability.delete({ where: { integrationId } });
      } else if (
        old &&
        (old.organizationId !== organizationId ||
          old.providerIdentifier !== providerIdentifier ||
          old.internalId !== internalId)
      )
        return;
      // A worker holding the previous credential must discard its response.
      // Clear its history indicator under the same organization lock. Keep
      // the request timestamp so open drawers can observe the cancellation.
      let historyReset = false;
      if (old && !old.retired && old.credentialRevision !== credentialRevision) {
        const stale = await tx.directConversation.updateMany({
          where: {
            integrationId,
            organizationId,
            archiveGeneration: old.archiveGeneration,
            recoveryStatus: { in: ['running', 'failed'] },
          },
          data: { recoveryStatus: null, syncSeq: old.syncSeq + 1n },
        });
        historyReset = stale.count > 0;
      }
      const { archiveGeneration } = await tx.directMessageCapability.upsert({
        where: { integrationId },
        create: { ...binding, probeId },
        // Invalidate the previous grant before external I/O, even when
        // another probe starts against the same credential revision.
        update: {
          probeId,
          probedAt: null,
          ...(historyReset && { syncSeq: { increment: 1 } }),
          retryIntake: old?.status === 'ready' || !!old?.retryIntake,
        },
      });
      return { ...binding, archiveGeneration, probeId };
    });
  }

  async directMessageProbeCurrent(channel: Integration, probeId: string) {
    return !!(await this._integration.model.integration.findFirst({
      where: {
        id: channel.id,
        organizationId: channel.organizationId,
        providerIdentifier: channel.providerIdentifier,
        internalId: channel.internalId,
        credentialRevision: channel.credentialRevision,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: false,
        browserBindingId: null,
        directMessageCapability: { probeId, retired: false },
      },
      select: { id: true },
    }));
  }

  // Serialize only the local claim, never hold a DB transaction across
  // subscription I/O. A crashed installer leaves a bounded, retryable lease.
  claimAppSubscription(appId: string, callbackUrl: string, install: boolean) {
    return this._integration.model.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "DirectMessageAppSubscription" ("appId") VALUES (${appId}) ON CONFLICT DO NOTHING`;
      await tx.$queryRaw`SELECT "appId" FROM "DirectMessageAppSubscription" WHERE "appId" = ${appId} FOR UPDATE`;
      const row = await tx.directMessageAppSubscription.findUniqueOrThrow({
        where: { appId },
      });
      if (row.leaseUntil && row.leaseUntil.getTime() > Date.now())
        return 'pending' as const;
      if (row.callbackUrl === callbackUrl) return 'ready' as const;
      if (!install) return 'unavailable' as const;
      const leaseId = randomUUID();
      await tx.directMessageAppSubscription.update({
        where: { appId },
        data: { leaseId, leaseUntil: new Date(Date.now() + 15000) },
      });
      return { leaseId };
    });
  }

  finishAppSubscription(appId: string, leaseId: string, callbackUrl?: string) {
    return this._integration.model.$transaction((tx) =>
      tx.directMessageAppSubscription.updateMany({
        where: { appId, leaseId },
        data: { leaseId: null, leaseUntil: null, callbackUrl },
      })
    );
  }

  async failDirectMessageDispatch(
    claim: NonNullable<
      Awaited<ReturnType<IntegrationRepository['claimDirectMessageProbe']>>
    >,
    syncRequestedAt: Date
  ) {
    const { organizationId, integrationId, archiveGeneration } = claim;
    return this._integration.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} FOR UPDATE`;
      // A lost acknowledgement must not overwrite a later authorization
      // or a worker which has already started or completed this request.
      const current = await tx.directMessageCapability.findFirst({
        where: {
          ...claim,
          retired: false,
          syncRequestedAt,
          OR: [
            { syncLeaseUntil: null },
            { syncLeaseUntil: { lte: new Date() } },
          ],
          integration: { deletedAt: null, directMessageCleanup: false },
        },
      });
      if (
        !current ||
        (await tx.directMessageSync.findFirst({
          where: {
            integrationId,
            archiveGeneration,
            endedAt: { gte: syncRequestedAt },
          },
        }))
      )
        return;
      // Keep the dispatch timestamp so a failed enqueue permits one fresh retry.
      const { syncSeq } = await tx.directMessageCapability.update({
        where: { integrationId },
        data: { syncSeq: { increment: 1 } },
      });
      const previous = await tx.directMessageSync.findUnique({
        where: { integrationId_folder: { integrationId, folder: 'inbox' } },
        select: { status: true },
      });
      const failure = {
        // A finished pass has no checkpoint to resume. Keep its successful
        // watermark but do not charge its budget to the unstarted scan.
        ...(previous?.status === 'completed' && {
          scanned: 0,
          startedAt: null,
          cursor: null,
        }),
        status: 'failed' as const,
        error: 'unavailable' as const,
        endedAt: new Date(),
        syncSeq,
      };
      await tx.directMessageSync.upsert({
        where: { integrationId_folder: { integrationId, folder: 'inbox' } },
        create: {
          integrationId,
          organizationId,
          archiveGeneration,
          folder: 'inbox',
          ...failure,
        },
        update: failure,
      });
      return { integrationId, version: String(syncSeq) };
    });
  }

  async finishDirectMessageProbe(
    claim: NonNullable<
      Awaited<ReturnType<IntegrationRepository['claimDirectMessageProbe']>>
    >,
    credentialRevision: string | null,
    observation: DirectMessageObservation,
    syncRequestedAt?: Date
  ) {
    const { integrationId, organizationId, providerIdentifier, internalId } =
      claim;
    return this._integration.model.$transaction(async (tx) => {
      const org = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Organization" WHERE id = ${organizationId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (!org.length) return;
      await tx.$queryRaw`SELECT id FROM "Integration" WHERE id = ${integrationId} FOR UPDATE`;
      const saved = await tx.directMessageCapability.updateMany({
        where: {
          ...claim,
          retired: false,
          integration: {
            organizationId,
            providerIdentifier,
            internalId,
            credentialRevision,
            disabled: false,
            deletedAt: null,
            refreshNeeded: false,
            inBetweenSteps: false,
            browserBindingId: null,
          },
        },
        data: {
          credentialRevision,
          status: observation.status,
          // A transient probe failure can outlast the webhook request.
          // Never retry on behalf of a revoked or never-authorized login.
          retryIntake:
            observation.status === 'unavailable' ||
            observation.status === 'unverified'
              ? undefined
              : false,
          syncRequestedAt,
          grants: observation.grants ?? Prisma.DbNull,
          tiktokEligible: observation.tiktokEligible ?? null,
          // Privacy callbacks must still match this generation after grant
          // loss. An omitted ID leaves its verified identity intact. A rebind
          // gets a fresh capability above, with no inherited app identity.
          tiktokAppId: observation.tiktokAppId,
          appFields: observation.appFields ?? Prisma.DbNull,
          accountFields: observation.accountFields ?? Prisma.DbNull,
          probedAt: new Date(),
        },
      });
      if (saved.count && observation.tiktokSubscription) {
        const { appId, eventType, callbackUrl, coveredPosts } =
          observation.tiktokSubscription;
        await tx.tikTokAppSubscription.upsert({
          where: { appId_eventType: { appId, eventType } },
          create: { appId, eventType, callbackUrl, coveredPosts },
          update: { callbackUrl, coveredPosts },
        });
      }
      return saved;
    });
  }

  // Without the tokens: nothing that lists the channels uses them, and a list
  // that never decrypts can never fail on a token (it is also read while a
  // payment webhook changes a subscription)
  // A merchant lists only its own browser channels; an invited member or
  // workspace admin lists only the official channels. An absent actor is a
  // server-internal caller and keeps every channel.
  getIntegrationsList(
    org: string,
    discoverBrowser = false,
    actor?: BrowserChannelActor,
    includeMessaging = false
  ) {
    // One definition of "browser channels this actor may use":
    // postableChannelFor owns the official-channel floor and the per-actor
    // browser filter, so the listing cannot drift from the post gate. A
    // server-internal caller keeps the wider browserBindingId: null set.
    const where: Prisma.IntegrationWhereInput =
      actor === undefined
        ? {
            OR: discoverBrowser
              ? [{ browserBindingId: null }, availableBrowserChannel]
              : [{ browserBindingId: null }],
          }
        : discoverBrowser
        ? postableChannelFor(actor)
        : { OR: [officialChannel] };
    return this._integration.model.integration.findMany({
      where: {
        OR: where.OR,
        organizationId: org,
        deletedAt: null,
      },
      omit: {
        token: true,
        refreshToken: true,
      },
      include: {
        customer: true,
        directMessageCapability: includeMessaging && directMessagesEnabled(),
        browserBinding: { select: { name: true, provider: true } },
      },
    });
  }

  private async latestPostsFor(
    org: string,
    state: 'PUBLISHED' | 'ERROR',
    field: 'publishDate' | 'updatedAt',
    options: { topLevelOnly: boolean; includeDeleted: boolean },
    groups: { integrationId: string; date: Date | null }[]
  ) {
    const matches = groups.filter((group) => group.date);

    if (!matches.length) {
      return [];
    }

    return this._posts.model.post.findMany({
      where: {
        organizationId: org,
        state,
        ...(options.includeDeleted ? {} : { deletedAt: null }),
        ...(options.topLevelOnly ? { parentPostId: null } : {}),
        OR: matches.map(
          (group) =>
            ({
              integrationId: group.integrationId,
              [field]: group.date,
            } as Prisma.PostWhereInput)
        ),
      },
      orderBy: {
        id: 'asc',
      },
      select: {
        id: true,
        integrationId: true,
        publishDate: true,
        updatedAt: true,
        releaseURL: true,
        error: true,
      },
    });
  }

  private firstPerIntegration<T extends { integrationId: string }>(posts: T[]) {
    const byIntegration = new Map<string, T>();

    for (const post of posts) {
      if (!byIntegration.has(post.integrationId)) {
        byIntegration.set(post.integrationId, post);
      }
    }

    return byIntegration;
  }

  async getChannelHealth(org: string, includeDeleted = false) {
    const [integrations, lastPublished, lastErrored] = await Promise.all([
      this._integration.model.integration.findMany({
        where: {
          organizationId: org,
        },
        orderBy: {
          createdAt: 'asc',
        },
        select: {
          id: true,
          internalId: true,
          name: true,
          providerIdentifier: true,
          type: true,
          disabled: true,
          refreshNeeded: true,
          inBetweenSteps: true,
          tokenExpiration: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
          customer: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'PUBLISHED',
          ...(includeDeleted ? {} : { deletedAt: null }),
          parentPostId: null,
        },
        _max: { publishDate: true },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'ERROR',
          ...(includeDeleted ? {} : { deletedAt: null }),
        },
        _max: { updatedAt: true },
      }),
    ]);

    const [publishedPosts, erroredPosts] = await Promise.all([
      this.latestPostsFor(
        org,
        'PUBLISHED',
        'publishDate',
        { topLevelOnly: true, includeDeleted },
        lastPublished.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.publishDate,
        }))
      ),
      this.latestPostsFor(
        org,
        'ERROR',
        'updatedAt',
        { topLevelOnly: false, includeDeleted },
        lastErrored.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.updatedAt,
        }))
      ),
    ]);

    const publishedByIntegration = this.firstPerIntegration(publishedPosts);
    const erroredByIntegration = this.firstPerIntegration(erroredPosts);

    return integrations.map((integration) => {
      const published = publishedByIntegration.get(integration.id);
      const errored = erroredByIntegration.get(integration.id);

      return {
        ...integration,
        lastPublishedAt: published?.publishDate || null,
        lastPublishedPostId: published?.id || null,
        lastPublishedUrl: published?.releaseURL || null,
        lastErrorAt: errored?.updatedAt || null,
        lastErrorPostId: errored?.id || null,
        lastError: errored?.error || null,
      };
    });
  }

  async disableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: true,
      },
    });
  }

  async enableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: false,
      },
    });
  }

  getPostsForChannel(org: string, id: string) {
    return this._posts.model.post.groupBy({
      by: ['group'],
      where: {
        organizationId: org,
        integrationId: id,
        deletedAt: null,
      },
    });
  }

  deleteChannel(org: string, id: string) {
    if (!org || typeof id !== 'string' || !id)
      throw new HttpException('Channel not found', 404);
    return this._integration.model.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org} FOR UPDATE`;
      const where = { id, organizationId: org };
      const channel = await tx.integration.findFirst({
        where,
        select: { deletedAt: true },
      });
      if (!channel) throw new HttpException('Channel not found', 404);
      if (channel.deletedAt) return;
      await retireComments(tx, org, id);
      const deletion = await retireChannel(tx, org, id);
      await tx.integration.update({
        where,
        data: { deletedAt: new Date() },
        select: { id: true },
      });
      return deletion;
    });
  }

  async deleteIntegrationsForAccount(tx: Prisma.TransactionClient, org: string) {
    const hash = (value: string) =>
      createHash('md5').update(value).digest('hex');

    await tx.post.updateMany({
      where: {
        organizationId: org,
        deletedAt: null,
      },
      data: {
        deletedAt: new Date(),
      },
    });

    const integrations = await tx.integration.findMany({
      where: {
        organizationId: org,
      },
    });

    // Channels here are soft-deleted. Their on-demand data has no archive
    // foreign key, so use the same cleanup as an individual unlink.
    // md5 is deterministic, so a hashed rootInternalId can still be matched
    // by checkPreviousConnections when the same channel is connected again
    // from a new account.
    for (const integration of integrations) {
      await retireComments(tx, org, integration.id);
      await tx.integration.update({
        where: {
          id: integration.id,
        },
        data: {
          name: hash(integration.name),
          internalId: hash(integration.internalId),
          appScopedId: null,
          rootInternalId: integration.rootInternalId
            ? hash(integration.rootInternalId)
            : null,
          token: hash(integration.token),
          refreshToken: integration.refreshToken
            ? hash(integration.refreshToken)
            : null,
          profile: integration.profile ? hash(integration.profile) : null,
          customInstanceDetails: integration.customInstanceDetails
            ? hash(integration.customInstanceDetails)
            : null,
          picture: null,
          deletedAt: integration.deletedAt || new Date(),
        },
      });
    }
  }

  async disableIntegrations(org: string, totalChannels: number) {
    const getChannels = await this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        disabled: false,
        deletedAt: null,
      },
      take: totalChannels,
      select: {
        id: true,
      },
    });

    for (const channel of getChannels) {
      await this._integration.model.integration.update({
        where: {
          id: channel.id,
        },
        data: {
          disabled: true,
        },
      });
    }
  }

  enableAllIntegrations(org: string) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        disabled: true,
        deletedAt: null,
      },
      data: {
        disabled: false,
      },
    });
  }

  getPlugsByIntegrationId(org: string, id: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        organizationId: org,
        integrationId: id,
      },
    });
  }

  createOrUpdatePlug(org: string, integrationId: string, body: PlugDto) {
    return this._plugs.model.plugs.upsert({
      where: {
        organizationId: org,
        plugFunction_integrationId: {
          integrationId,
          plugFunction: body.func,
        },
      },
      create: {
        integrationId,
        organizationId: org,
        plugFunction: body.func,
        data: JSON.stringify(body.fields),
        activated: true,
      },
      update: {
        data: JSON.stringify(body.fields),
      },
      select: {
        activated: true,
      },
    });
  }

  changePlugActivation(orgId: string, plugId: string, status: boolean) {
    return this._plugs.model.plugs.update({
      where: {
        organizationId: orgId,
        id: plugId,
      },
      data: {
        activated: !!status,
      },
    });
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.findMany({
      where: {
        integrationId,
        methodName,
        value: {
          in: id,
        },
      },
    });
  }

  async saveExisingData(
    methodName: string,
    integrationId: string,
    value: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.createMany({
      data: value.map((p) => ({
        integrationId,
        methodName,
        value: p,
      })),
    });
  }

  // A page of the channels that still have a token stored plain, for the
  // workflow that encrypts the tokens that were stored before the encryption
  getPlainTokens(afterId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        ...(afterId ? { id: { gt: afterId } } : {}),
        OR: [
          {
            AND: [
              { token: { not: '' } },
              { token: { not: { startsWith: ENCRYPTED_PREFIX } } },
            ],
          },
          {
            AND: [
              { refreshToken: { not: '' } },
              { refreshToken: { not: { startsWith: ENCRYPTED_PREFIX } } },
            ],
          },
        ],
      },
      orderBy: {
        id: 'asc',
      },
      take: 500,
      select: {
        id: true,
        token: true,
        refreshToken: true,
        updatedAt: true,
      },
    });
  }

  // Stores the plain tokens of a channel encrypted. They are only stored when
  // they are still the tokens that were read, so a refresh that ran in between
  // is never overwritten, and the update date of the channel is kept.
  async encryptStoredTokens(
    integration: Pick<
      Integration,
      'id' | 'token' | 'refreshToken' | 'updatedAt'
    >
  ) {
    // one of the two can already be encrypted
    const encrypt = async (value: string | null) =>
      !value || this._encryptionService.isEncrypted(value)
        ? value
        : this._encryptionService.encrypt(value);

    const token = (await encrypt(integration.token))!;
    const refreshToken = await encrypt(integration.refreshToken);

    const { count } = await this._integration.model.integration.updateMany({
      where: {
        id: integration.id,
        token: integration.token,
        refreshToken: integration.refreshToken,
      },
      data: {
        token,
        refreshToken,
        updatedAt: integration.updatedAt,
      },
    });

    return count === 1;
  }

  async getPostingTimes(orgId: string, integrationsId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        ...(integrationsId ? { id: integrationsId } : {}),
        organizationId: orgId,
        disabled: false,
        deletedAt: null,
      },
      select: {
        postingTimes: true,
      },
    });
  }
}
