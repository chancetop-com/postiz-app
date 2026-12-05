# 08: Azure 旧媒体、旁白成片与 MOV 导入

**What to build:** 商户仍能从媒体库和旧草稿使用原成片，并能在当前存储、转码配置下知道可以新导入或生成哪些素材。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [决定 Azure 商户升级后如何生成旁白幻灯片](../../postiz-v2.26.1-wayfinder/issues/11-azure-narrated-slides.md#answer) · [决定旧转码配置下编辑器如何接收 MOV 素材](../../postiz-v2.26.1-wayfinder/issues/17-editor-video-import.md#answer)

- [x] 在 Azure 配置读取原 Blob、已有旁白成片和草稿、排期引用，核对同一媒体记录及文件内容。盘点样本中升级前已受理的渲染任务并记录恢复结果。
- [x] Azure 的生成选项隐藏图片文字旁白幻灯片，直接请求该类型也不能启动渲染。保留官方 Cloudflare 与 RunPod 及其生成服务配置下的功能。
- [x] 在 Cloudflare 仅配旧 Transloadit 的实例，对同一 MOV 分别拖放、粘贴和选择，核对允许格式提示及媒体库未新增。MP4 可用，旧成品可从媒体库复用。启用 RunPod 后同一 MOV 可转码并作为附件。

## Answer

已完成 Ticket 08 的实现修复与隔离测试验证：

1. **动态视频生成可用性校验与 Azure 禁用**：
   - 将 `VideoParams.available`（`libraries/nestjs-libraries/src/videos/video.interface.ts`）扩展为 `boolean | (() => boolean)`，并在 `ImagesSlides`（`libraries/nestjs-libraries/src/videos/images-slides/images.slides.ts`）改为运行时求值 `UploadFactory.processorEnabled()`。
   - 更新 `VideoManager`（`libraries/nestjs-libraries/src/videos/video.manager.ts`）新增 `isAvailable()` 并修复 `getVideoByName()` 在未找到时返回 `undefined`；更新 `ValidIn`（`libraries/nestjs-libraries/src/dtos/videos/video.dto.ts`）及 `MediaService.generateVideoAllowed` / `validateVideoRequest`（`libraries/nestjs-libraries/src/database/prisma/media/media.service.ts`），确保 Azure 配置下 `GET /media/video-options` 隐藏 `image-text-slides`，且 `GET /media/generate-video/image-text-slides/allowed`、`POST /media/generate-video`、`MediaService.generateVideo` / `startGenerateVideo` 均直接拒绝而不扣减额度或启动工作流；Cloudflare + RunPod 配置下继续保留 `ImagesSlides` 渲染。
2. **Azure 旧媒体读取与升级前渲染任务盘点**：
   - 基于 Ticket 02 样本（`.scratch/postiz-v2.26.1-implementation/rehearsals/02/seed-old.sql` 与 `inflight-tasks.json`），验证 `cccccccc-0000-4000-8000-000000000002`（`narrated-slides.mp4`）的 Azure Blob 读取、草稿（`ffffffff-0000-4000-8000-000000000002`）与排期（`ffffffff-0000-4000-8000-000000000007`）引用保持同一媒体 ID 与 Blob URL。
   - 盘点 `inflight-tasks.json`：升级前已受理的 `generateVideoWorkflow` 渲染任务数为 `0`；补充验证若遗留 `image-text-slides` 任务在 Azure 升级后通过 `VideoActivity.generateVideo` 执行，将以 `Video type image-text-slides is not available` 干净失败且不扣减额度。
3. **Cloudflare + 旧 Transloadit / RunPod 下 MOV 与 MP4 导入**：
   - 通过 `tests/editor-mov-import.test.tsx` 验证 `useUppyUploader` 与 `MediaBox`：在 Cloudflare 无 RunPod（`mediaProcessing=false`）时，拖放、粘贴与文件选择 `video/quicktime` 均在上传前被拦截并提示 `File type "video/quicktime" is not allowed. Allowed types: image/*,video/mp4`，队列清空且无媒体库写入；`video/mp4` 可正常上传，已有 Transloadit MP4 成品可从媒体库直接复用。启用 RunPod（`mediaProcessing=true`）后，`video/quicktime` MOV 可上传并通过 `WaitForMediaProcessing` 轮询完成转码后作为附件返回。

**测试与类型检查：**
- `NOT_SECURED= pnpm exec vitest run tests/azure-narrated-slides.test.ts tests/editor-mov-import.test.tsx tests/media-editor.test.tsx tests/media-library.test.tsx tests/media-processing.test.ts`
- `pnpm typecheck`
