# v2.26.2双亲合并试算记录

在隔离克隆 `~/…/tmp/postiz-wf01`（`git clone --local --no-hardlinks`）完成，未写 `main`。Git2.50.1，Node22.22.3，pnpm10.6.1。

##一、固定输入（含对地图的两处更正）

|角色 |值 |说明 |
| --- | --- | --- |
|定制端 `main`（第一父） | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |会话开始时是 `f1d050ce8`；用户中途追加了 `0969bbe39`。两版冲突清单**逐项相同**，故结论对两者都成立 |
|官方 v2.26.2 **提交**（第二父） | `4a398a461488914be4322df19af1d489c8c40d9f` | **必须用这个** |
|官方 v2.26.2 **标签对象** | `f4e341069d9e76158be2b2d91b616f63f71413f1` | `git cat-file -t` = `tag`，不能当父提交 |
|内容基线（v2.26.1） | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` | |

> **更正1（地图写反了）**：地图 Notes写「第二父用提交 `f4e34106`（`v2.26.2`是附注标签，标签对象 `4a398a46`）」。实测相反：`f4e34106`是 tag对象，`4a398a46`才是 commit。
>
> **更正2**：地图写「定制端自 v2.26.1起改动515个路径」。515是**排除 `.scratch/`**后的数；含 `.scratch/`为 **1296**。

`main`与 `v2.26.2`的自然共同祖先是 `0b554e684483932d394e703208fe21648e7acd6f`（2026-04-20），远早于 v2.26.1，所以不能直接 `git merge`——那会把已吸收的 v2.26.1内容算成双方新增。

##二、构造方法：投影法（沿用上一轮）

```sh
repo=$(git rev-parse --show-toplevel)
trial=$(mktemp -d) && git clone --local --no-hardlinks -q "$repo" "$trial/repro" && cd "$trial/repro"
M=0969bbe39ae9e44006f6eda49e686527a5aa81c0
U=4a398a461488914be4322df19af1d489c8c40d9f
B=12e34e52bc0dde0bbdcc0f352c06ed6bee49f137

