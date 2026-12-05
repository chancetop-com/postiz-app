# 确定历史排期和两个 Instagram AI 输入字段的兼容方式

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-ai-compat)
Blocked by: 01

## Question

当前 Postiz 的旧草稿、排期和公共 API 使用 `is_ai_generated`。上游表单、DTO 与工具使用 `made_with_ai`。如何在保留普通帖已有标记的同时，兼容两个名称？若同一请求带上两个值且相反，应该返回校验错误还是赋予其中一个明确优先级？

另一个实际输入是升级前已排期的 Story。旧编辑器允许普通帖先勾选 AI 再切成 Story，切换后仍保存勾选值，旧发布器会忽略它。需要和用户单独确定这批尚未发布的历史记录应怎样解释。[原有表单测试](../../../tests/instagram-ai-settings.test.tsx) · [原有发布用例](../../../tests/instagram-ai-disclosure.test.ts) · [公共 API 字段契约](../../../tests/publish-options-public-api.test.ts)

## Comments

- **为什么会出现两个名字**。main 和官方 v2.26.1 各有一个开关。以 v2.26.0 为基线，对这两个文件单独用 `git merge-file -p` 复核，两者均自动合并成功，普通帖 JSX 在合并后第 112 和 148 行注册两个名字，DTO 在第 108 和 131 行同时声明两者。它们来自两个分支对同一功能的独立实现。尚无生产数据表明已有客户在请求中同时提交两者。发往 Meta 的字段在两个版本都叫 `is_ai_generated`。[整树隔离试算](../assets/merge-basis.md#无文本冲突的契约变化)
- **历史 Story**。在 `main@8ee3daf4`，普通帖勾选后切到 Story，表单保留 `is_ai_generated: true`。排期的设置按 JSON 保存，发布时重新读取，旧发布器用 `!isStory` 抑制该标记。`v2.26.1@12e34e52` 只读 `made_with_ai`，同一条旧 Story 在官方版也省略标记。旧版本能够产生这种记录，生产库数量未知。[切换与回显用例](../../../tests/instagram-ai-settings.test.tsx#L95) · [旧发布用例](../../../tests/instagram-ai-disclosure.test.ts#L193) · [保存设置](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L1132) · [任务读取设置](../../../apps/orchestrator/src/activities/post.activity.ts#L459)
- **假设的普通单图请求**。以 `POST /public/v1/posts` 创建普通单图帖，同时提交 `is_ai_generated: true` 与 `made_with_ai: false`，main 发布时会向 Meta 发送 `is_ai_generated=true`，官方版会省略声明。两个值反过来，结果也反过来。`PUT /public/v1/posts/:id/settings` 与 MCP 共用局部更新逻辑，请求未涉及的既有设置在此次更新后继续保留。[创建与布尔值验证用例](../../../tests/publish-options-public-api.test.ts#L123) · [局部更新与原设置合并](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1390) · [官方版 Instagram DTO](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/dtos/posts/providers-settings/instagram.dto.ts#L76-L82) · [官方版发布参数](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts#L819-L874)
- **已进入发布流程的普通轮播**。main 的发布器创建子容器后把 `isAiGenerated` 交回 Temporal。父容器尚未创建时，恢复流程继续传递这份状态。官方版 `finalizePost` 只看 `madeWithAi`。升级验收须用旧 `isAiGenerated: true` 的中间状态恢复，确认声明出现在父容器，子容器不会收到它。[旧中间状态](../../../libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts#L907) · [工作流恢复](../../../apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts#L346) · [官方版轮播父容器](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts#L1084-L1085)

## Answer

用户决定「是，只保留当前 main 的字段」，并对历史 Story 决定「不做特意兼容」。Instagram 编辑器、持久化设置、公共 API、OpenAPI 和 MCP 工具统一使用 `is_ai_generated`。Facebook Login 和 Instagram Login 两种渠道各显示一个「Made with AI」开关，适用于普通帖和图片、视频 Story。`made_with_ai` 沿用 main 对未知设置的处理，不注册为第二个输入。请求即使同时携带两个名字，也只按 `is_ai_generated` 决定声明，不增加双字段冲突错误。

合并候选按以下场景验收。

1. **已有草稿和排期**。从日历打开已存 `is_ai_generated: true` 的普通帖和 Story，唯一开关回显勾选。原样到点发布或重新保存后发布，均在对应容器创建时发送 `is_ai_generated=true`。历史 Story 即使在旧编辑器里曾隐藏开关也按此处理。关闭、缺省时省略参数。无需数据迁移、创建时间分支或重新确认。[Story 产品决定](01-instagram-ai.md#answer)
2. **API 与工具**。普通帖和 Story 的创建、设置更新、工具提示与字段说明只公开 main 的字段。沿用 main 的布尔值校验和局部更新语义。只提交 `made_with_ai: true` 不能让一条原本没标记的帖子打标，局部更新中只传这个名字也不能覆盖已保存的 `is_ai_generated`。两个字段相反时，验收断言以 main 字段为准。[公共 API 用例](../../../tests/publish-options-public-api.test.ts#L123)
3. **发布中断后恢复**。以已创建子容器、尚未创建父容器的旧普通轮播恢复 Temporal 任务，沿用中间状态中的 `isAiGenerated`；如 Facebook Login 原有 `locationId`，在同一个父容器请求中同时保留 AI 声明和完整地点 ID。子容器不带这两项，Instagram Login 沿用仅支持 AI 声明的规则。有 `carouselId` 时继续轮询该容器，避免因升级重建或重复发布已发布的轮播。[旧发布器状态分支](../../../libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts#L948) · [轮播 AI 用例](../../../tests/instagram-ai-disclosure.test.ts#L124) · [轮播地点用例](../../../tests/instagram-location.test.ts#L321)

### 2026-12-04 补充决定：统一迁移为上游 `made_with_ai`

实施阶段用户补充决定：不再保留 `is_ai_generated` 作为产品对外与持久化主字段，将此前使用 `is_ai_generated` 的渠道（Instagram Facebook Login、Instagram Standalone、TikTok 普通与 TikTok Business）统一迁移为上游 `made_with_ai`，覆盖编辑器、DTO、持久化设置、公共 API、OpenAPI 和 MCP（由实现工单 `21-unify-made-with-ai.md` 落地）。平台侧实际发出的协议字段保持不变（Meta 仍发 `is_ai_generated=true`，旧 TikTok 仍发 `is_aigc`，TikTok Business 仍发 `is_ai_generated`）；历史已保存的 `is_ai_generated` 草稿、排期及在途轮播 `pendingData.isAiGenerated` 在未设置 `made_with_ai` 时仍兼容读取与发布，重新保存时迁移写入 `made_with_ai` 并清理旧键。
