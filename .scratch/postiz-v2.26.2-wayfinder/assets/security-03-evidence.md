#工单03证据：三项回执加固在定制状态机上的实测

试算树：`/tmp/postiz-wf03/repo`（`git clone --local --no-hardlinks`），未写 `main`。

|角色 |值 |
| --- | --- |
|定制端 `main`（第一父） | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
|官方 v2.26.2（第二父提交） | `4a398a461488914be4322df19af1d489c8c40d9f` |
|内容基线 v2.26.1 | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` |
|投影提交 | `c9002c45b6a4242154f06673bfa734a010c4f818`（树 = `0969bbe39^{tree}`） |
|合并方式 |投影法 + `git merge --no-ff --no-commit`到 `4a398a46`，其余26条冲突一律取定制侧，删除 `.github/workflows/*`（含 `release-from-tag.yml`） |

命令与 `01`相同（见 [merge-trial-01](merge-trial-01.md)第二节）。为了只测本票，`node_modules`用符号链接指向工作区已安装的依赖；其余冲突文件（media/posts/track/auth等）取定制侧，
因此树上有8个属于05/06/07/08/09的类型错误，与本票无关。

##一、实测环境与夹具

-夹具：`tests/wf03-evidence.test.ts`用内存 Prisma表替换持久层（`findMany/findFirst/findUnique/update/updateMany/upsert/count` + `$transaction/$queryRaw`），service、repository、controller
均为此合并树上的真实代码；平台调用被计数，Redis为内存 Map。
-凭证类 provider用真实形状的 `customFields`/`authenticate`桩（`wordpress`，id由输入决定）。
-两种变体同一份测试：`custom` =定制侧现状；`fixed` =本票候选改动（见第三节）。

##二、实测结果

### A. customFields的 state单次消费

同一 state连发两次回调（第一次成功后立即重放）：

|量 | custom | fixed |
| --- | --- | --- |
| `authenticate`调用 | **2** | **1** |
|频道行数 |1 |1 |
|第一次结果 | `integration-1` | `integration-1` |
|第二次结果 | **成功**（复用同一行） | **400**「expired or was already used」 |
|第一次后 `login:state` | `verifier-1`（仍在） |已删除 |

现行为：customFields分支读 `login:`后不删，且 `!customFields`才删（`HEAD :131-133`），
所以 state在1小时内可无限重放，每次都带着提交的凭据重新认证并写频道。
候选改动把「state必须存在」扩展到位、并在保存成功后消费，与上游一致。

### B.同组织内 provider不一致的接管

组织内已有 `internalId=shared-id`、`providerIdentifier=mastodon`、`token=mastodon-token`、
`rootInternalId=mastodon-root`的频道；用同一 `internalId`的 `wordpress`（customFields）保存：

|量 | custom | fixed |
| --- | --- | --- |
|结果 |无错误，**直接改写原行** | `NotEnoughScopes`（仪表盘路径经过滤器为409；链接路径经 catch为409） |
| `providerIdentifier` | `mastodon` → **`wordpress`** | `mastodon`（不变） |
| `token` | `mastodon-token` → **`wp-token`** | `mastodon-token` |
| `rootInternalId` | `mastodon-root` → **`shared-id`** | `mastodon-root` |
| `name` |仍为「Mastodon account」 |不变 |

影响面：原频道的帖子、设置、历史都还挂在这一行上，但从此以攻击者填写的站点/凭据发布；
`rootInternalId`被改还会切断 oneTimeToken的共享分组。
定制端现有的等价保护只覆盖两条路径：
- Connect Link选页：`integration.service.ts:666-679`（页面 id来自平台列表）；
-仓储 upsert：`integration.repository.ts:616-625`的 `(!binding.dashboard || !!rootInternalId)`，
仪表盘凭据保存 `dashboard: true`且无 `rootInternalId`，条件为 false，**整段跳过**。
所以「仪表盘凭据类保存」是未覆盖的那条，与票面一致。

同一 provider重连仍放行（实测：`wordpress` → `wordpress`正常更新 token）。
软删除行不参与判断（`getIntegrationByInternalId`过滤 `deletedAt: null`），不会误伤。

### C.公共页保存限流

`POST /integrations/public/provider/:id/connect`连发31次（每次都会向平台查询页面）：

|量 | custom | fixed |
| --- | --- | --- |
|路由上的限流元数据 | **无** | `limit:30, ttl:3600000` |
|路由级守卫 | **无** | `ThrottlerRealIpGuard` |
|平台调用次数 | **31** |31（直调方法绕过守卫，见 C2） |
|失败后 selection |恢复 |恢复 |
|失败状态码 |500（平台错误原样抛出） |500（同） |

### C2.守卫真的会拦（同一 IP，独立计数器）

用真实 `ThrottlerRealIpGuard` +内存 `ThrottlerStorageService`，同一 IP调31次：

|量 | custom | fixed |
| --- | --- | --- |
|第1–30次 | allowed | allowed |
|第31次 | **allowed**（只受全局90/小时约束，而全局守卫对该路由直接放行） | **429** |

### C3.商户共享出口 IP的相互影响

两个商户（两个组织、两条 selection）从同一出口 IP各保存15次，再由第三个 IP保存1次：

|量 | custom | fixed |
| --- | --- | --- |
|商户 A |15次全放行 |15次全放行 |
|商户 B |16次全放行 | **15次放行，第16次429** |
|另一出口 IP |放行 |放行 |

按 IP计数时，同 NAT/代理后的商户共用一个30/小时的桶。这是需要用户拍板的一点（见第五节）。

##三、候选改动（逐处，已实测）

四处改动、两个文件之外无涉：

1. **state必须存在且保存后消费**：把 `login:${state}`的读取提到分支前，非链接、非 Telegram的
回调一律要求它存在；保存成功后对 `customFields`删除。失败（认证失败、限额、接管拒绝）
不删，保留上游「输错凭据可以重试」的性质。
2. **接管防护**：把 `getIntegrationByInternalId`提前成 `existing`，在限额检查前插入上游同款判断；
限额检查保持定制原有的 `!migration && !existing`语义。
3. **限流**：在 `@Post('/public/provider/:id/connect')`上补两行装饰器（与同文件 `/public/connect/:token`同款）。
4.未取上游该路由的 `body.pages`分支（属票05）。

```diff
diff --git a/apps/backend/src/api/routes/no.auth.integrations.controller.ts b/apps/backend/src/api/routes/no.auth.integrations.controller.ts
index 2e459af01..cb3ff42e2 100644
--- a/apps/backend/src/api/routes/no.auth.integrations.controller.ts
+++ b/apps/backend/src/api/routes/no.auth.integrations.controller.ts
@@ -103,14 +103,23 @@ export class NoAuthIntegrationsController {
       telegram && !link
         ? await this._integrationService.telegramCallbackState(body.state)
         : undefined;
+    // Every connect starts from an auth URL, which stored a code verifier
+    // under the state: a credential provider (whose verifier is unused) still
+    // needs it, so its state cannot be replayed once the channel is saved.
+    const storedVerifier = link
+      ? undefined
+      : await ioRedis.get(`login:${body.state}`);
     const getCodeVerifier = link
       ? link.codeVerifier
       : dashboardTelegram
       ? dashboardTelegram.verifier
       : integrationProvider.customFields
       ? 'none'
-      : await ioRedis.get(`login:${body.state}`);
-    if (!getCodeVerifier) {
+      : storedVerifier;
+    if (
+      !getCodeVerifier ||
+      (!link && !dashboardTelegram && !storedVerifier)
+    ) {
       // The state expires after an hour and is deleted once used (page reload)
       throw new HttpException(
         'This connection link expired or was already used, please connect the channel again',
@@ -344,15 +353,31 @@ export class NoAuthIntegrationsController {
           )
         : undefined;
 
-    // The guard skips this route (no org on the request), and the plan was
-    // checked when the auth URL was made, up to an hour ago
+    const existing = await this._integrationService.getIntegrationByInternalId(
+      org.id,
+      String(id)
+    );
+
+    // The save matches a channel by its id alone, so an id the workspace
+    // already has on another provider would take that channel over. Credential
+    // and web3 providers get the id from what the person typed or from a
+    // server they chose, not from the platform, so they never replace a
+    // channel of another provider
     if (
-      !migration &&
-      !(await this._integrationService.getIntegrationByInternalId(
-        org.id,
-        String(id)
-      ))
+      existing &&
+      existing.providerIdentifier !== integration &&
+        (integrationProvider.customFields ||
+        integrationProvider.isWeb3 ||
+        integrationProvider.externalUrl)
     ) {
+      throw new NotEnoughScopes(
+        'This account is already connected to this workspace as another channel'
+      );
+    }
+
+    // The guard skips this route (no org on the request), and the plan was
+    // checked when the auth URL was made, up to an hour ago
+    if (!migration && !existing) {
       const ability = await this._permissionsService.check(
         org.id,
         org.createdAt,
@@ -415,6 +440,12 @@ export class NoAuthIntegrationsController {
         }
       );
 
+    // a credential provider's state is used up by the connect that saved a
+    // channel, while a failed attempt can still retry with the same state
+    if (integrationProvider.customFields && !link) {
+      await ioRedis.del(`login:${body.state}`);
+    }
+
     this._refreshIntegrationService
       .startRefreshWorkflow(org.id, createUpdate.id, integrationProvider)
       .catch((err) => {
@@ -484,6 +515,9 @@ export class NoAuthIntegrationsController {
     };
   }
 
+  // Capped per IP, since a save can ask the platform about many pages
+  @UseGuards(ThrottlerRealIpGuard)
+  @Throttle({ default: { limit:30, ttl:3600000 } })
   @Post('/public/provider/:id/connect')
   async saveProviderPage(@Param('id') id: string, @Body() body: any) {
     if (!body.state) {
```

##四、回归

候选改动下（同一棵树、同一 `node_modules`）：

|套件 |结果 |
| --- | --- |
| `channel-public-connect-link.test.ts` |20 pass |
| `channel-connect-callback.test.tsx` |15 pass |
| `channel-connect-consent.test.tsx` |6 pass |
| `channel-connect-timezone.test.tsx` |1 pass |
| `channel-multistep-binding.test.ts` | pass（含「leaves a different existing binding in the same organisation alone」） |
| `channel-multistep-selection.test.tsx` |21 pass |
| `dashboard-channel-reconnect.test.ts` |10 pass |
| `channel-credentials.test.ts` |33 pass（含真实 PostgreSQL矩阵） |
| `session-oauth-state.test.ts` / `oauth-*` |25 pass |
| `security-psa-v2261.test.ts` |6 pass /1 fail（AE19ST） |

AE19ST的失败与**本票无关**：撤掉候选改动、同一棵树上重跑仍失败，报错相同
（`AI generation failed: Cannot read properties of undefined (reading 'model')`）。
它属于票07（`media.service`/`generate.image.tool`取定制侧后的契约缺口），`01`的「全取定制」
试算已记录为1 failed。

`tsc -p apps/backend/tsconfig.build.json`的22条错误全部落在别的票（05/06/07/10 +一处
未在本树 `prisma generate`导致的 `review*`/`mediaId`类型缺失），**没有一条指向本票文件**。

##五、待用户决定

1.三项是否都收（推荐都收：A/B/C各自可复现，且都不改变已有通道的重连行为）。
2.单次消费的时点：保存后（候选，失败可重试）vs认领时（更严，输错凭据要重新发起授权）。
3.限流键：按 IP（候选，与上游及本文件既有 `/public/connect/:token`一致，但共享出口会互相挤占）
 vs按组织（需先从 state解析组织，守卫要在 handler之前读 Redis/DB）
 vs保持上游30/小时但只卡「取用平台」的那一步。

##六、复现

```sh
#在 /tmp/postiz-wf03/repo（已构造好合并树）
cp tests/wf03-evidence.test.ts /tmp/ ; #文件全文见下
./node_modules/.bin/vitest run tests/wf03-evidence.test.ts # custom变体
WF03_FIXED=1 ./node_modules/.bin/vitest run tests/wf03-evidence.test.ts # fixed变体
```

夹具全文（`tests/wf03-evidence.test.ts`）：

```ts
import { matchesIntegrationWhere } from './fixtures/integration-where';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';

/**
 * Wayfinder ticket03 evidence (throwaway).
 *
 * Runs the real controller + service + repository of the v2.26.2 merge tree
 * (custom side of the three conflicting hunks) against an in-memory Prisma
 * table, and records:
 * A. whether a credential-provider (customFields) state can be replayed
 * B. whether a credential provider can take over another provider's channel
 * C. whether POST /integrations/public/provider/:id/connect is capped, and
 * how often a failed page save reaches the platform
 *
 * The same file is run again on the fixed variant; expectations are selected
 * by process.env.WF03_FIXED.
 */