P=$(git commit-tree "$M^{tree}" -p "$B" -m "projection: main tree onto v2.26.1")
test "$(git merge-base --all "$P" "$U")" = "$B"
git checkout --detach "$P"
git merge --no-ff --no-commit "$U" #预期 exit1
```

实测：投影提交 `d3feb4dc49993ff599bd944b8903aa7a90a1b218`，其树与 `0969bbe39^{tree}` **完全相同**；与 `v2.26.2`的唯一合并基正是 `12e34e52`。投影点取 **v2.26.1的树**（不是 `74d69646a`的树），因为 `74d69646a`之后还有三个定制提交，只有以 v2.26.1为基线它们才会被当成「定制单边新增」而不进入三方比较。

**第一个问题的直接答案**：沿用投影法；第一父取**试算当时的 `main` HEAD**；投影基取 `v2.26.1`。`74d69646a`之后的三个提交（`fc84a672f`、`e5636bdcd`、`0969bbe39`）都在投影树里，与上游131路径有10/2/6个文件重叠，全部进入正常三方合并——没有被卷进比较。

##三、规模与冲突清单（26条，逐条归类）

|量 |值 |
| --- | --- |
| v2.26.1→v2.26.2 |65 commits，131路径，+4945/−16804 |
| v2.26.1→main |1296路径（排除 `.scratch/`为516） |
|双方都改 |81路径 |
| **文本冲突** | **26**（3删除/修改 +23内容） |
|双方改但自动合并 |55路径 |

| # |路径 |类型 |归类 |
| --- | --- | --- | --- |
|1–3 | `.github/workflows/{build-containers,build,codeql}.yml` |删除/修改 | **保持删除**（`git rm --cached` +删文件） |
|4 | `.gitignore` |内容 |机械：并集（保留定制 k8s忽略段 +上游注释改动） |
|5 | `apps/backend/src/api/routes/auth.controller.ts` |内容 |机械：两侧 import都保留（`ORG_INVITE_HEADER` + `TrackService`） |
|6 | `apps/backend/src/api/routes/media.controller.ts` |内容 | **业务**：定制 `azure/uploads*`路由 vs上游 `linkCreditsToMedia`收尾 →票07 |
|7 | `apps/backend/src/api/routes/no.auth.integrations.controller.ts` |内容 ×4 | **业务+安全**：定制 Connect Link状态机 vs上游多页批量/state绑定 →票02/03/05 |
|8 | `apps/backend/src/api/routes/posts.controller.ts` |内容 |机械：import并集（`SearchPostsDto` +定制 `BrowserScheduleCheck`） |
|9 | `apps/backend/src/services/auth/auth.service.ts` |内容 ×2 | **业务**：构造器注入 `SsoService` vs `TrackService`；`acceptInvite` vs `trackRegistration`+`addUserToOrg` →票06/11 |
|10 | `apps/backend/src/services/auth/permissions/permissions.service.ts` |内容 | **业务**：定制 `channelLimit()` vs上游 `channelsLeft()` →票05 |
|11 | `apps/frontend/src/components/auth/register.tsx` |内容 | **业务**：注册后跳转/归因 →票06 |
|12 | `apps/frontend/src/components/launches/continue.integration.tsx` |内容 ×3 | **业务**：定制两段式 UI vs上游多页 `pages`/`failed` →票05 |
|13 | `apps/frontend/src/components/launches/polonto.tsx` |内容 | **业务**：`upload()`封装 vs上游 `creditIds`表单 →票07 |
|14–15 | `apps/frontend/src/sentry.{edge,server}.config.ts` |内容 |机械：保留定制三参 `releaseVersion`，并入上游 `SENTRY_ENVIRONMENT` |
|16 | `…/chat/tools/generate.image.tool.ts` |内容 | **业务**：`storeMedia` vs `storage.uploadSimple`+`saveFile` →票07 |
|17 | `…/integrations/integration.service.ts` |内容 ×5 | **业务+安全**：Connect Link存储/取回、state、`saveProviderPage`注入 →票02/03/05 |
|18 | `…/media/media.service.ts` |内容 | **业务**：`storeMedia` vs `uploadSimple`+`saveFile`+`creditId` →票07 |
|19 | `…/notifications/notification.service.ts` |内容 | **业务**：定制 `queueDigest()`抽取 vs上游 `digestEmailWorkflowV2`（review ask邮件）→票10 |
|20 | `…/posts/posts.repository.ts` |内容 | **业务**：定制 `lockEditable`（浏览器发布行锁）vs上游 `searchPosts` →票08/09 |
|21 | `…/posts/posts.service.ts` |内容 ×2 | **业务**：定制 `updateMedia`签名 +浏览器发布 vs上游 `searchPosts` +排队帖改期重新武装 →票07/08/09 |
|22 | `…/track/track.service.ts` |内容 | **业务**：定制 Meta CAPI实现 vs上游 `PixelProviderManager`多平台 →票06 |
|23 | `react-shared-libraries/…/use.track.tsx` |内容 | **业务**：同一追踪票 →票06 |
|24–25 | `…/locales/{en,zh}/translation.json` |内容 |机械：**键集并集**。上游新增45键，定制新增171键，两侧互不重叠；并集后 JSON合法 |
|26 | `pnpm-lock.yaml` |内容 ×3 |机械：由合并后的 manifest重新生成 |

###26条之外：上游新增的 `.github/workflows/release-from-tag.yml` **会自动合入**

`4a398a46`新增该文件，定制端从未有该路径，所以 Git无冲突地把它带进来。试算树上它确实存在（`trial/ours`的 `.github/workflows/`只剩它一个）。要兑现「定制端主动删除 CI、不吸收 CI提交」，实施时必须显式 `git rm .github/workflows/release-from-tag.yml`。这一条不在地图的26条里，属于自动合并、却与 Out-of-scope冲突的路径。

##四、自动合并路径上的契约破坏（地图的「二次冲突」雾：已实测）

55个「双方都改、Git自动合并」的路径里，**6个文件产生8个 TypeScript错误**，全部是「文本能合、契约不能合」：

|文件 |行 |错误 |归属 |
| --- | --- | --- | --- |
| `apps/backend/src/api/routes/integrations.controller.ts` |64 | `saveProviderPages`不存在 |票05 |
| `apps/backend/src/api/routes/public.controller.ts` |183 | `TrackService.identify`不存在 |票06 |
|同上 |189 | `track()`期望5–8参，实收1参 |票06 |
| `apps/backend/src/api/routes/users.controller.ts` |393/399 |同上两项 |票06 |
| `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` |466 | `createConnectLink`期望2–3参，实收4 |票05 |
| `libraries/…/chat/tools/integration.connect.tool.ts` |79 |同上 |票05 |
| `libraries/…/services/stripe.service.ts` |1734 | `track({…})`实收1参 |票06 |

另有2处自动合并改变契约但不报错：

- `libraries/nestjs-libraries/src/database/prisma/schema.prisma` —0冲突标记，双方新增共存（见第六节）。
- `i18n.lock` —上游 +44行；与定制改动不重叠但语义需并集。仓库内**没有**生成脚本（全仓搜不到引用），属手工维护，实施时须按并集补写。

##五、依赖验收（已实测）

```sh
pnpm install --lockfile-only --ignore-scripts #从合并后的 manifest生成
pnpm install --frozen-lockfile --ignore-scripts
```

|检查 |结果 |
| --- | --- |
|从合并清单生成锁文件 | exit0，293 ms |
|生成确定性（连跑两次） | **文件逐字节相同** |
| `--frozen-lockfile`干净安装 | exit0（3616包，reused3193 / downloaded6） |
| `ws` |解析 **8.23.2**，满足 `^8.23.1`；三处 override全部改为 `^8.23.1` |
| Prisma CLI /引擎 |6.5.0；`libquery_engine-darwin-arm64` + `schema-engine`均在位；合并 schema `prisma generate` exit0 |
|定制硬依赖 | `@azure/storage-blob ^12.34.0`、`prisma6.5.0`（runtime）、`@temporalio/testing1.15.0`、`vitest4.1.12`、`@sentry/cli2.58.5`、`@types/jsdom20.0.1`全部保留 |
|工具链告警 | manifest要 Node `22.23.4`，本机 `22.22.3`（仅 WARN） |

##六、schema增量验收（已实测）

-模型数：v2.26.1 **91** →合并后 **97** =91 +定制的6个；上游 **不增不减**模型，也不增删 `@@index`。
-合并 schema的冲突标记数 =0；定制6模型（`BrowserPublishingMerchant`、`BrowserProfileBinding`、`BrowserPostOccurrence`、`BrowserPublicationDelivery`、`FirstPaymentConversion`、`AcceptedOrganizationInvite`）与定制列（`browserBindingId`、`credentialRevision`、`browserWorkflowId`、`browserDueAt`等）都在。
-从 `main`到合并树的 DDL（`prisma migrate diff --script`）**只有3条 ALTER TABLE，全部纯增量**：

```sql
ALTER TABLE "User" ADD COLUMN "reviewAskCount" INTEGER NOT NULL DEFAULT0,
 ADD COLUMN "reviewAskedAt" TIMESTAMP(3),
 ADD COLUMN "reviewBannerClosedAt" TIMESTAMP(3),
 ADD COLUMN "reviewClickedAt" TIMESTAMP(3),
 ADD COLUMN "reviewOptOutAt" TIMESTAMP(3);
