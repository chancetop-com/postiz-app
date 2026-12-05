# 10: 已发布帖再次排期与 SAU 待复核处理

**What to build:** 商户能区分仅修改已发布记录与发起一次新发布，并能在 SAU 结果不确定时沿原任务核对回执。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [决定已发布帖子再次排期时是否需要显式确认](../../postiz-v2.26.1-wayfinder/issues/16-published-post-reschedule.md#answer)

- [x] 从日历、编辑器和日期接口对已发布帖更新详情或改日期，默认更新保留状态和原发布链接。显式重新排期或立即发布时复用原帖 ID 并按所选动作执行。
- [x] 在公开创建入口复用原 ID，验证 schedule、now、update 以及省略或传 false 的兼容字段 republish。记录已成功的发布请求再次提交可能触发的新发布。
- [x] 对普通渠道与已成功且已解锁的 SAU 旧帖验证重发。SAU 新发生次使用新工作流 ID，原回执仍可追溯。上传中或待复核时继续持锁，拒绝创建新任务。
- [x] 用迟到回执及人工复核对照原任务的最终状态、处理人和通知。普通 API 遇结果不确定时提示先核实平台，记录实际平台受理次数。

## Answer

已在 `libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts` 修复两处差距：
1. `PostsRepository.changeDate` 移除已发布 SAU 帖在 `action: 'schedule'` 时对 `republish` 的强制拒绝；默认 `action: 'update'` 保留 `PUBLISHED` 状态与 `releaseId`/`releaseURL`，显式 `action: 'schedule'` 清除原发布资料、重新入队并为 SAU 分配新的 `browserWorkflowId`（持锁或 `needs_review` 仍由 `lockEditable` 返回 409）。
2. `PostsRepository.saveChannelPosts` 移除已发布 SAU 帖在 `type: 'schedule' | 'now'` 时对 `republish` 的强制拒绝，并在复用原 ID 执行 `schedule` / `now` 时清除 `releaseId: null` 与 `releaseURL: null`（`type: 'update'` 保留原状态与发布链接，`republish` 省略或为 `false` 不改变结果；`PUT /public/v1/posts/:id/status` 保留既有 SAU 约束）。

验证用例与结果：
- `NOT_SECURED= pnpm vitest run tests/published-post-reschedule.test.ts`：2 passed（覆盖 `PUT /posts/:id/date`、`POST /public/v1/posts` 复用原 ID 及 `PUT /public/v1/posts/:id/status` 的普通渠道与 SAU 锁边界）。
- `NOT_SECURED= pnpm vitest run tests/sau-review-and-uncertain-outcome.test.ts`：3 passed（覆盖 SAU 迟到回执归并、人工复核与防覆盖、`postWorkflowV112` 普通 API 不确定结果提示与平台提交次数=1）。
- `pnpm typecheck`：frontend、backend、orchestrator 均通过（exit code 0）。
