# 07: Instagram 旧排期、Story 声明与轮播恢复

**What to build:** 商户在两种 Instagram 授权下都能编辑同一 AI 声明，已有草稿、旧 Story 与发布中的轮播按既存值继续发布。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [确定 Instagram Story 是否显示并发送 AI 标记](../../postiz-v2.26.1-wayfinder/issues/01-instagram-ai.md#answer) · [确定历史排期和两个 Instagram AI 输入字段的兼容方式](../../postiz-v2.26.1-wayfinder/issues/10-instagram-ai-compatibility.md#answer) · [验证 Instagram 图片和视频 Story 发布后的 AI 标签](../../postiz-v2.26.1-wayfinder/issues/09-story-ai-publish-check.md#answer)

- [ ] 从编辑器分别打开普通帖、图片 Story、视频 Story，仅显示一个可操作开关。对旧草稿和旧排期核对回显、原样到点发布及重存后发布。勾选发送 `is_ai_generated=true`，关闭或缺省时省略。
- [ ] 从公共 API、OpenAPI 与 MCP 检查只公开 `is_ai_generated`。仅提交 `made_with_ai` 按既有未知字段规则处理，两个值冲突时只按 main 字段。局部修改保留其他历史设置。
- [ ] 恢复旧轮播中间状态，复用既有子容器或父容器。AI 声明及适用的 Facebook 地点保留在父容器。单图、Reel、Story、轮播子项及独立授权遵守各自的地点约定。
- [ ] 以隔离平台捕获的实际请求验证两种授权及发布次数。真实媒体字段与观看者端观察由「真实父应用、Safari 与渠道取证」记录。
