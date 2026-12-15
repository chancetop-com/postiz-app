# v2.26.4 试算完整合并盘点（票 01）

## 结论摘要

以内容基线 `B=v2.26.2@4a398a461488914be4322df19af1d489c8c40d9f`、双亲 `M=main@f937f05e784846a6dda8c9a5baded21742513adc` 与 `U=v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0` 试算结果：

| 类别 | 数量 | 口径 |
| --- | ---: | --- |
| 双方都改过的路径（B→M 与 B→U 交集） | 58 | 树条目（模式+对象 ID）比较，`--no-renames` |
| 内容冲突 | 32 | 真实合并 `UU`、索引三阶齐全（stage 1,2,3） |
| 修改/删除冲突 | 0 | 见下文核实说明 |
| distinct-types 冲突（逻辑路径 1，索引路径 2） | 1 | `CLAUDE.md` 符号链接 vs 普通文件 |
| 可自动合并但双方都改过（契约风险） | 25 | 合并结果全部与 M、U 两版均不相同（逐字三方合成） |
| 仅上游改动（U-only，直接采用上游） | 33 | 无争议面，清单见附件 |
| 仅定制改动（M-only） | 2212 | 定制侧存量（含 `.scratch` 1591、`tests` 226、`apps` 180、`libraries` 144 等） |

关键核实点：

- **无修改/删除冲突**：上游增量 91 个文件全部为修改（无新增、无删除，U 树与 B 树路径数同为 1099），故不可能产生上游删除侧；定制侧相对 B 的 18 个删除路径与上游改动集无交集；32 个内容冲突路径在索引中三阶齐全。
- **`schema.prisma` 无文本冲突**：双方改动可自动交织，合并结果 blob 与 M、U 均不同且同时含定制字段与上游两列，属「自动合并但契约须复核」类，归 [09 数据库升级与在途令牌](../issues/09-database-upgrade-and-tokens.md)（形态细节见下文专节）。
- **lockfile 与根清单上游零改动**：`pnpm-lock.yaml`、`pnpm-workspace.yaml`、根 `package.json` 在 B→U 增量中均未出现（B、U 三者 blob 相同），合并结果取定制侧版本，无冲突。与地图预期一致，核实属实。
- 三种试算方法（显式 `--merge-base=B` 的 merge-tree、投影提交的 merge-tree、投影检出上的真实 `ort` 合并）给出的冲突路径集合**逐项一致**（34 个索引路径）；两个 merge-tree 结果树的差异恰好是 32 个内容冲突文件（冲突标记中的父提交标签不同），非冲突路径结果完全相同。

## 固定输入

| 角色 | 提交 |
| --- | --- |
| 内容基线 B | `4a398a461488914be4322df19af1d489c8c40d9f`（`v2.26.2` 标签对象 → commit） |
| 第一父 M | `f937f05e784846a6dda8c9a5baded21742513adc` |
| 第二父 U | `2174aebd2a17663f7617c6e84d481e81a67130d0`（`v2.26.4` 标签对象 → commit；`v2.26.3@1a439bd27…` 已核实在其祖先链内） |
| 投影提交 S（本次运行生成） | `38339370029aedc560c96d0c0d75f38bf91b0521`，树 = M 的树、父 = B |
| 显式基线 merge-tree 结果树 | `e2996df709df9d2e1ac62740af318771040a5b2a` |
| 投影 merge-tree 结果树 | `2f8d246628d28c4cdb6ff28ead517d25ae888350` |

已核实：B 是 U 的祖先、不是 M 的祖先；M 与 U 自然共同祖先为 `0b554e684483932d394e703208fe21648e7acd6f`（压平合并所致，裸 merge 不可用）；`merge-base(S, U)` 唯一返回 B。B→U 共 56 个提交、91 个文件（+1738/−293，全部为修改）。B→M 共 2270 个路径（新增 1971、修改 280、删除 18、类型变更 1，即 `CLAUDE.md`）；B→M 无重命名记录（默认重命名检测为 0），故树条目分类与重命名感知分类在本轮一致。

## 复现命令（在一次性临时克隆中执行，本票已执行并删除克隆）

