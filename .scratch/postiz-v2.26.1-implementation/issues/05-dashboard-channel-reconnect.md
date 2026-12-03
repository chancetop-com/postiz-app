# 05: 仪表盘绑定、重连与 YouTube 旧记录

**What to build:** 商户能从仪表盘正确绑定、重连六种渠道，并在升级后继续管理历史 YouTube 绑定和已有排期。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [决定新连 YouTube 时没有频道应保留什么](../../postiz-v2.26.1-wayfinder/issues/13-youtube-empty-account.md#answer) · [决定历史 YouTube 待选渠道怎样继续选择](../../postiz-v2.26.1-wayfinder/issues/14-youtube-pending-selection.md#answer)

- [x] 在 iframe 弹窗与独立窗口验证 YouTube、LinkedIn、TikTok、Facebook Page 及两种 Instagram 授权。即使用户切换组织，回调仍归于发起组织，成功后原窗口可读到保存结果。
- [x] 验证既有渠道重连保留原 ID 和排期关联。将旧刷新与新授权交错执行，核对组织、平台账户和最终凭证。使用受控平台与隔离记录。
- [x] Google 返回零频道时提示先创建频道或换账号，渠道行数及套餐用量保持原值。准备好后从仪表盘重新授权，实际新增时才占名额。
- [x] 以升级前中断选择的 YouTube 旧行核对原名称、头像与排期引用，日历没有「继续选择」，未禁用时可在发帖中选择，标为须重连时仍有重连入口。

## Answer

### 修复与验证
1. **YouTube 零频道 OAuth（`apps/backend/src/api/routes/no.auth.integrations.controller.ts`）**
   - 原合并树将 `createOrUpdateIntegration` 放在 `listConnectPages` 之前，且吞掉了 `listConnectPages` 抛出的 `NotEnoughScopes`，导致 Google 返回零频道时仍写入待选渠道行并占用名额。
   - 调整为在 `migrateIntegration`、`getIntegrationByInternalId`、`createOrUpdateIntegration` 之前执行 `listConnectPages`，并在失败时重新抛出 `NotEnoughScopes`（对应 HTTP 409 提示创建频道或换号），零频道时不写库、不消耗名额；渠道就绪后从仪表盘重试方写入并占名额。`rememberDashboardSelection` 保留在 `createOrUpdateIntegration` 之后。
2. **既有重连单测夹具同步（`tests/channel-credentials.test.ts`）**
   - `reconnect persistence` 夹具补齐 `getIntegrationByInternalId` 与 `_permissionsService` 桩，修复因 v2.26.1 控制器新增权限复核参数导致的 `TypeError`。
3. **新增端到端契约回归（`tests/dashboard-channel-reconnect.test.ts`、`tests/dashboard-channel-ui.test.tsx`）**
   - 覆盖 6 种渠道（`youtube`、`linkedin`、`tiktok`、`facebook`、`instagram`、`instagram-standalone`）在 iframe `/channel-relay` 弹窗与独立窗口的授权、切组织后回调归属发起组织 `org-a`、原窗口列表读取。
   - 覆盖重连保留原 `id` 与排期关联，以及旧 `RefreshIntegrationService.refresh` 与新重连交错时 `expectedRootInternalId` 保护新凭证不被旧刷新覆盖、另组织同账号不受影响。
   - 覆盖历史 YouTube `inBetweenSteps=true` 旧行：`GET /integrations/list` 返回 `inBetweenSteps: false` 并保留原名称、头像、`id` 与 `refreshNeeded`；日历无「继续选择」入口，非禁用旧行可在发帖选择器中选中，标为 `refreshNeeded` 时保留重连入口。
