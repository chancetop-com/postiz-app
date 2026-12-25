import { vi } from 'vitest';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { matchesIntegrationWhere } from './integration-where';

type Row = {
  id: string;
  organizationId: string;
  internalId: string;
  rootInternalId: string | null;
  providerIdentifier: string;
  name: string;
  picture: string | null;
  profile: string | null;
  token: string;
  refreshToken: string;
  tokenExpiration: Date | null;
  disabled: boolean;
  deletedAt: Date | null;
  refreshNeeded: boolean;
  inBetweenSteps: boolean;
  type: string;
  customInstanceDetails: string | null;
  additionalSettings: string | null;
  scopes: string | null;
  postingTimes: string;
  customerId: string | null;
  customer?: any;
  browserBindingId?: string | null;
  browserBinding?: any;
  customName?: string | null;
  isBetweenSteps?: boolean;
};

const createInMemoryStore = () => {
  const rows: Row[] = [];
  let seq = 0;

  const clone = (r: Row) => ({ ...r });
  const apply = (target: Row, data: Record<string, any>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined) (target as any)[k] = v;
    }
  };

  const integration = {
    findFirst: async (args: any = {}) => {
      const found = rows.find((r) => matchesIntegrationWhere(r, args?.where));
      return found ? clone(found) : null;
    },
    findUnique: async (args: any = {}) => {
      const orgId = args?.where?.organizationId_internalId?.organizationId;
      const internalId = args?.where?.organizationId_internalId?.internalId;
      const found = rows.find(
        (r) =>
          (orgId ? r.organizationId === orgId && r.internalId === internalId : r.id === args?.where?.id)
      );
      return found ? clone(found) : null;
    },
    findMany: async (args: any = {}) =>
      rows.filter((r) => matchesIntegrationWhere(r, args?.where)).map(clone),
    count: async (args: any = {}) =>
      rows.filter((r) => matchesIntegrationWhere(r, args?.where)).length,
    update: async (args: any) => {
      const target = rows.find((r) => matchesIntegrationWhere(r, args?.where));
      if (!target) throw new Error('Row not found');
      apply(target, args.data);
      return clone(target);
    },
    updateMany: async (args: any) => {
      const matches = rows.filter((r) => matchesIntegrationWhere(r, args?.where));
      for (const r of matches) apply(r, args.data);
      return { count: matches.length };
    },
    upsert: async (args: any) => {
      const key = args.where?.organizationId_internalId;
      const existing = rows.find(
        (r) => r.organizationId === key.organizationId && r.internalId === key.internalId
      );
      if (existing) {
        apply(existing, args.update);
        return clone(existing);
      }
      const created: Row = {
        id: `int-${++seq}`,
        organizationId: key.organizationId,
        internalId: key.internalId,
        rootInternalId: args.create.rootInternalId ?? key.internalId,
        providerIdentifier: args.create.providerIdentifier,
        name: args.create.name,
        picture: args.create.picture ?? null,
        profile: args.create.profile ?? null,
        token: args.create.token,
        refreshToken: args.create.refreshToken ?? '',
        tokenExpiration: args.create.tokenExpiration ?? null,
        disabled: false,
        deletedAt: null,
        refreshNeeded: false,
        inBetweenSteps: !!args.create.inBetweenSteps,
        type: args.create.type ?? 'social',
        customInstanceDetails: args.create.customInstanceDetails ?? null,
        additionalSettings: args.create.additionalSettings ?? '[]',
        scopes: null,
        postingTimes: args.create.postingTimes ?? '[]',
        customerId: null,
      };
      rows.push(created);
      return clone(created);
    },
  };

  const noopTable = {
    deleteMany: async () => ({ count: 0 }),
    delete: async () => undefined,
    findFirst: async () => null,
    upsert: async () => undefined,
  };
  const model: any = {
    integration,
    $transaction: async (fn: (tx: any) => Promise<any>) =>
      fn({
        $queryRaw: async () => [{ id: 'org-a' }],
        integration,
        socialCommentTemplate: noopTable,
        tikTokHighIntent: noopTable,
        socialCommentMute: noopTable,
        socialCommentBlock: noopTable,
        socialCommentWrite: noopTable,
        socialCommentArchive: noopTable,
        socialCommentCutoff: noopTable,
      }),
  };

  return { rows, integration, model };
};

export const makeDashboardHarness = (providers: Record<string, any>) => {
  const store = createInMemoryStore();
  const orgA = {
    id: 'org-a',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    isTrailing: false,
    apiKey: 'api-key-a',
    deletedAt: null,
  };
  const orgB = {
    id: 'org-b',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    isTrailing: false,
    apiKey: 'api-key-b',
    deletedAt: null,
  };
  const orgs: Record<string, typeof orgA> = { 'org-a': orgA, 'org-b': orgB };

  const repository = new IntegrationRepository(
    { model: store.model } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    new EncryptionService()
  );
  const manager = {
    getAllowedSocialsIntegrations: () => Object.keys(providers),
    getSocialIntegration: (identifier: string) => providers[identifier],
    getMigrationTarget: () => undefined,
    getMigrationSources: () => [],
    isDashboardCallable: () => false,
  } as any;
  const service = new IntegrationService(
    repository,
    {} as any,
    manager,
    { inAppNotification: vi.fn(async () => undefined) } as any,
    {} as any,
    {} as any,
    new EncryptionService(),
    new ConnectLinkRepository()
  );
  const refreshService = new RefreshIntegrationService(
    manager,
    service,
    {} as any
  );
  // stub temporal workflow start in unit test
  vi.spyOn(refreshService, 'startRefreshWorkflow').mockResolvedValue(false as any);

  const authController = new IntegrationsController(
    manager,
    service,
    {} as any,
    refreshService,
    { channelActions: () => [] } as any
  );
  const callbackController = new NoAuthIntegrationsController(
    manager,
    service,
    refreshService,
    { getOrgById: async (id: string) => orgs[id] || null } as any,
    { channelLimit: async () => undefined, check: async () => ({ can: () => true }) } as any
  );

  return {
    store,
    manager,
    orgA,
    orgB,
    service,
    refreshService,
    authController,
    callbackController,
  };
};