```sh
trial=/private/var/folders/d7/p7769qkx2cx77ybd79qhyxvc0000gn/T/opencode/postiz-v2264-trial-research01
repo=/Users/chancetio/Desktop/Web/postiz-app
mkdir -p "$trial/logs"
git clone --shared --no-checkout "$repo" "$trial/repro"
cd "$trial/repro" || exit 1

B=4a398a461488914be4322df19af1d489c8c40d9f
M=f937f05e784846a6dda8c9a5baded21742513adc
U=2174aebd2a17663f7617c6e84d481e81a67130d0
export GIT_AUTHOR_NAME='Wayfinder Trial' GIT_AUTHOR_EMAIL='trial@example.invalid'
export GIT_COMMITTER_NAME='Wayfinder Trial' GIT_COMMITTER_EMAIL='trial@example.invalid'

git merge-base "$M" "$U"   # 预期 0b554e684483932d394e703208fe21648e7acd6f（压平合并痕迹）
git merge-tree --write-tree --name-only --no-messages --merge-base="$B" "$M" "$U"
# 预期退出码 1；首行结果树，其后 34 个冲突路径

S=$(git commit-tree "$M^{tree}" -p "$B" -m 'Wayfinder temporary base projection')
test "$(git merge-base --all "$S" "$U")" = "$B"
git merge-tree --write-tree --name-only --no-messages "$S" "$U"
# 与上一行冲突路径逐项相同；结果树仅在冲突文件标记标签上不同

git -c core.hooksPath=/dev/null -c rerere.enabled=false checkout --detach "$S"
git -c core.hooksPath=/dev/null -c rerere.enabled=false reset --hard "$S"   # 克隆为 --no-checkout，须以此填充检出
git -c core.hooksPath=/dev/null -c rerere.enabled=false merge --no-commit --no-ff -s ort "$U"
# 预期退出码 1
git diff --name-only --diff-filter=U   # 34 个未合并路径
git ls-files -u                        # 逐路径索引阶数（分类依据）
git status --porcelain                 # 32 UU + 1 DU + 1 AU；其余 58 路径为已暂存干净合并
```

分类口径（脚本化复核）：对 B、M、U、合并结果树分别做 `git ls-tree -r -z`，以路径→（模式, 对象 ID）映射定义「改过」集合（缺失计为不同）；`both = changedM ∩ changedU`，`auto-both = both − 冲突逻辑路径`，每条 auto 路径再比较结果条目与 M、U 条目是否相等。交叉校验：真实合并打印的 `Auto-merging` 行共 57 条，恰为 both（58）减去 distinct-types 的 `CLAUDE.md`；已暂存的干净合并路径 58 条恰为 onlyU（33）+ auto-both（25）。

试算在 `/private/var/folders/…/T/opencode/postiz-v2264-trial-research01` 临时克隆内完成，盘点后整目录删除；主仓库未切换分支、未提交、未改产品代码（HEAD 仍为 `f937f05e7`、`main` 分支）。

## 内容冲突（32）

索引三阶齐全（stage 1=B、2=M、3=U），均为普通文本文件。下表「归属」为主归票，跨票的在备注标次归票；上游要点为 B→U 增量实测（hunk 落点/行数）。

### 身份与会话面 — [04 身份登录与会话](../issues/04-identity-and-session.md)

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/services/auth/auth.middleware.ts` | 3 处 hunk（+19/−2 级）：cookie 优先于 header、token 校验语义 |
| `apps/backend/src/services/auth/auth.service.ts` | 3 处 hunk（最大，54 行级），含 token 用途/签发语义；次归 [09](../issues/09-database-upgrade-and-tokens.md) |
| `apps/backend/src/services/auth/permissions/permissions.guard.ts` | 单 hunk：PoliciesGuard 对 `/auth/` 前缀判定收窄；次归 [05](../issues/05-oauth-org-permissions.md) |
| `apps/frontend/src/proxy.ts` | 单 hunk：`?loggedAuth=` 仅许移动端 `/provider/` 页；次归 [08](../issues/08-frontend-composer-calendar.md)（前端落点） |
| `libraries/helpers/src/utils/custom.fetch.func.ts` | 单 hunk（+5/−1）：前端仅在 `/provider/` 页携带 WebView token，与 proxy 同一修复的前端配对面 |

### OAuth 与组织权限面 — [05 OAuth 与组织权限门禁](../issues/05-oauth-org-permissions.md)

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/api/routes/users.controller.ts` | 3 处 hunk：`paymentId` 增加 `canSeeBilling`（管理员/超级管理员）门禁、`canSeeApiKey` 判定、`/user/switch` 改 cookie 优先（次归 04） |
| `libraries/nestjs-libraries/src/database/prisma/oauth/oauth.repository.ts` | 4 处 hunk（44 行级）：批准用户须为活跃成员、成员移除/重加吊销授权；次归 09 |
| `libraries/nestjs-libraries/src/database/prisma/organizations/organization.repository.ts` | 5 处 hunk（24 行级）：组织成员/权限查询收窄 |

