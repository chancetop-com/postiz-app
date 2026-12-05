# 12: 旧工作流恢复与渠道发布回执

**What to build:** 候选 worker 可以接手续跑升级前的发布，商户能从平台标识、日历状态和通知判断每次实际结果。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)、[02 留存升级前的旧库与在途任务样本](02-pre-upgrade-fixtures.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 用封存样本运行历史回放，再让隔离 worker 接续休眠、重复或延迟任务，以及已交接、等待平台或待复核的发生次。记录工作流类型、原 ID、活动消费及平台受理次数。
- [x] 核对 TikTok Business 草稿的图片、视频和声明字段及收件箱回执。用原会话和视频 ID 恢复 YouTube 续传与封面处理。用有或无替代文字的历史状态恢复 Pinterest 发布。
- [x] 对普通 API 的明确成功、失败、结果未知、平台已受理但写回失败等情形核对日历、组织通知和平台账目。记录实际重试或重复受理的情况。
- [x] 在 SAU 已交接、已有回执和待复核样本上查原发生次。将桌面准备、上传和结果通知关联到同一笔记录，并记录恢复后是否出现额外发布。

## Answer

已完成旧工作流回放、隔离 Temporal worker 续跑演练与渠道发布回执回归验证：

1. **历史回放与 Ticket 02 在途样本续跑**
   - `NOT_SECURED= pnpm test:replay`：16/16 升级前历史回放通过（含 `autoPostWorkflow`、`sendEmailWorkflow`、`missingPostWorkflow`、`refreshTokenWorkflow`、`streakWorkflow`、`postWorkflowV101`、`postWorkflowV102` 延迟评论与重复子工作流）。
   - 新增 [tests/inflight-workflow-receipts.test.ts](../../../tests/inflight-workflow-receipts.test.ts)，通过 `@temporalio/testing` (`TestWorkflowEnvironment.createLocal()`) 与真实 `apps/orchestrator/src/workflows/index.ts` bundle 演练 Ticket 02 `rehearsals/02/inflight-tasks.json` 的全部 5 个在途场景（`sleeping-delayed`、`awaiting-platform`、`sau-pre-downloaded`、`sau-handed-off`、`sau-needs-review`），均以原 `workflowId` 与对应工作流类型消费，平台受理次数为 1（恢复轮询阶段为 0 次额外提交）。
2. **渠道恢复与回执（TikTok Business / YouTube / Pinterest）**
   - 更新 [tests/azure-youtube-reddit-pinterest.test.ts](../../../tests/azure-youtube-reddit-pinterest.test.ts) 适配 v2.26.1 YouTube `processingDetails` 轮询阶段，并新增阻塞 `YoutubeProvider.post`、无 `processingSince` 旧 `pendingData` 恢复及 Pinterest 有/无 `alt_text`（500 字符截断与旧 `pendingData` 缺省兼容）测试（21/21 通过）。
   - 在 [tests/tiktok-azure-publish.test.ts](../../../tests/tiktok-azure-publish.test.ts) 新增 TikTok Business `SEND_TO_USER_INBOX`（`postId: 'missing'` + `#<share_id>` 收件箱链接）及后续 `FAILED` 无公开 ID 时 `resolveReleaseId` 返回 `undefined` 且不重复上传的验证（25/25 通过，结合 `tests/tiktok-ai-disclosure.test.ts` 22/22 覆盖图片/视频草稿声明字段）。
3. **普通 API 终态与写回失败**
   - 在 [tests/inflight-workflow-receipts.test.ts](../../../tests/inflight-workflow-receipts.test.ts) 验证 `postWorkflowV112` 的明确成功、明确失败（`bad_body`）、结果未知（`unconfirmed`）、以及平台已受理但 `updatePost` 写回失败（`markUnconfirmed` 写 `ERROR` + 失败通知，不重试 `postSocialPending`），4 种情形平台提交次数均为 1。
4. **SAU 发生次关联**
   - 验证 `BrowserPublishingService.prepare`、`handoff`（含丢失 ACK 重试查重）及 `checkPending`（`published` 回执与 `needs_review`）均关联同一 `workflowId` / `postId`，仅产生 1 次 `POST /internal/occurrences`，无额外发布。
