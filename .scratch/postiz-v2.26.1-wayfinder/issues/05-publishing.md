# 核对 Azure 媒体与在途发布从草稿到通知的行为

Type: task
Labels: wayfinder:task
Status: open

## Question

从已保存的 Azure 媒体、按渠道保存的设置和既有 Temporal 任务出发，分别追踪官方 API 渠道与 SAU 浏览器渠道。核对附件替换、排期到时读取、结果不确定时的状态、复核与重试、是否可能重复发帖以及最终通知；覆盖 Instagram 位置、TikTok Business 的草稿模式和组织对媒体的访问。列出需要适配的位置与可验证证据，明确每个已确认冲突影响哪个渠道或是哪种在途任务。

可从[媒体排期测试](../../../tests/browser-media-schedule.test.ts)、[浏览器发布通知](../../../tests/browser-notification-workflow.test.ts)、[在途任务](../../../tests/temporal-continuity.test.ts)和[Azure API 上传](../../../tests/azure-public-api-upload.test.ts)开始。