const redis = vi.hoisted(() => {
 const store = new Map<string, string>();
 return {
 store,
 get: vi.fn(async (key: string) => store.get(key) ?? null),
 set: vi.fn(async (key: string, value: string) => {
 store.set(key, value);
 return 'OK';
 }),
 del: vi.fn(async (key: string) => (store.delete(key) ?1 :0)),
 };
});

vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
 ioRedis: redis,
}));

import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { ConnectLinkRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/connect.link.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';

const FIXED = process.env.WF03_FIXED === '1';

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
 refreshToken: string | null;
 tokenExpiration: Date | null;
 inBetweenSteps: boolean;
 deletedAt: Date | null;
 refreshNeeded: boolean;
 type: string;
 additionalSettings: string;
 postingTimes: string;
 customInstanceDetails: string | null;
 [key: string]: any;
};

let seq =0;
const row = (overrides: Partial<Row> = {}): Row => {
 seq +=1;
 return {
 id: `integration-${seq}`,
 organizationId: 'org-1',
 internalId: `account-${seq}`,
 rootInternalId: null,
 providerIdentifier: 'youtube',
 name: 'Old channel',
 picture: null,
 profile: 'old-handle',
 token: 'old-access-token',
 refreshToken: 'old-refresh-token',
 tokenExpiration: new Date(Date.now() -60_000),
 inBetweenSteps: false,
 deletedAt: null,
 refreshNeeded: false,
 type: 'social',
 additionalSettings: '[]',
 postingTimes: '[]',
 customInstanceDetails: null,
 ...overrides,
 };
};

