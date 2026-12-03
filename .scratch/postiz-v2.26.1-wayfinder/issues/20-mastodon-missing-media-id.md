# 决定 Mastodon 上传成功却缺少媒体 ID 时能否继续发帖

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-mastodon-missing-media-id)
Blocked by: 19

## Question

已排期的主帖有正文和一个 Azure 视频，实例接收上传并返回 202，响应体缺少附件 ID。模拟中 main 在创建帖子前报告缺少媒体 ID，官方主帖过滤空 ID，实例接受后只发布正文。回复走另一条路径，官方会查询并尝试提交字符串 `undefined`。合并后，普通实例与自建实例的主帖和回复应如何处理这种响应，商户应看到什么？

[固定版本的模拟请求记录](../assets/mastodon-media-fallback.csv)

## Answer

用户选择保留 main 的处理。普通 Mastodon 与自建实例均要求商户选中的每个附件取得媒体 ID。只要一个附件缺少 ID，就停止发送当前主帖或回复，向商户提示「Mastodon 未返回附件 ID，本条内容未发布」。升级前已排期、到期才从 Azure 读取视频的内容同样适用。

候选提交验收时，在两种实例的排期主帖、旧版主帖入口和回复各模拟一次上传返回 HTTP 202、响应体为 `{}`。逐项核对缺少 ID 的提示、查询 `undefined` 的请求数为零、创建主帖或回复的请求数为零。另用两个附件且仅一个取得 ID 的用例核对整条内容停止发送。

两个固定版本已有 12 组单附件离线记录。main 的六组均在上传后报告缺少 ID；官方的四组主帖以空附件列表提交并被模拟实例接受，两组回复查询并提交了 `undefined`，被模拟实例拒绝。候选提交的复验留到实施阶段。[模拟请求记录](../assets/mastodon-media-fallback.csv)