### 发布与渠道面 — [06 发布与社交渠道](../issues/06-publishing-and-channels.md)

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/api/routes/no.auth.integrations.controller.ts` | 3 处 hunk：连接链接过期拒绝、`migrateIntegration` 包 try/catch 记录重连拒绝；次归 05 |
| `apps/frontend/src/components/new-launch/providers/facebook/facebook.provider.tsx` | 单 hunk（16 行级）：Facebook 发布设置面板（视频 AI 标签等）；次归 08 |
| `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` | 4 处单行级 hunk（11 行级）：帖子服务校验/状态；跨面风险见下文注 |
| `libraries/nestjs-libraries/src/dtos/posts/providers-settings/facebook.dto.ts` | 单行：AI 标签字段说明改「post or story」；定制侧字段面（披露/共同作者/地点）冲突主体在此文件 |
| `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts` | 6 处 hunk（138 行级，增量最大文件之一）：视频 AI 标签发送路径等；次归 08（编辑器呈现） |
| `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts` | 5 处 hunk（106 行级）：重试/publish probe、图片音频改动 |
| `libraries/nestjs-libraries/src/integrations/social/social.integrations.interface.ts` | 单行：`stripLinks?: () => boolean` 扩大为 `(settings?: any) => boolean`（接口契约） |

> 注（posts 契约）：地图 Notes 已定「posts 契约路径（repository/service）有改动，待试算与发布票确认」；本盘点确认 `posts.service.ts` 为内容冲突、`posts.repository.ts` 为自动合并（见下节），两者主归 06，并须在 [10 验收门票](../issues/10-acceptance-gates-and-handoff.md) 落 Temporal 历史回放回归。

### 媒体面 — [07 媒体存储与流](../issues/07-media-storage-stream.md)

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/api/routes/public.controller.ts` | 4 处 hunk：`/public/stream` 新增 `storage.isStoredUrl(url)` 守卫（非本机存储 URL 返回 400）、`accept-encoding: identity` 与 Content-Length 条件；与定制侧流式 headers/byte range 逻辑同区冲突 |

### 前端编辑器面 — [08 前端编辑器与日历](../issues/08-frontend-composer-calendar.md)

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/frontend/src/components/new-launch/store.ts` | 3 处 hunk（+11）：编辑器 store 状态/动作增量；次归 06 |
| `libraries/react-shared-libraries/src/translation/locales/{ar,bn,de,en,es,fr,he,it,ja,ko,pt,ru,tr,vi,zh}/translation.json`（15 个） | 国际化文案整包更新与定制译文同行冲突；按票面「15 个 locale 与 `i18n.lock` 整包采用的校验方式」处理，逐文件无单独裁决点 |

## distinct-types 冲突（1 个逻辑路径，2 个索引路径）

`CLAUDE.md`：B 为普通文件、U 修改普通文件（末尾 +2 行 GAdvisory 说明）、M 将其改为符号链接（120000，指向仅定制侧存在的 `AGENTS.md`；`AGENTS.md` 在 B、U 中均不存在）。真实 `ort` 合并保留 M 侧符号链接于原位，并将 U 版另存为 `CLAUDE.md~2174aebd…`，冲突呈现为 `DU`+`AU` 两条未合并记录，`git ls-files -u` 为 `CLAUDE.md` 仅 stage 2（符号链接）、影子路径 stage 1+3。

上游 2 行新内容（GAdvisory）归 [08](../issues/08-frontend-composer-calendar.md)「`CLAUDE.md` GAdvisory 说明是否原样采用（预期原样）」裁决；但符号链接去留（保留链接则 2 行须落入 `AGENTS.md`）无表面票明认，列为 fog 候选（见末节）。

## 修改/删除冲突（0）

核实依据：B→U 的 91 个路径全部为 `M`（修改），无 `A`/`D`；冲突清单中不存在任一侧条目缺失的路径（32 个内容冲突路径 B、M、U 三侧条目均在，索引三阶齐全）；M 侧相对 B 的 18 个删除路径与 U 改动集交集为空。故本类为空集，无需分票。

## 自动合并但双方都改过（25，契约风险）

25 条结果条目全部与 M、U 两版均不相同（真实逐字合成），是本轮最需要逐入口复核的集合（Git 干净 ≠ 契约干净）。按主归票分组：

### [04 身份登录与会话](../issues/04-identity-and-session.md)（3）

| 路径 | 上游增量要点 | 契约风险点 |
| --- | --- | --- |
| `apps/backend/src/services/auth/public.auth.middleware.ts` | 4 处 hunk：公开端点认证中间件语义 | 与定制公开路由/线程 id 的误伤面（04 票问题面） |
| `libraries/helpers/src/auth/auth.service.ts` | 2 处 hunk：前端侧 token 换发/校验 | 与定制 tab-scoped 会话、`sessionStorage.showorg`、代入会话的优先级叠加 |
| `apps/frontend/next.config.js` | 单 hunk（+27）：响应头配置（防框头） | 与定制嵌入式访问父应用场景；主归 04、次归 08（08 票已声明分工边界） |

### [05 OAuth 与组织权限门禁](../issues/05-oauth-org-permissions.md)（5）

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/api/routes/third-party.controller.ts` | +9：第三方端点入口校验；次归 07（第三方管理器存储 URL 校验面） |
| `apps/backend/src/services/auth/permissions/permissions.service.ts` | 3 处 hunk：权限判定服务；次归 04 |
| `libraries/nestjs-libraries/src/database/prisma/organizations/organization.service.ts` | +20 单 hunk：组织服务权限/成员语义 |
| `libraries/nestjs-libraries/src/database/prisma/users/users.repository.ts` | 6 处 hunk：用户仓储（含新列读写面）；次归 09 |

