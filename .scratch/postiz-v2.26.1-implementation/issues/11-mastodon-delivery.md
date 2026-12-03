# 11: Mastodon 媒体回退与回复去重

**What to build:** 普通及自建 Mastodon 实例都能在支持的接口上传完整附件，同一次串帖回复遇到网络重试时沿用原提交标识。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [决定 Mastodon 拒绝媒体后何时再传一次](../../postiz-v2.26.1-wayfinder/issues/19-mastodon-media-fallback.md#answer) · [决定 Mastodon 上传成功却缺少媒体 ID 时能否继续发帖](../../postiz-v2.26.1-wayfinder/issues/20-mastodon-missing-media-id.md#answer) · [决定 Mastodon 回复提交重试时如何避免重复回复](../../postiz-v2.26.1-wayfinder/issues/21-mastodon-reply-retry.md#answer)

- [x] 从排期、旧发布入口和回复发送同一份媒体。v2 的 200、201、202 按受理处理，429 按既定节奏重试，其余 HTTP 状态重读同一文件再尝试 v1。对照两次的字节、文件名、替代文字和最终提示。
- [x] 对源读取失败、未收到 HTTP 响应、v1 最终失败分别核对结果。已保存媒体 ID 的历史任务只查询原 ID。
- [x] 任一附件缺少 ID 时停止整条主帖或回复，显示「Mastodon 未返回附件 ID，本条内容未发布」。在多附件仅缺一项的场景核对平台创建次数为零。
- [x] 让支持幂等键的受控实例先保存回复再返回失败。自动重试使用相同的非空键、上级回复及附件 ID，最终保存一条回复，附件仅上传一次。

## Answer

已完成 `mastodon.provider.ts` 与 `mastodon-custom` 的 Mastodon 媒体回退、缺少媒体 ID 报错及串帖回复幂等重试验证：

- **改动文件**：
  - `libraries/nestjs-libraries/src/integrations/social/mastodon.provider.ts`：缺少媒体 ID 时的 `BadBody` 错误消息更新为 `Mastodon 未返回附件 ID，本条内容未发布`。
  - `tests/mastodon-delivery.test.ts`：新增 54 条端到端回环 HTTPS 测试，覆盖 `mastodon` 与 `mastodon-custom` 的 `postPending`、`post`、`comment` 及 `checkPostStatus`（v2 200/201/202 受理、429 5s×3 重试、非 429 HTTP 状态重读源文件回退 v1 且字节/文件名/替代文字一致、v1 最终 422/401 分类、源读取/传输异常传播、历史媒体 ID 仅轮询、单/多附件缺 ID 中止且 0 次状态创建、串帖回复 500→200 重试复用相同非空 `Idempotency-Key`/`in_reply_to_id`/`media_ids[]` 且仅保存 1 条回复与 1 次上传）。
  - `tests/azure-channel-attachments.test.ts`：同步更新 Mastodon 缺媒体 ID 断言为 `Mastodon 未返回附件 ID，本条内容未发布`。
