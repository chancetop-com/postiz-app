# 确定 Instagram Story 是否显示并发送 AI 标记

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex

## Question

旧草稿、公共 API 和排期记录使用 `is_ai_generated`，上游表单与 DTO 使用 `made_with_ai`。对于保存了 `is_ai_generated: true` 的普通帖子，两版都能向 Meta 发送同名参数，但上游从另一个设置字段读值。对 Story，main 隐藏控件、保留表单值且发布时不发送，官方版允许勾选并发送。

选择图片或视频 Story 时，编辑器是否显示「Made with AI」开关？用户勾选后，发布时是否传给 Meta？

核对 `git diff main v2.26.1` 下的 `instagram.dto.ts`、`instagram.collaborators.tsx` 和 `instagram.provider.ts`，对照[公开 API 测试](../../../tests/publish-options-public-api.test.ts)与[Story 和轮播用例](../../../tests/instagram-ai-disclosure.test.ts)。

## Answer

用户决定保留向 Meta 传参，并在 Story 上显示「Made with AI」开关。图片及视频 Story 在 Facebook Login 和 Instagram Login 两种渠道均适用。编辑器切换成 Story 后，开关可见、可操作。用户勾选时，发布器在创建对应 Story 容器时发送 `is_ai_generated=true`；未勾选时按既有发布约定省略该字段。

实施验收同时检查编辑器的开关状态以及发往 Meta 的实际请求。Meta 保存并展示标签的效果由[验证 Instagram 图片和视频 Story 发布后的 AI 标签](09-story-ai-publish-check.md)单独跟踪。升级前隐藏控件留下的旧值与输入别名由[确定历史排期和两个 Instagram AI 输入字段的兼容方式](10-instagram-ai-compatibility.md)承接。
