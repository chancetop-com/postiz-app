#工单10实测记录：纯增量特性与 schema随合并落地

在隔离克隆 `/tmp/postiz-wf10/repro`（`git clone --local --no-hardlinks`）重放 `01`的投影法，未写 `main`、未写工作区。
Git2.50.1，Node22.22.3，Prisma CLI6.5.0（用仓库根 `node_modules/.bin/prisma`）。

##一、输入与合并树复现

```sh
M=0969bbe39ae9e44006f6eda49e686527a5aa81c0 #定制 main
U=4a398a461488914be4322df19af1d489c8c40d9f # v2.26.2提交
B=12e34e52bc0dde0bbdcc0f352c06ed6bee49f137 # v2.26.1内容基线
P=$(git commit-tree "$M^{tree}" -p "$B" -m "projection: main tree onto v2.26.1")
git checkout -q "$P" && git merge --no-ff --no-commit "$U"
```

-投影提交 `09a17fc8f85afa538831acbb58a6da186e9b14f3`，树与 `$M^{tree}`相同；
 `git merge-base --all $P $U` = `12e34e52bc…`。
- `git diff --name-only --diff-filter=U` = **26**条，与 `01`的清单逐项相同。
-与工单直接相关的冲突只有1条：`libraries/nestjs-libraries/src/database/prisma/notifications/notification.service.ts`
 （第56–84行，`queueDigest()`调用 vs上游内联的 `digestEmailWorkflowV2`信令）。

##二、schema：纯增量，直接合并

对比 `main` schema与合并后的 schema（`prisma migrate diff --from-schema-datamodel … --to-schema-datamodel … --script`）：

```sql
ALTER TABLE "User" ADD COLUMN "reviewAskCount" INTEGER NOT NULL DEFAULT0,
 ADD COLUMN "reviewAskedAt" TIMESTAMP(3),
 ADD COLUMN "reviewBannerClosedAt" TIMESTAMP(3),
 ADD COLUMN "reviewClickedAt" TIMESTAMP(3),
 ADD COLUMN "reviewOptOutAt" TIMESTAMP(3);
ALTER TABLE "Credits" ADD COLUMN "mediaId" TEXT, ADD COLUMN "source" TEXT;
ALTER TABLE "Post" ADD COLUMN "publishedAt" TIMESTAMP(3);
```

只有这3条、8个列；**没有 DROP / RENAME /改类型 /改默认值 /增删索引 /增删关系**。

|结构量 | main |合并后 |
| --- | --- | --- |
| `model` |97 |97 |
| `@@index` |181 |181 |
| `@@unique` |29 |29 |
| `@relation`字段 |78 |78 |
|模型名集合 | — |完全相同 |

`prisma validate --schema <merged>` →有效。
定制6模型（`BrowserPublishingMerchant`、`BrowserProfileBinding`、`BrowserPostOccurrence`、
`BrowserPublicationDelivery`、`FirstPaymentConversion`、`AcceptedOrganizationInvite`）
与 `Integration.browserBindingId/credentialRevision`、`Post.browser*`列全部在位，新增列不与它们发生关系或索引交集。

**旧库同步后的取值**（本仓库无 migration历史，用 `package.json`的 `prisma-db-push`）：
`User.reviewAskCount`由 `DEFAULT0`补齐为0；`reviewAskedAt`/`reviewClickedAt`/`reviewOptOutAt`/
`reviewBannerClosedAt`、`Credits.mediaId`/`source`、`Post.publishedAt`对历史行为 `NULL`。
无「NOT NULL且无默认值」的新列。

##三、`Post.publishedAt`：上游只写不读，定制主发布路径漏写

上游来源提交 `ec6dddc51`（`feat(posts): store when the platform confirmed a publish in Post.publishedAt`）。

-全仓（排除 `.prisma`生成物）**没有任何读取 `publishedAt`的代码**，只有一处写入：
 `posts.repository.ts:1052`，在 `updatePost()`（`state:'PUBLISHED'` + `releaseURL` + `releaseId`）。
- `updatePost`的调用方是 orchestrator各版本 `post.workflow.*`经 `post.activity.ts:172`；
父帖与串帖子项各自调用一次，循环帖每次发生都覆盖——与上游提交说明一致。
- **定制端另有一个 PUBLISHED终态写入点**：`browser-occurrence.repository.ts:449-459`
 （浏览器发布/SAU复核落定：`outcome === 'published'` → `state:'PUBLISHED'`，`repeat` → `QUEUE`），
 **不写 `publishedAt`**。这是本 fork的主要发布路径。