const apply = (target: Row, data: Record<string, any>) => {
 for (const [key, value] of Object.entries(data)) {
 if (value !== undefined) target[key] = value;
 }
};

const createStore = () => {
 const rows: Row[] = [];
 const byId = (id: string) => {
 const found = rows.find((candidate) => candidate.id === id);
 if (!found) throw new Error(`No integration row ${id}`);
 return found;
 };

 const integration = {
 findMany: async ({ where }: { where?: Record<string, any> } = {}) =>
 structuredClone(
 rows.filter((candidate) => matchesIntegrationWhere(candidate, where))
 ),
 findFirst: async ({ where }: { where?: Record<string, any> } = {}) =>
 structuredClone(
 rows.find((candidate) => matchesIntegrationWhere(candidate, where)) ??
 null
 ),
 findUnique: async ({ where }: { where: Record<string, any> }) => {
 if (where.id) return rows.find((r) => r.id === where.id) ?? null;
 const key = where.organizationId_internalId;
 return (
 rows.find(
 (r) =>
 r.organizationId === key.organizationId &&
 r.internalId === key.internalId
 ) ?? null
 );
 },
 update: async ({
 where,
 data,
 }: {
 where: Record<string, any>;
 data: Record<string, any>;
 }) => {
 const target = byId(where.id);
 apply(target, data);
 return target;
 },
 updateMany: async ({
 where,
 data,
 }: {
 where: Record<string, any>;
 data: Record<string, any>;
 }) => {
 const affected = rows.filter((candidate) =>
 matchesIntegrationWhere(candidate, where)
 );
 affected.forEach((candidate) => apply(candidate, data));
 return { count: affected.length };
 },
 upsert: async ({
 where,
 create,
 update,
 }: {
 where: Record<string, any>;
 create: Record<string, any>;
 update: Record<string, any>;
 }) => {
 const key = where.organizationId_internalId;
 const existing = rows.find(
 (r) =>
 r.organizationId === key.organizationId &&
 r.internalId === key.internalId
 );
 if (existing) {
 apply(existing, update);
 return existing;
 }
 const created = { ...row(), ...create } as Row;
 rows.push(created);
 return created;
 },
 count: async ({ where }: { where?: Record<string, any> } = {}) =>
 rows.filter((candidate) => matchesIntegrationWhere(candidate, where))
 .length,
 };

 const tx = {
 integration,
 $queryRaw: async () => [{ id: 'org-1' }],
 };
 return { rows, integration, tx };
};