### [06 发布与社交渠道](../issues/06-publishing-and-channels.md)（7）

| 路径 | 上游增量要点 |
| --- | --- |
| `apps/backend/src/api/routes/integrations.controller.ts` | +5 单 hunk（556 行处）：渠道连接入口；初步归 06，票面复核时确认确切入口 |
| `apps/backend/src/api/routes/posts.controller.ts` | 9 行级：帖子控制器校验；跨面注同 posts 契约 |
| `libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts` | 3 处 hunk（21 行级）：帖子仓储查询/写入契约；跨面注同上，须回放回归 |
| `libraries/nestjs-libraries/src/integrations/social/gmb.provider.ts` | 3 处 hunk（+17）：GMB 定位/地点展示 |
| `libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts` | 4 行级单 hunk：LinkedIn 发布路径 |
| `libraries/nestjs-libraries/src/integrations/social/telegram.provider.ts` | 3 处 hunk（+32）：官方 bot 直连链接路径 |
| `libraries/nestjs-libraries/src/integrations/social/x.provider.ts` | 3 处 hunk（10 行级）：文章链接与内嵌图片、链接处理先后 |

### [07 媒体存储与流](../issues/07-media-storage-stream.md)（1）

| 路径 | 上游增量要点 | 契约风险点 |
| --- | --- | --- |
| `libraries/nestjs-libraries/src/upload/upload.interface.ts` | `IUploadProvider` 接口 +2 行（`isStoredUrl` 签名） | 定制 Azure 实现是否满足新签名、判定口径（07 票核心），接口合入不等于实现存在 |

### [08 前端编辑器与日历](../issues/08-frontend-composer-calendar.md)（8）

| 路径 | 上游增量要点 | 契约风险点 |
| --- | --- | --- |
| `apps/frontend/src/components/agents/agent.chat.tsx` | 7 行：用户输入先转义再加媒体标签的时序 | 定制 agent/媒体标签路径落点（08 票明列） |
| `apps/frontend/src/components/launches/calendar.context.tsx` | `Integrations` 接口 +1 字段 | `refreshNeeded` 类型与定制选择器隐藏判定的叠加 |
| `apps/frontend/src/components/new-launch/manage.modal.tsx` | 4 处 hunk | 渠道弹层与定制 Connect Link 逻辑同区 |
| `apps/frontend/src/components/new-launch/picks.socials.component.tsx` | 单行 | 渠道选择器呈现判定 |
| `apps/frontend/src/components/new-launch/providers/high.order.provider.tsx` | 5 处 hunk（21 行级） | provider 高阶组件与定制渠道呈现的叠加 |
| `i18n.lock` | 3 处 hunk（16 行级）：15 locale 校验和.lock 的对侧文件 | 须与 15 个 locale 冲突的裁决一致（预期整包采用后重新生成校验） |
| `libraries/helpers/src/utils/strip.html.validation.ts` | 2 处 hunk（35 行级）：`convertText` 保留标签/提及/链接字符再做粗/下划线映射 | 字符映射会把链接打碎的风险面；依赖上游新增 `strip.links.ts`（onlyU）配套 |
| `libraries/nestjs-libraries/src/database/prisma/notifications/notification.service.ts` | 18 行级：`info` 类通知新增 `sendInfoEmails` 过滤 | 与 09 的新列语义、08 的邮件开关默认一致性绑定复核 |