-其余 `state:'PUBLISHED'`命中全部是读过滤、webhook负载或 admin统计，不是写入。

结论：今天无行为差异（无人读）；但若后续版本开始消费 `publishedAt`，浏览器发布帖会全部为 `NULL`。
**实施要求**：在该终态写入点、`outcome === 'published'`且非 `repeat`时写 `publishedAt: new Date()`。

##四、超级管理员改角色：可直接合并，商户共享账户不变量保持

上游 `23f9c85fb`（`PUT /settings/team/:id`，DTO + `updateTeamMemberRole` +前端角色选择器）。

-调用者判定：`org.users[0].role !== 'SUPERADMIN'` →400。`org.users`来自
 `getOrgsByUserId()`，被 `where: { userId }`过滤成**调用者自己的成员记录**，所以判的是调用者角色，不是「组织首个成员」。
-目标判定：目标必须是本组织成员；`member.role === 'SUPERADMIN'` →400（超管不可被改）；
 DTO `@IsIn(['USER','ADMIN'])`。路由策略 `[Create, TEAM_MEMBERS]`或 `[Create, ADMIN]`。
-定制端的商户不变量：
 - `channel-access.ts`的 `ssoMerchantOwnerWhere`要求商户成员 `role: 'SUPERADMIN'`；
 - `resolveMerchantOwner`用 `(!member.role || member.role === 'SUPERADMIN')`识别商户；
 -商户 SSO用户在 `createOrgAndUser`中以 `SUPERADMIN`建立组织（`auth.service.ts:577`）。
新端点拒绝改 SUPERADMIN，因此上述不变量**不会被角色变更破坏**。
-定制端不读 `ADMIN`角色做业务分流（`organization.service.ts:267`的层级判断只在**移除成员**用；
 `canUseSuperAdminApi`依赖 `user.isSuperAdmin`平台标记，不是组织角色）。因此商户把某个成员
提升/降级为 ADMIN/USER不改变定制行为。
-与邀请处理的关系：上游 `e09a35a7b`把 `inviteTeamMember()`的发信改成 try/catch + `{url, emailFailed:true}`；
定制端在同一文件只加了 `getActiveMembership`/`activationInvitation`与 `createMaxUser`格式化，hunk不重叠，
合并后两者共存（已读合并文件确认）。定制邀请凭据走 `acceptedOrganizationInvite`，不读角色。
-唯一的产品性事实（不需要改代码）：商户共享身份是组织的 SUPERADMIN，因此**它获得了改其他成员角色的能力**。
这是组织所有者的自然权限；仓库内没有依赖「商户不能改角色」的流程。

##五、四处小改动与 review-ask的落点

|项 |上游文件 |定制端是否改过该文件 |合并结果 |
| --- | --- | --- | --- |
|隐藏 User角色的 Agents/Dev页 | `apps/frontend/src/components/layout/settings.component.tsx` | **否** |自动应用；该文件是 `/(site)/settings`实际渲染的 `SettingsPopup` |
|邀请邮件失败回显 | `organization.service.ts`、`teams.component.tsx` |服务：是（不重叠）；前端：否 |自动合并，`{url, emailFailed:true}`与定制邀请逻辑共存 |
| Instagram `/me`日志 | `instagram.standalone.provider.ts` |是（同文件不同函数） |自动合并；`me`字段与定制 `hasExtension`/规则常量共存 |
| review-ask页面与公开接口 | `(preview)/review-ask/[action]/page.tsx`、`public.controller.ts`、`users.controller.ts`、`proxy.ts` |前端页面为新文件；控制器/proxy被定制改过 |自动合并，标记0 |

补充事实：

- review-ask完全由 `reviewAskSettings().url`门控，而 `url`仅在 `process.env.STRIPE_PUBLISHABLE_KEY`
存在时非空（否则 `''`）。`getReviewAsk()`返回 `{show:false}`，`claimReviewAskEmail()`返回 `''`。
本 fork的可选服务基线（`.env.example`空值、`docker-compose.yaml`空值、`tests/optional-services-*`删除该键）
是不配置 Stripe，因此横幅与邮件在生产默认配置下都是关闭的。
- `proxy.ts`的 `/review-ask/`放行是**无害的**：定制 proxy已不再做服务端鉴权跳转，所有非 API路径最终都
 `topResponse`；真正的校验是公开接口上的 HMAC（`createHmac('sha256', JWT_SECRET)` + `timingSafeEqual`）。
