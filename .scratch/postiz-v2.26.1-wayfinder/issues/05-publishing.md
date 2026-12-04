# 核对 Azure 媒体与在途发布从草稿到通知的行为

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Codex (wayfinder-publishing)

## Question

从已保存的 Azure 媒体、按渠道保存的设置和既有 Temporal 任务出发，分别追踪官方 API 渠道与 SAU 浏览器渠道。核对附件替换、排期到时读取、结果不确定时的状态、复核与重试、是否可能重复发帖以及最终通知；覆盖 Instagram 位置、TikTok Business 的草稿模式和组织对媒体的访问。列出需要适配的位置与可验证证据，明确每个已确认冲突影响哪个渠道或是哪种在途任务。

可从[媒体排期测试](../../../tests/browser-media-schedule.test.ts)、[浏览器发布通知](../../../tests/browser-notification-workflow.test.ts)、[在途任务](../../../tests/temporal-continuity.test.ts)和[Azure API 上传](../../../tests/azure-public-api-upload.test.ts)开始。

## Answer

已按三个固定修订追踪从上传、草稿和附件替换，到到期读取、平台回执、人工复核与通知的两条路径。普通 API 渠道休眠结束后读取帖子和媒体，SAU 在授权桌面开始上传的事务中重读，已预下载仍可更换附件。上游新增的公开 API 和 MCP 附件替换需要保留循环间隔、账号覆写和已有工作流，SAU 还要核实当前组织的媒体 ID 与上传锁。[逐阶段行为及适配点](../assets/publishing.md)

已证实两项需要单独决定的行为。对已发布帖再次排期，main 要求明确同意，上游接受显式 schedule；对 Mastodon 上传拒绝，上游在更多 HTTP 状态下会重新传送同一份素材。另两项既有问题分别覆盖 Instagram 旧 AI 字段及 Azure 旁白生成。本票记录旧轮播父容器的 `pendingData` 与已保存成片的验收边界。[再次排期](16-published-post-reschedule.md) · [Mastodon 回退](19-mastodon-media-fallback.md) · [Instagram AI 字段兼容](10-instagram-ai-compatibility.md) · [Azure 旁白幻灯片](11-azure-narrated-slides.md)

固定 main 本轮运行七组原有用例，142 通过、2 跳过。另用两端 Mastodon 发布器重跑相同的 422 响应，两个分支符合预期。旧故障演练曾观察到普通 API 渠道在丢失持久写回或首个心跳时重复发送；SAU 的“待复核”持锁，读取同次回执后才能登记结果。旧库、真实 Gateway 和候选 workflow 回放留到最终 SHA 验证。[运行记录和候选验收](../assets/publishing.md#证据与候选复验)