### [09 数据库升级与在途令牌](../issues/09-database-upgrade-and-tokens.md)（1，主归）

`libraries/nestjs-libraries/src/database/prisma/schema.prisma`，专节见下。

## lockfile 与清单状态

| 路径 | B | M | U | 结果 |
| --- | --- | --- | --- | --- |
| `pnpm-lock.yaml` | `9d878740…` | `18774a39…`（改） | `9d878740…`（=B） | 取 M，无冲突 |
| `pnpm-workspace.yaml` | `17b02b86…` | 同左 | 同左 | 三方相同，零变更 |
| 根 `package.json` | `1805115f…` | `c729d301…`（改） | `1805115f…`（=B） | 取 M，无冲突 |
| `apps/extension/package.json` | — | 未改 | 改 | onlyU 取 U（07 票扩展面裁决范围内的唯一清单文件） |
| `i18n.lock` | `f9ecf5c9…` | `1720e47a…`（改） | `08fac5c8…`（改） | 双方自动合并，结果与两版均不同（翻译校验锁，非 pnpm 锁，归 08） |

结论：上游两版增量未触任何根清单与 pnpm 锁文件，地图「预期无变更」核实属实；实施阶段无需因本增量重生成锁文件（但冻结基线之后的新定制提交不在本盘点内）。

## `schema.prisma` 冲突形态（无冲突，自动合并）

路径：`libraries/nestjs-libraries/src/database/prisma/schema.prisma`。结果 blob `ec00e3f3…`，与 B（`4ca6ff85…`）、M（`7c094f43…`）、U（`51af48dd…`）均不相同，且显式基线与投影两种试算结果一致。

- **上游侧（B→U，+3/−0，单 hunk）**：`model User` 内新增 `sendInfoEmails Boolean @default(true)`（置于 `sendStreakEmails` 之后）与注释行 + `sessionsValidAfter DateTime?`（置于 `reviewBannerClosedAt` 之后、`oauthAuthorizations` 之前）。
- **定制侧（B→M，+101/−3，10 处 hunk）**：`Organization` 增 `browserPublicationDeliveries`/`browserPublishing` 并重排对齐；新增模型 `BrowserPublishingMerchant`、`BrowserProfileBinding`、`AcceptedOrganizationInvite`、`FirstPaymentConversion`、`BrowserPublicationDelivery`、`BrowserPostOccurrence`；`User` 增 `acceptedInvites`；`Integration` 增 `browserBindingId`/`browserBinding`/`credentialRevision`；`Post` 增 `browser*` 系列字段；`AutomationRun` 增 `quotaReservedAt`/`dispatchingAction` 与索引。
- **为何无冲突**：定制侧在 `User` 内的最近改动（`acceptedInvites`，插入于 `organizations` 字段上方）与上游两处插入之间隔着多行未改上下文，三方合并可干净交织；实测合并结果同时含 `acceptedInvites`（合并后 142 行）、`sendInfoEmails`（147 行）、`sessionsValidAfter`（154 行）及全部定制新模型。
- **对 09 票的交接形态**：Git 层无待裁决的文本冲突，但语义层全量待裁决——存量行两列取值（`sendInfoEmails` 默认 true、`sessionsValidAfter` 初始 NULL）、定制各签发形态 token 与该列的比较语义、在途 token 兼容，均按 09 票问题面处理；合并原则可表述为「定制列全保留 + 上游两列增量叠加」，无同列覆盖冲突。

## 归属汇总（主归票计数，冲突 33 + 自动 25 = 58）

| 票 | 内容冲突 | 自动合并 | 合计 |
| --- | ---: | ---: | ---: |
| [04 身份登录与会话](../issues/04-identity-and-session.md) | 5 | 3 | 8 |
| [05 OAuth 与组织权限门禁](../issues/05-oauth-org-permissions.md) | 3 | 5 | 8 |
| [06 发布与社交渠道](../issues/06-publishing-and-channels.md) | 7 | 7 | 14 |
| [07 媒体存储与流](../issues/07-media-storage-stream.md) | 1 | 1 | 2 |
| [08 前端编辑器与日历](../issues/08-frontend-composer-calendar.md) | 17（含 CLAUDE.md 型冲突、15 locale） | 8 | 25 |
| [09 数据库升级与在途令牌](../issues/09-database-upgrade-and-tokens.md) | 0 | 1 | 1 |
| fog 候选（自动合并，无主归） | 0 | 1 | 1 |