ALTER TABLE "Credits" ADD COLUMN "mediaId" TEXT, ADD COLUMN "source" TEXT;
ALTER TABLE "Post" ADD COLUMN "publishedAt" TIMESTAMP(3);
```

-旧库同步后的核对方式：5个 `review*`中 `reviewAskCount`由默认值 `0`补齐，其余4列为 `NULL`；`Credits.mediaId/source`、`Post.publishedAt`对历史行全为 `NULL`。**无 NOT NULL无默认值的新列，无模型/索引增删冲突。**

##七、候选树两端审计（均匀取边的试算）

分别构造「26条全部取定制侧」= `trial/ours`（`ab033955`→`94af7a8e`）与「全部取上游侧」= `trial/theirs`。

|审计项 | ours | theirs |
| --- | --- | --- |
|相对 `main`的改动路径数 |104 |126 |
|相对 `v2.26.2`的改动路径数 |1293 |1271 |
|相对 `main`的改动中**不属于**上游增量的路径 | **0** | **0** |
|相对 `v2.26.2`的改动中**不属于**定制增量的路径 | **0** | **0** |
|上游单边路径相对 `v2.26.2`偏离 | **0** | **0** |
|定制单边路径相对 `main`偏离 | **0** | **0** |

两端审计与单边路径核对都干净——说明**构造与双亲关系正确**；但均匀取边不等于可交付。

###验收矩阵（同一台机器，同一 `node_modules`）

|检查 | `main@0969bbe39`基线 |全取定制 |全取上游 |
| --- | --- | --- | --- |
| typecheck:frontend | ✅ | ✅ | ❌3错 |
| typecheck:backend | ✅ | ❌ **8错** | ❌多错 |
| typecheck:orchestrator | ✅ | ❌2错 | ❌多错 |
| lint | ✅0 error | ✅0 error /703 warn | ✅0 error /707 warn |
| build（三应用 `pnpm -r … run build`） | ✅ exit0 | ❌ exit1：前端 ✅、**后端 `Found8 error(s)`** |未跑（typecheck已先失败） |
| `tests/meta-automation.test.ts` | ✅8 pass | ❌套件挂：`PublicController`新增 `UsersService`，测试模块没提供 | ❌同 |
| `tests/security-psa-v2261.test.ts` | ✅7 pass | ❌ **1 failed**（AE19ST信用额度竞争） | ❌ **4 failed** |
|全量 `pnpm test` |1137 pass /2套件挂（均因缺 `DATABASE_URL`，0失败用例） |1128 pass /1 failed +2套件挂 | — |

**结论**：两个方向都不能直接交付。全取上游会让上一批9项安全回归**退化4项**；全取定制会退化1项并留下8个类型错误。冲突票必须逐条裁决——这正是地图设定的路线。