const makeWorld = (providers: Record<string, any>) => {
 const store = createStore();
 const repository = new IntegrationRepository(
 {
 model: {
 integration: store.integration,
 $transaction: (work: any) => work(store.tx),
 },
 } as any,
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
 isHiddenProvider: () => false,
 } as any;
 const refresh = { startRefreshWorkflow: vi.fn(async () => undefined) };
 const service = new IntegrationService(
 repository,
 {} as any,
 manager,
 { inAppNotification: vi.fn() } as any,
 refresh as any,
 {} as any,
 {} as any,
 new ConnectLinkRepository()
 );
 const permissions = {
 check: vi.fn(async () => ({ can: () => true })),
 channelLimit: vi.fn(async () => undefined),
 };
 const controller = new NoAuthIntegrationsController(
 manager,
 service,
 refresh as any,
 {
 getOrgById: vi.fn(async () => ({
 id: 'org-1',
 createdAt: new Date(0),
 deletedAt: null,
 isTrailing: false,
 apiKey: 'key-1',
 })),
 } as any,
 permissions as any
 );
 return { store, repository, manager, service, controller, refresh, permissions };
};

const credentialProvider = (id = 'site-1') => ({
 identifier: 'wordpress',
 name: 'WordPress',
 customFields: async () => [],
 isBetweenSteps: false,
 isChromeExtension: false,
 oneTimeToken: false,
 isWeb3: false,
 authenticate: vi.fn(async () => ({
 id,
 name: 'Site',
 accessToken: 'wp-token',
 refreshToken: '',
 expiresIn:3600,
 username: 'site',
 picture: '',
 additionalSettings: [],
 })),
});

