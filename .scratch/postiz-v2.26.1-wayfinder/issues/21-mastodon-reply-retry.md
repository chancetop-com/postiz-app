# 决定 Mastodon 回复提交重试时如何避免重复回复

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-mastodon-reply-retry)
Blocked by: 19

## Question

已排期的串帖回复带有一个 Azure 附件。模拟实例在第一次提交回复时已写入，随后返回 500，客户端重试同一请求时收到 200。实例按相同的 Idempotency-Key 去重。main 两次提交携带同一键，生成一条回复；官方回复两次都未带键，生成两条，调用方仍报告完成。普通与自建实例结果相同。对同一次发布内的 HTTP 重试，是否保留 main 的回复去重行为？本例的两次提交均指向同一条上级回复，附件只上传一次。

[固定版本的模拟请求记录](../assets/mastodon-media-fallback.csv)

## Answer

用户选择「保留 main」。普通 Mastodon 与自建实例发布同一条串帖回复时，首次 HTTP 提交与该次发布中的自动重试使用相同的 `Idempotency-Key`。这个决定也适用于升级前已排期、升级后才发布的回复。

候选提交待复验。分别在两种渠道上排期一条带 Azure 附件的串帖回复，让支持按键去重的模拟实例在保存回复后返回 HTTP 500，重试时返回 200。预期两次请求使用相同的非空键，指向同一条上级回复和同一附件 ID。附件仅上传一次，调用方报告完成，实例最终只保存一条回复。[两版模拟记录](../assets/mastodon-media-fallback.csv)