- `POST /public/review-ask/:action`属于 `PublicController`，该控制器不在 `api.module.ts`的
 `authenticatedController`列表里，未登录可达；`main.ts`的 `/public/automations`、`/copilot`、`/posts`
特殊中间件不覆盖它。
- **已测到的连带破坏**：`PublicController`新增构造依赖 `UsersService`，定制测试
 `tests/meta-automation.test.ts:575`的 `providers`没有提供它，合并后该套件在 Nest装配阶段崩溃
 （`01`的「全取定制/全取上游」两棵树都如此）。**实施要求**：测试模块补
 `{ provide: UsersService, useValue: {} }`（或实现 `getReviewAsk`替身），不属于产品代码改动。
- **`i18n.lock`不需要手工并集**：定制端自 v2.26.1起只改了3行（`made_with_ai`替换、一处 checksum、补
 `channel_popup_blocked`），上游 +44行在文件尾部与664行附近，hunk不重叠；Git自动合并后
 `review_ask_*`7个 key与定制 key同时存在，冲突标记0。仓库内确实没有生成脚本，历史做法是
 `pnpm dlx lingo.dev@0.138.10 lockfile --force`。**只有**当实施阶段解 `en/zh` translation.json冲突时
改动了既有英文文案值，才需要按该命令重建 lock；只做键集并集则 lock仍然一致。

###与其它冲突票的边界

- `Credits.mediaId/source`的**列**随合并在位；但写出它们的提交 `02a41c24a`同时改了
 `media.controller.ts`、`media.service.ts`、`chat/tools/generate.image.tool.ts`、`launches/polonto.tsx`——
这四个正是 `07`的冲突文件。所以「AI额度用量表」的数据写入是否生效，属于 `07`的裁决，
本票只确认列与只读接口（`billing.controller.ts`、`subscription.*`）自动合并。
- `Post.publishedAt`的写入点在 `posts.repository.ts`，该文件的定制改动（`lockEditable`、浏览器发布）
与上游 `searchPosts`的冲突归 `08/09`；本票只确认新列与 `updatePost`的写入行已自动合并。

##六、notification.service.ts：唯一需要裁决的点

冲突形状（合并树第56–84行）：

-定制侧：`inAppNotification(digest=true)` → `queueDigest(orgId, subject, message, type)`；
 `queueDigest`以 workflowId `digest_email_workflow_<org>`信令 **v1**，并支持 `eventId`。
-上游侧：内联信令 **`digestEmailWorkflowV2`**，workflowId `digest_email_workflow_v2_<org>`；
 v2在每封摘要底部调用 `claimReviewAskEmail(userId)`追加 review-ask块。

实测两端差异：

|事实 |证据 |
| --- | --- |
| v1是定制增强版 | `digest.email.workflow.ts`：`setHandler`按 `eventId`去重；`sendEmailAsync`传第6参 `digest_<runId>_<userId>`作为收件人投递 ID |
|两处增强都有回归测试 | `tests/browser-notification-workflow.test.ts`: workflowId断言 `digest_email_workflow_`+org；signal载荷断言 `eventId`；另一用例断言三次运行的 `args[5]`为 `digest_batch-a_member`/`digest_batch-a_member`/`digest_batch-b_member` |
| `queueDigest`的唯一其它调用方 | `apps/orchestrator/src/activities/post.activity.ts:647`（浏览器发布成功通知，传 `workflowId`作 `eventId`） |
|上游为何新建 v2 | v2注释：`a new id, a signal to the old id reaches the running digestEmailWorkflow`——上游不愿改运行中的 v1 |
|合并后 activity仍保留定制第6参 | `email.activity.ts`的 `sendEmailAsync(..., replyTo?, deliveryId?)`，上游 v2只传4参也成立 |
|若保持 v1：review-ask邮件永不发送 | v1没有 `claimReviewAskEmail`；`digestEmailWorkflowV2`已注册但无人信令 |
|若切到 v2：定制2项增强丢失 | v2无 `eventId`去重、无收件人投递 ID |

**裁决（见 Answer）**：v1继续作为唯一摘要工作流，把 review-ask块移植进 v1（`patched('review-ask-digest')`保护），
不切 v2。这样三件事同时成立：上游特性不丢、定制两项可测增强不丢、运行中的 v1实例可安全重放。
不采「两个摘要工作流并存」——同一组织会在一小时内收到两封摘要。