beforeEach(() => {
 seq =0;
 redis.store.clear();
 redis.get.mockClear();
 redis.set.mockClear();
 redis.del.mockClear();
});

describe('A. credential-provider state replay', () => {
 it('records whether the same state can save a channel twice', async () => {
 const provider = credentialProvider('site-1');
 const { store, controller } = makeWorld({ wordpress: provider });
 redis.store.set('organization:state-1', 'org-1');
 redis.store.set('login:state-1', 'verifier-1');

 const body = { state: 'state-1', code: 'credentials', timezone:0 } as any;
 const first = await controller.connectSocialMedia('wordpress', body);
 const loginAfterFirst = redis.store.get('login:state-1');
 let secondError: any;
 let second: any;
 try {
 second = await controller.connectSocialMedia('wordpress', body);
 } catch (err) {
 secondError = err;
 }

 console.log(
 JSON.stringify({
 case: 'A',
 variant: FIXED ? 'fixed' : 'custom',
 authenticateCalls: provider.authenticate.mock.calls.length,
 rows: store.rows.length,
 loginAfterFirst,
 firstResult: first?.id,
 second: secondError
 ? { status: secondError.getStatus?.(), message: secondError.message }
 : { result: second?.id },
 })
 );

 expect(redis.store.get('login:state-1')).toBe(loginAfterFirst);
 if (FIXED) {
 expect(loginAfterFirst).toBeUndefined();
 expect(secondError).toMatchObject({ status:400 });
 expect(provider.authenticate).toHaveBeenCalledTimes(1);
 } else {
 expect(loginAfterFirst).toBe('verifier-1');
 expect(provider.authenticate).toHaveBeenCalledTimes(2);
 expect(secondError).toBeUndefined();
 }
 });
});

