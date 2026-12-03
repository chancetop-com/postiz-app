# 09: 从公共 API 和 MCP 替换排期附件

**What to build:** 商户可替换选定未发布主帖的附件，普通渠道到期时和 SAU 桌面开传时都使用最后确认的素材。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer)

- [x] 分别从公共 API、MCP 对同组织的未发布主帖替换整组附件，覆盖清空时的渠道校验。核对其他组织、评论、已完成帖及不允许修改的排期状态的拒绝结果。
- [x] 核对原帖 ID、精确发布时间、循环周期与下一次执行、批次、评论、自动化和账号覆写。勾选渠道的保存、排期和删除只作用于本次选定对象。
- [x] 普通渠道到期后重读新附件。SAU 将可核实的媒体解析为当前组织有效记录。从已预下载状态换图，桌面在开传前重新核对顺序、封面和媒体摘要，上传锁定后拒绝修改。
- [x] 从页面重开及平台替身或桌面交接两端核对结果，记录工作流身份、发出的附件和提交次数。

## Answer

已完成公共 API (`PUT /public/v1/posts/:id/attachments`)、MCP (`postAttachmentsTool`) 与 SAU 浏览器渠道附件替换的适配与回归验证：

1. **保留循环周期与毫秒级排期 (`PostsService.updateUnpublishedPost`)**：调用 `createPost` (`type: 'update'`) 时传入 `inter: String(root.intervalInDays)` 与 `root.publishDate.toISOString()`，避免 `PostsRepository.saveChannelPosts` 清空 `intervalInDays` 或截断毫秒精度；保留原帖 ID、批次 (`batchId`)、评论、自动化 (`automationId`)、已有工作流及同批其他渠道覆写。
2. **组织作用域媒体补全 (`PostsService.updateMedia` / `MediaService.getMediaById` / `MediaRepository.getMediaById`)**：`getMediaById(id, orgId)` 在提供 `orgId` 时按 `organizationId` 与 `deletedAt: null` 过滤，`updateMedia` 传入 `merchantId` 并过滤无有效 `path` 的记录，同时保留允许的外部 URL 处理。
3. **SAU 事务锁、媒体解析与开传前重核 (`PostsService.resolveBrowserAttachments` / `PostsRepository.updateBrowserSettings`)**：
   - 新增 `MediaRepository.findOrgMediaByIdsOrPaths` / `MediaService.findOrgMediaByIdsOrPaths`，将 SAU 传入的可核实媒体（含 MCP 临时生成的 `id`）解析为当前组织未删除的 `Media` 记录并保留顺序与封面，拒绝不可解析或跨组织媒体。
   - `PostsRepository.updateBrowserSettings` 在 `lockEditable` 事务锁与并发校验边界内同时写入 `image` 与 `settings`。
   - 已预下载的 SAU 任务换图后保留原 `browserWorkflowId`，桌面开传时 `BrowserOccurrenceRepository.task` 检测到顺序/封面/摘要变更并返回 `412`（携带新清单），重新准备后加锁 (`browserLocked: true`) 并以同一工作流身份发出新附件（提交 1 次）；加锁后任何附件修改均被 `409 Conflict` 拒绝。

### 验证证据
- 新增测试文件：`tests/replace-scheduled-attachments.test.ts`（6 个用例全通过，覆盖 Public API、MCP、清空校验、跨组织/评论/已完成/过期排期拒绝、`updateMedia` 组织隔离、SAU 预下载换图 -> UI 重开 -> 412 重核 -> 上传加锁及锁后拒绝）。
- 回归命令：`NOT_SECURED= pnpm exec vitest run tests/replace-scheduled-attachments.test.ts tests/browser-media-schedule.test.ts tests/publish-options-public-api.test.ts tests/azure-public-api-upload.test.ts`（4 个文件 66 通过、1 跳过，exit code 0）。
- 类型检查：`pnpm typecheck`（frontend / backend / orchestrator 全通过，exit code 0）。
- 说明：真实 PostgreSQL / Temporal worker 联调测试（如 `tests/browser-publishing-http.test.ts`）因当前环境未提供 `BROWSER_CHANNEL_TEST_DATABASE_URL` 而未在此工作树运行，本次在内存 Prisma 测试替身下验证了真实控制器、服务、仓储与 `BrowserOccurrenceRepository` 逻辑。