## Fog 候选（无现有表面票可归）

1. **`CLAUDE.md` 符号链接的去留方式**（型冲突处置）：GAdvisory 两行内容归 08，但「`CLAUDE.md → AGENTS.md` 符号链接保留还是展开为真文件」是仓库文档形态决策，04–09 与 10 无票认领；若 08 票不扩范围，须新开单点子票（候选处理：保留链接并把 2 行落入 `AGENTS.md`）。
2. **`apps/frontend/src/components/ui/icons/index.tsx`**（自动合并，上游纯新增 `PlayIcon`/`StopIcon`，与定制图标同文件异区）：通用图标注册表不属任一表面票范围，风险为机械性取 union，列 fog 以便实施时顺带确认，无需单独裁决票。

其余路径均可归入 04–09（含次归标注）；`posts.service.ts`/`posts.repository.ts` 虽主归 06，但其 orchestrator 回放影响面按地图 Notes 须由试算后收尾票 [10](../issues/10-acceptance-gates-and-handoff.md) 确认，不另立 fog。

## 附件：仅上游改动路径（33，合并时直接取上游版）

`CCLA.md`、`ICLA.md`、`docker-compose.yaml`、`docker-compose.dev.yaml`、`apps/backend/src/api/routes/autopost.controller.ts`、`apps/backend/src/api/routes/billing.controller.ts`、`apps/backend/src/api/routes/oauth.controller.ts`、`apps/backend/src/services/auth/permissions/permission.exception.class.ts`、`apps/backend/src/services/auth/permissions/subscription.exception.ts`、`apps/extension/manifest.json`、`apps/extension/manifest.dev.json`、`apps/extension/package.json`、`apps/extension/src/background.ts`、`apps/frontend/src/components/autopost/autopost.tsx`、`apps/frontend/src/components/launches/information.component.tsx`、`apps/frontend/src/components/launches/web3/providers/telegram.provider.tsx`、`apps/frontend/src/components/new-launch/providers/instagram/instagram.audio.tsx`、`apps/frontend/src/components/new-launch/providers/tiktok/tiktok.music.tsx`、`apps/frontend/src/components/new-launch/providers/x/x.provider.tsx`、`apps/frontend/src/components/preview/comments.components.tsx`、`apps/frontend/src/components/settings/email-notifications.component.tsx`、`libraries/helpers/src/utils/strip.links.ts`、`libraries/nestjs-libraries/src/3rdparties/heygen/heygen.provider.ts`、`libraries/nestjs-libraries/src/3rdparties/reelfarm/reelfarm.provider.ts`、`libraries/nestjs-libraries/src/3rdparties/thirdparty.manager.ts`、`libraries/nestjs-libraries/src/database/prisma/oauth/oauth.service.ts`、`libraries/nestjs-libraries/src/dtos/auth/create.org.user.dto.ts`、`libraries/nestjs-libraries/src/dtos/users/email-notifications.dto.ts`、`libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider.ts`、`libraries/nestjs-libraries/src/openai/openai.service.ts`、`libraries/nestjs-libraries/src/short-linking/short.link.service.ts`、`libraries/nestjs-libraries/src/upload/cloudflare.storage.ts`、`libraries/nestjs-libraries/src/upload/local.storage.ts`

（含法律实体文档 CCLA/ICLA 与 CLAUDE GAdvisory 的确认面，已由地图交 08 票一并确认；扩展清单/背景脚本归 07 票扩展面。）

## 局限

- 本盘点只做试算与归属，不解冲突、不裁决行为；逐路径上游要点来自 B→U 的 diffstat 与 hunk 落点，个别自动合并文件（`integrations.controller.ts`、`posts.controller.ts` 等）的确切入口语义以表面票复核为准。
- 分类为树条目级（`--no-renames`）；真实合并使用 `ort` 默认重命名检测，但本轮 B→M、B→U 均无重命名记录，两种口径一致，路径集合另经真实合并的 `Auto-merging` 日志与暂存集交叉核对。
- 冻结基线 `f937f05e7` 之后的新定制提交不在本盘点内（地图已决）。