describe('B. channel takeover by a credential provider', () => {
 it('records what happens to an existing channel on another provider with the same id', async () => {
 const provider = credentialProvider('shared-id');
 const { store, controller } = makeWorld({ wordpress: provider });
 const existing = row({
 internalId: 'shared-id',
 rootInternalId: 'mastodon-root',
 providerIdentifier: 'mastodon',
 name: 'Mastodon account',
 token: 'mastodon-token',
 profile: 'mastodon-handle',
 });
 store.rows.push(existing);
 redis.store.set('organization:state-t', 'org-1');
 redis.store.set('login:state-t', 'verifier-t');

 let error: any;
 try {
 await controller.connectSocialMedia('wordpress', {
 state: 'state-t',
 code: 'credentials',
 timezone:0,
 } as any);
 } catch (err) {
 error = err;
 }

 console.log(
 JSON.stringify({
 case: 'B',
 variant: FIXED ? 'fixed' : 'custom',
 rows: store.rows.map((r) => ({
 internalId: r.internalId,
 providerIdentifier: r.providerIdentifier,
 name: r.name,
 token: r.token,
 rootInternalId: r.rootInternalId,
 })),
 error: error
 ? { status: error.getStatus?.(), message: error.message }
 : undefined,
 })
 );

 if (FIXED) {
 // NotEnoughScopes is rendered as409 by NotEnoughScopesFilter on the
 // dashboard path and mapped to409 by connectSocialMedia on the link path
 expect(error?.constructor?.name).toBe('NotEnoughScopes');
 expect(error.message).toContain('already connected');
 expect(existing.providerIdentifier).toBe('mastodon');
 expect(existing.token).toBe('mastodon-token');
 } else {
 expect(error).toBeUndefined();
 expect(existing.providerIdentifier).toBe('wordpress');
 expect(existing.token).not.toBe('mastodon-token');
 }
 });

 it('still allows reconnecting the same credential provider', async () => {
 const provider = credentialProvider('site-1');
 const { store, controller } = makeWorld({ wordpress: provider });
 const existing = row({
 internalId: 'site-1',
 rootInternalId: 'site-1',
 providerIdentifier: 'wordpress',
 token: 'old-wp',
 });
 store.rows.push(existing);
 redis.store.set('organization:state-r', 'org-1');
 redis.store.set('login:state-r', 'verifier-r');

 await controller.connectSocialMedia('wordpress', {
 state: 'state-r',
 code: 'credentials',
 timezone:0,
 } as any);

 expect(existing.providerIdentifier).toBe('wordpress');
 expect(existing.token).not.toBe('old-wp');
 });
});

