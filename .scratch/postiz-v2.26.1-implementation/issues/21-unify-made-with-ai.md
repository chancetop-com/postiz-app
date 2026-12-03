# 21: 统一将原 is_ai_generated 设置字段迁移为上游 made_with_ai

**What to build:** Instagram（Facebook Login 与 Instagram Login）及 TikTok（普通与 Business）编辑器、DTO、持久化设置、公共 API、OpenAPI 和 MCP 统一使用上游字段名 `made_with_ai`，保留完整平台发送契约及对历史已保存 `is_ai_generated` 草稿、排期和在途轮播的兼容读取。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [确定历史排期和两个 Instagram AI 输入字段的兼容方式](../../postiz-v2.26.1-wayfinder/issues/10-instagram-ai-compatibility.md#answer)

- [x] Instagram（`instagram.collaborators.tsx`、`instagram.dto.ts`、`instagram.provider.ts`、`instagram.standalone.provider.ts`）在编辑器、DTO、OpenAPI 和 MCP 统一暴露并保存唯一字段 `made_with_ai`；普通帖及图片、视频 Story 勾选后仍向 Meta 发送 `is_ai_generated=true`，关闭或缺省省略。
- [x] TikTok（`tiktok.provider.tsx`、`tiktok.dto.ts`、`tiktok.provider.ts`、`tiktok.business.provider.ts`）统一暴露并保存唯一字段 `made_with_ai`（不再暴露 `is_ai_generated` 或 `video_made_with_ai`），保留视频与图片完整发送矩阵（旧 TikTok 发 `is_aigc`，TikTok Business 发 `is_ai_generated`）。
- [x] 历史已保存含 `is_ai_generated` 的草稿、排期、Story 及在途轮播中间状态 `pendingData.isAiGenerated` 在打开编辑、局部更新和到期发布时兼容读取（`made_with_ai` 优先，缺省回退 `is_ai_generated`）；重新保存后写入 `made_with_ai` 并移除旧键；公共 API / MCP 仅公开 `made_with_ai`。
- [x] 更新并全量通过 `tests/instagram-ai-disclosure.test.ts`、`tests/instagram-ai-settings.test.tsx`、`tests/tiktok-ai-disclosure.test.ts`、`tests/tiktok-ai-settings.test.tsx`、`tests/publish-options-public-api.test.ts` 及 `pnpm typecheck`。

## Answer

已完成将 Instagram（Facebook Login / Standalone）与 TikTok（Legacy / Business）的内部 AI 声明设置字段统一迁移为 `made_with_ai`：

- **DTO / OpenAPI / MCP**：`libraries/nestjs-libraries/src/dtos/posts/providers-settings/instagram.dto.ts` 与 `tiktok.dto.ts` 将 `is_ai_generated` 替换为 `made_with_ai`（不再公开 `is_ai_generated` 或 `video_made_with_ai`），并同步更新 `@JSONSchema` 与 `@Rules` 描述（含 Instagram Story 支持）。
- **编辑器 UI**：`apps/frontend/src/components/new-launch/providers/instagram/instagram.collaborators.tsx` 与 `apps/frontend/src/components/new-launch/providers/tiktok/tiktok.provider.tsx` 统一注册 `made_with_ai`；Instagram 在普通帖与图片/视频 Story 下均展示可操作的「Made with AI」开关；表单初始化时若 `made_with_ai` 缺省且存在历史 `is_ai_generated` 布尔值则自动回填（`made_with_ai` 优先）。
- **持久化与局部更新**：`libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` 在读取编辑（`getPostGroup`）、局部更新（`updateUnpublishedPost`）和保存（`createPost`）时对上述 4 个渠道统一将历史 `is_ai_generated` 迁移为 `made_with_ai`（`made_with_ai` 优先）并移除旧键 `is_ai_generated`。
- **平台发送边界**：
  - `instagram.provider.ts`（含 `instagram.standalone.provider.ts` 委托）读取 `made_with_ai ?? is_ai_generated`，在单图、单视频/Reel、图片/视频 Story 容器以及轮播父容器上发送 `is_ai_generated=true`；轮播恢复 `finalizePost` 兼容读取 `pendingData.madeWithAi ?? pendingData.isAiGenerated`。
  - `tiktok.provider.ts` 与 `tiktok.business.provider.ts` 读取 `made_with_ai ?? is_ai_generated`，分别按既有矩阵向旧 TikTok 发送 `is_aigc: true`、向 TikTok Business 发送 `is_ai_generated: true`。
- **验证**：
  - `NOT_SECURED= pnpm vitest run tests/instagram-ai-disclosure.test.ts tests/instagram-ai-settings.test.tsx tests/tiktok-ai-disclosure.test.ts tests/tiktok-ai-settings.test.tsx tests/publish-options-public-api.test.ts`：5 个测试文件全部通过（95 passed）。
  - `pnpm typecheck`：退出码 0（frontend / backend / orchestrator 全量通过）。
