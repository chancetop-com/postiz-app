# 07: Instagram 旧排期、Story 声明与轮播恢复

**What to build:** 商户在两种 Instagram 授权下都能编辑同一 AI 声明，已有草稿、旧 Story 与发布中的轮播按既存值继续发布。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)、[21 统一将原 is_ai_generated 设置字段迁移为上游 made_with_ai](21-unify-made-with-ai.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [确定 Instagram Story 是否显示并发送 AI 标记](../../postiz-v2.26.1-wayfinder/issues/01-instagram-ai.md#answer) · [确定历史排期和两个 Instagram AI 输入字段的兼容方式](../../postiz-v2.26.1-wayfinder/issues/10-instagram-ai-compatibility.md#answer) · [验证 Instagram 图片和视频 Story 发布后的 AI 标签](../../postiz-v2.26.1-wayfinder/issues/09-story-ai-publish-check.md#answer)

- [x] 从编辑器分别打开普通帖、图片 Story、视频 Story，仅显示一个可操作开关。对旧草稿和旧排期核对回显、原样到点发布及重存后发布。勾选发送 `is_ai_generated=true`，关闭或缺省时省略。
- [x] 从公共 API、OpenAPI 与 MCP 检查只公开 `made_with_ai`。历史已保存含 `is_ai_generated` 的草稿、排期和 Story 兼容回显与发布；两个值同时存在时以 `made_with_ai` 为准，重新保存迁移为 `made_with_ai`。局部修改保留其他历史设置。
- [x] 恢复旧轮播中间状态，复用既有子容器或父容器。AI 声明及适用的 Facebook 地点保留在父容器。单图、Reel、Story、轮播子项及独立授权遵守各自的地点约定。
- [x] 以隔离平台捕获的实际请求验证两种授权及发布次数。真实媒体字段与观看者端观察由「真实父应用、Safari 与渠道取证」记录。

## Answer

基于 `2.26.1`（`8c4d8ec42b9a0e9f0ad9daea318ef608a2e76e09`）完成核验与补强：

1. **Standalone 轮播父容器地点防护**：在 `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts` 的 `finalizePost` 中增加 `pendingData.type === 'graph.facebook.com' && pendingData.locationId` 守卫，确保即使历史或异常 `pendingData` 携带 `locationId`，`instagram-standalone`（`graph.instagram.com`）父容器也绝不发送 `location_id`。
2. **补齐隔离回归测试**：
   - `tests/instagram-location.test.ts`：新增 Standalone `pendingData` 含 `locationId` 时父容器仍省略 `location_id` 的测试（先红后绿）。
   - `tests/instagram-ai-disclosure.test.ts`：新增在途轮播以历史 `isAiGenerated: true` + `locationId` 恢复 `checkPostStatus` -> `finalizePost`（创建带 `is_ai_generated=true` 与 `location_id` 的父容器并返回 `carouselId`）-> 轮询 `carouselId` -> `media_publish` 单次发布且不重建容器的完整验证。
   - `tests/publish-options-public-api.test.ts`：新增 `PUT /public/v1/posts/:id/settings` 局部更新保留 `post_type` / `collaborators` 等历史设置并迁移 `is_ai_generated` -> `made_with_ai` 的断言，以及 MCP `IntegrationValidationTool`（仅暴露 `made_with_ai`）与 `PostSettingsTool`（局部更新迁移与历史设置保留）的测试。
3. **验证命令与结果**：
   - `NOT_SECURED= pnpm exec vitest run tests/instagram-ai-disclosure.test.ts tests/instagram-ai-settings.test.tsx tests/instagram-location.test.ts tests/publish-options-public-api.test.ts`：exit code 0，4 个测试文件共 96 个用例全部通过（16 + 3 + 28 + 49）。
   - `pnpm typecheck`：exit code 0（frontend、backend、orchestrator 均通过）。
   - 真实 Instagram Story 媒体字段读回与观看者端观察仍按范围留待 Ticket 19（真实父应用、Safari 与渠道取证）记录。