describe('C. public page-save endpoint', () => {
 it('records the guard metadata and how often a failing save reaches the platform', async () => {
 const platform = {
 identifier: 'youtube',
 name: 'YouTube',
 isBetweenSteps: true,
 isChromeExtension: false,
 oneTimeToken: false,
 fetchPageInformation: vi.fn(async () => {
 throw new Error('platform says no');
 }),
 };
 const { store, controller } = makeWorld({ youtube: platform });
 const target = row({
 internalId: 'yt-root',
 providerIdentifier: 'youtube',
 inBetweenSteps: true,
 token: 'yt-token',
 });
 store.rows.push(target);

 const limit = Reflect.getMetadata(
 'THROTTLER:LIMITdefault',
 (controller as any).saveProviderPage
 );
 const guards = Reflect.getMetadata(
 '__guards__',
 (controller as any).saveProviderPage
 );

 let attempts =0;
 let lastStatus: number | undefined;
 let lastError: string | undefined;
 for (let i =0; i <31; i++) {
 attempts++;
 redis.store.set(
 `connectSelection:state-p:${target.id}`,
 'org-1'
 );
 try {
 await controller.saveProviderPage(target.id, {
 state: 'state-p',
 page: 'page-1',
 });
 } catch (err) {
 lastStatus = err instanceof HttpException ? err.getStatus() :500;
 lastError = (err as any)?.message;
 }
 }

 console.log(
 JSON.stringify({
 case: 'C',
 variant: FIXED ? 'fixed' : 'custom',
 throttleLimit: limit ?? null,
 guards: (guards ?? []).map((g: any) => g?.name ?? String(g)),
 attempts,
 platformCalls: platform.fetchPageInformation.mock.calls.length,
 lastStatus,
 lastError,
 selectionRestored: redis.store.has(
 `connectSelection:state-p:${target.id}`
 ),
 })
 );

 if (FIXED) {
 expect(limit).toBe(30);
 // the guard itself is proven by the decorator metadata; a direct method
 // call bypasses Nest's guard pipeline
 } else {
 expect(limit).toBeUndefined();
 }
 expect(platform.fetchPageInformation).toHaveBeenCalledTimes(31);
 });

 it('C2. the route guard refuses the31st save in the same hour', async () => {
 const platform = {
 identifier: 'youtube',
 name: 'YouTube',
 isBetweenSteps: true,
 isChromeExtension: false,
 oneTimeToken: false,
 fetchPageInformation: vi.fn(),
 };
 const { controller } = makeWorld({ youtube: platform });

 const { ThrottlerRealIpGuard } = await import(
 '@gitroom/nestjs-libraries/throttler/throttler.provider'
 );
 const { ThrottlerStorageService } = await import('@nestjs/throttler');
 const { Reflector } = await import('@nestjs/core');

 const guard = new ThrottlerRealIpGuard(
 { throttlers: [{ ttl:3600000, limit:90 }] } as any,
 new ThrottlerStorageService() as any,
 new Reflector()
 );
 await guard.onModuleInit();

 const request = {
 headers: { 'x-forwarded-for': '203.0.113.9' },
 ip: '203.0.113.9',
 url: '/integrations/public/provider/integration-1/connect',
 method: 'POST',
 };
 const response = {
 header: vi.fn(),
 setHeader: vi.fn(),
 };
 const context = {
 getHandler: () => (controller as any).saveProviderPage,
 getClass: () => controller.constructor,
 switchToHttp: () => ({
 getRequest: () => request,
 getResponse: () => response,
 }),
 } as any;

 const results: Array<number | 'allowed'> = [];
 for (let i =0; i <31; i++) {
 try {
 results.push((await guard.canActivate(context)) ? 'allowed' :403);
 } catch (err: any) {
 results.push(err?.getStatus?.() ??500);
 }
 }

 console.log(
 JSON.stringify({
 case: 'C2',
 variant: FIXED ? 'fixed' : 'custom',
 firstAllowed: results[0],
 thirtieth: results[29],
 thirtyFirst: results[30],
 allowedCount: results.filter((r) => r === 'allowed').length,
 })
 );

 if (FIXED) {
 expect(results[29]).toBe('allowed');
 expect(results[30]).toBe(429);
 } else {
 // only the global90/hour cap applies, the route adds no cap of its own
 expect(results[30]).toBe('allowed');
 }
 });

 it('C3. two merchants sharing one egress IP share the30/hour cap', async () => {
 const platform = {
 identifier: 'youtube',
 name: 'YouTube',
 isBetweenSteps: true,
 isChromeExtension: false,
 oneTimeToken: false,
 fetchPageInformation: vi.fn(),
 };
 const { controller } = makeWorld({ youtube: platform });

 const { ThrottlerRealIpGuard } = await import(
 '@gitroom/nestjs-libraries/throttler/throttler.provider'
 );
 const { ThrottlerStorageService } = await import('@nestjs/throttler');
 const { Reflector } = await import('@nestjs/core');

 const guard = new ThrottlerRealIpGuard(
 { throttlers: [{ ttl:3600000, limit:90 }] } as any,
 new ThrottlerStorageService() as any,
 new Reflector()
 );
 await guard.onModuleInit();

 const contextFor = (ip: string) =>
 ({
 getHandler: () => (controller as any).saveProviderPage,
 getClass: () => controller.constructor,
 switchToHttp: () => ({
 getRequest: () => ({
 headers: { 'x-forwarded-for': ip },
 ip,
 url: '/integrations/public/provider/integration-1/connect',
 method: 'POST',
 }),
 getResponse: () => ({ header: vi.fn(), setHeader: vi.fn() }),
 }),
 } as any);

 const run = async (ip: string, times: number) => {
 const out: Array<number | 'allowed'> = [];
 for (let i =0; i <times; i++) {
 try {
 out.push((await guard.canActivate(contextFor(ip))) ? 'allowed' :403);
 } catch (err: any) {
 out.push(err?.getStatus?.() ??500);
 }
 }
 return out;
 };

 const merchantA = await run('198.51.100.7',15);
 const merchantB = await run('198.51.100.7',16);
 const otherEgress = await run('203.0.113.50',1);

 console.log(
 JSON.stringify({
 case: 'C3',
 variant: FIXED ? 'fixed' : 'custom',
 merchantA: { allowed: merchantA.filter((r) => r === 'allowed').length },
 merchantB: {
 allowed: merchantB.filter((r) => r === 'allowed').length,
 last: merchantB[merchantB.length -1],
 },
 otherEgress: otherEgress[0],
 })
 );

 if (FIXED) {
 expect(merchantA.filter((r) => r === 'allowed').length).toBe(15);
 expect(merchantB.filter((r) => r === 'allowed').length).toBe(15);
 expect(merchantB[15]).toBe(429);
 expect(otherEgress[0]).toBe('allowed');
 }
 });
});
```
