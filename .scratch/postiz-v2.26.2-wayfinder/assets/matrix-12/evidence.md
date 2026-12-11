# 工单 12 取证：十项安全修复与保留契约在合并树上的验收前提

取证时间：2026-12-10。**未写 `main`。**

用到的树：

|树 |路径 |含义 |
| --- | --- | --- |
|基线 |`main@0969bbe39`（工作区） |定制现状 |
|26 条全取定制 |`/tmp/postiz-wf01` 的 `trial/ours`（`94af7a8e2`） |01 的试算树 |
|26 条全取上游 |`/tmp/postiz-wf01-theirs`（`trial/theirs`，`9dec4c7e7`） |01 的试算树 |
|冲突全取定制 + 删 `release-from-tag.yml` |`/tmp/postiz-wf05/repro @ 3880af5d8` |05 的树；本文件的「合并树」指它 |

`/tmp/postiz-wf05/repro` 先把 `.prisma/client` 按合并后 schema 重新生成，`tsc -p apps/backend` 剩 **8 个错误**，与 [01 的第四节](../merge-trial-01.md)逐条一致（`saveProviderPages`、`TrackService.identify`×2、`track()`×2、`createConnectLink`×2、`stripe.service`），说明这棵树与 01 的投影一致。

##一、十项在合并树上的实际状态

**六项已经在那棵树里**（它们与定制端没有文本冲突，或冲突不在业务行上，git 三方合并自动带入了上游内容）：

|# |修复 |合并树上的证据 |来源提交 |
| --- | --- | --- | --- |
|4 | `/public/stream` 固定类型 + nosniff + CSP |`public.controller.ts:313-315` 三行头；定制的 `mp4/mov/m4v/webm` 白名单与 `Range`/416/206 全在（`:298`、`:353-363`） |`e8e01dfa4` |
|5 | `/copilot/*` 非 JSON → 415 |`main.ts:49-54`，位于 50mb JSON 解析（`:56`）之前 |`e8e01dfa4` |
|6 | OAuth 应用 redirect 仅 http/https |`oauth.service.ts:64` 的 `isWebUrl` + `:383` 的使用点；两个 DTO 的 `protocols: ['http','https']` |`e8e01dfa4` |
|7 | 超级管理员 API 需 `role: SUPERADMIN` |`organization.repository.ts:85` 的 `role: Role.SUPERADMIN`；`canUseSuperAdminApi`（`organization.service.ts:84`）是 `SuperAdminGuard` 与 `public.auth.middleware` 的唯一判据 |`e8e01dfa4` |
|9 | `ws` 升至 8.23.1 |`package.json:238` `^8.23.1`；锁文件解析为 **8.23.2**（`main` 是 8.22.0） |`7edebd847` |
|10 | 帖子 HTML 属性转义 |`strip.html.validation.ts:136-155` 的 `escapeAttributes`，`:170` 套在 `serialize(parseFragment(...))` 外面 |`ccbc0f00b` |

**四项在那棵树里不存在**（必须由实施期按 02/03 的规格手写，或者已经写了一半）：

|# |缺什么 |合并树上的现状 |
| --- | --- | --- |
|1 |回执处对 `provider:${state}` 的**校验** |三处签发点已自动带了 `provider:` 写入（`trial/ours` 的 `integrations.controller.ts:323`、`public.integrations.controller.ts:439`、`enterprise.controller.ts:114`），但 `finishOAuth` 里**没有**读它（`grep 'provider:${body.state}'` 为 0 条）；`finishOAuth` 的判据是 `!getCodeVerifier` |
|2 |customFields 的 state 保存后消费 |`no.auth.integrations.controller.ts:131` 只在 `!link && !customFields && !telegram` 时删 `login:`，即凭据类 state 不消费 |
|3 |同组织跨 provider 接管防护 |只有定制的 `checkPreviousConnections(...)` → `412`（`:280-286`），没有上游按 `providerIdentifier !== integration && (customFields || isWeb3 || externalUrl)` 的判断；03 已实测这条 412 拦不住 mastodon→wordpress 原地改写 |
|8 |`startConnectLink` 补写 `provider:${state}` |定制的 `startConnectLink`（`integration.service.ts`）只调 `connectLinks.startAuthorization(state, token, codeVerifier)`，不写 `provider:` |

结论：**这十项不是「能不能测」的问题，是「四项还没落」。** 六项今天就能在合并树上跑回归；四项要等 02/03 的实施。

##二、上一批 9 项（15 条断言）的回归现状

`NOT_SECURED= pnpm exec vitest run tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx`，三棵树、同一份 `node_modules` 来源：

