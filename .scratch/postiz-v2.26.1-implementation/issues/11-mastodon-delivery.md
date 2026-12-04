# 11: Mastodon 媒体回退与回复去重

**What to build:** 普通及自建 Mastodon 实例都能在支持的接口上传完整附件，同一次串帖回复遇到网络重试时沿用原提交标识。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [决定 Mastodon 拒绝媒体后何时再传一次](../../postiz-v2.26.1-wayfinder/issues/19-mastodon-media-fallback.md#answer) · [决定 Mastodon 上传成功却缺少媒体 ID 时能否继续发帖](../../postiz-v2.26.1-wayfinder/issues/20-mastodon-missing-media-id.md#answer) · [决定 Mastodon 回复提交重试时如何避免重复回复](../../postiz-v2.26.1-wayfinder/issues/21-mastodon-reply-retry.md#answer)

- [ ] 从排期、旧发布入口和回复发送同一份媒体。v2 的 200、201、202 按受理处理，429 按既定节奏重试，其余 HTTP 状态重读同一文件再尝试 v1。对照两次的字节、文件名、替代文字和最终提示。
- [ ] 对源读取失败、未收到 HTTP 响应、v1 最终失败分别核对结果。已保存媒体 ID 的历史任务只查询原 ID。
- [ ] 任一附件缺少 ID 时停止整条主帖或回复，显示「Mastodon 未返回附件 ID，本条内容未发布」。在多附件仅缺一项的场景核对平台创建次数为零。
- [ ] 让支持幂等键的受控实例先保存回复再返回失败。自动重试使用相同的非空键、上级回复及附件 ID，最终保存一条回复，附件仅上传一次。