|树 |结果 |原始日志 |
| --- | --- | --- |
|`main@0969bbe39` |**15/15 通过** |[raw-main-psa.log](raw-main-psa.log) |
|`trial/ours`（全取定制） |**7 条里 1 条失败**：AE19ST。日志显示 `AI generation failed: Cannot read properties of undefined (reading 'model')`，即测试里的 `SubscriptionRepository` 构造参数少传了 |[raw-ours-psa-fixturefix.log](raw-ours-psa-fixturefix.log)（已修夹具的版本） |
|`trial/theirs`（全取上游） |**15 条里 4 条失败** |[raw-theirs-psa.log](raw-theirs-psa.log) |

###2.1 `ours` 的失败是夹具，不是退化

合并后 `SubscriptionRepository` 的构造器是 **8 参**（`_subscription/_organization/_user/_credits/_usedCodes/_media/_clipping/_transaction`），上一批测试只传了 **6 个**。少传的两个让第 6 参 `_transaction` 落到了 `_clipping` 的位置，`useCredit` 的事务替身因此缺失，`_openAi.generateImage` 一次都没被调用。

在 `/tmp/postiz-wf05/repro` 上把第 4 参之后补齐为 `{} as any, {} as any, {} as any` 再跑，**7/7 通过**（[raw-ours-psa-fixturefix.log](raw-ours-psa-fixturefix.log)）。这一条就是 07 已经点名的「SubscriptionRepository 6 参 → 8 参」夹具必改项；它证明上一批 9 项在「取定制」的合并树上**不退化，前提是把夹具修好**。

###2.2 `theirs` 的 4 条失败里有 3 条是策略差异、1 条是真退化

- AD91TP 两条：`(imagesList || []).filter is not a function`，`posts.service.updateMedia` 的两侧签名不同，测试按定制的 5 参调用；
- 6B4FK5：`authService.createOAuthStateToken is not a function`，上游删了这个方法；
- AE19ST：`MediaService` 上没有 `storeMedia`，上游换了存储路径。

这三类都是「全取上游」这个策略本身造成的，不是测试写错；它们与 01 的结论（全取上游不可交付）互相印证。

###2.3 另两个必须一起修的夹具

- `tests/meta-automation.test.ts`：上游给 `PublicController` 加了 `UsersService` 依赖，测试模块没提供。`main` 上 8/8 通过；合并树上套件挂。不修它，「上一批无退化」无法判定。
- 上面 2.1 的 `SubscriptionRepository` 8 参。

两项都属回归基线的**机械前提**，不含任何产品取舍。

##三、本地可证 / 必须标外部待验

|# |本地断言足以证明的 |必须外部（浏览器/真平台） |
| --- | --- | --- |
|1 |三处签发写 `provider:<state>`；跨 provider 回执 400 且 `authenticate` 未调用；同 provider 正常 |真实平台授权页是否带 `state`（不可控） |
|2 |同一 customFields state 二次回执 400、`authenticate` 只 1 次 |无 |
|3 |跨 provider 同 id 的凭据保存 409、原行逐字段不变；同 provider 重连成功 |无 |
|4 |三行头逐字固定；`Content-Type` 不再反射上游；`Range` → 206；416 分支 |**HTML 伪装 `.mp4` 不执行脚本**依赖真实浏览器（04 已用 Chrome 158 headless 一次性证过） |
|5 |`text/plain;application/json` → 415；`application/json` → 200；中间件在 JSON 解析之前 |**CSRF 本身**依赖真实浏览器 CORS 预检语义 |
|6 |DTO 拒绝 `javascript:`/`data:`；存量静态应用在 `authorize` 时被 400 |无 |
|7 |非 SUPERADMIN 成员/受邀超管无法通过 `canUseSuperAdminApi`；`getSuperAdminUser` 只认 SUPERADMIN |无 |
|8 |`startConnectLink` 写入 `provider:<state>`（与 1 同一断言组） |无 |
|9 |锁文件解析的 `ws` 版本 ≥ 8.23.1；三处 override |无 |
|10 |`stripHtmlValidation` 对属性值里的 `<`/`>` 输出实体；正文格式化与 mention 不受影响 |无 |

##四、给验收矩阵的硬事实

1. **六项已在合并树、四项待实施。** 矩阵必须区分「已在树上的行为」和「实施后才存在的修复」，否则「本地通过」会被当成「已修」。
2. **上一批 15 条在取定制的合并树上可全绿，前提是两处夹具修复。** 这两处修复本身就是 07 与 01 的已知实施项，不新增取舍。
3. **`typecheck` 是三应用、且必须含 `prisma generate`。** 在 `/tmp/postiz-wf05/repro` 上不跑 `prisma generate` 会多出 13 条 `review*`/`Credits.*` 的假错误（Prisma 客户端是旧的），跑完只剩 8 条真实契约错误。
4. **`k8s/tests/runtime-contract.test.sh` 不在 `pnpm test` 的收集范围**（`vitest.config.mts` 只收 `tests/**/*.test.ts[x]`），第 9 项的 Node/pnpm 断言是否接进验收入口是一个独立选择（见工单 13 的约束）。
