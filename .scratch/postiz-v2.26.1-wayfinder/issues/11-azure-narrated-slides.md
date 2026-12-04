# 决定 Azure 商户升级后如何生成旁白幻灯片

Type: grilling
Labels: wayfinder:grilling
Status: resolved

## Question

官方 v2.26.1 保留了「图片文字幻灯片」。上游维护者报告，自 2026-10-22 起，原认证密钥要求 SHA-256，而旧 SDK 使用 SHA-1，Transloadit 以 `INVALID_SIGNATURE` 拒绝渲染任务。上游将渲染迁至已有的 RunPod 媒体处理端点，并实测生成横屏和竖屏视频。端点需要支持 slideshow 任务的 postiz-uploader 0.4.0 或兼容版本。[上游变更原因与实测记录](https://github.com/gitroomhq/postiz-app/pull/2481)

定制 main 与官方 v2.26.0 声明了相同的 Transloadit SDK 依赖。已有 Azure 测试模拟了 `createAssembly`；它能验证文件写入及读取，不能证明旧 SDK 的真实签名仍被接受。若选择保留旧渲染路径，其验收需要验证真实签名与成片结果；若选择新版路径，需要补齐 Azure Blob 与 RunPod 的素材读写，现有官方启用条件仅接受 Cloudflare 存储。[Azure 生成测试](../../../tests/azure-generated-media.test.ts#L297) · [官方启用条件](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/upload/upload.factory.ts#L35-L42)

商户使用 Azure 存储，实例已配置 ElevenLabs、OpenAI、FAL 和 Transloadit，未配置 RunPod。升到 v2.26.1 后，是否继续为该商户提供「图片文字幻灯片」？可选做法包括继续使用原渲染器、为 Azure 适配新版渲染器并明确切换条件，或关闭该组合并约定怎样告知商户及处理在途任务。

实际入口是 `GET /media/video-options` 和 `POST /media/generate-video` 的 `image-text-slides` 类型。相同配置下，选定 main 的生成器可列出，使用 Transloadit 渲染；上游及三方自动合并后的可用条件均为假，新渲染器要求 Cloudflare 存储和 RunPod。三份启用条件已在隔离试算中求值；旧版模拟渲染用例覆盖了按组织写入和读取旁白 MP3、成片 MP4。请分别考虑升级前已生成的媒体、已提交但尚未执行渲染的任务和新请求。现网配置及在途任务数量待核实。见[按组织写入生成媒体的约定](../../azure-blob-storage/issues/10-import-generated-media.md#answer)和[旁白生成用例](../../../tests/azure-generated-media.test.ts)。

## Answer

Azure 继续作为商户的媒体存储。在使用 Azure 的实例上禁用 `image-text-slides` 生成。合并时保留官方 v2.26.1 的 RunPod 旁白幻灯片实现，沿用其对 Cloudflare 存储、RunPod 和生成服务的启用条件。旧 Transloadit 旁白渲染实现随升级移除。

候选版本须在 Azure 配置下验证两处入口：`GET /media/video-options` 隐藏「图片文字幻灯片」，直接向 `POST /media/generate-video` 提交该类型时也无法启动新的渲染。对升级前已生成的成片，使用既有媒体记录和原 Blob 地址核对读取，并验证已引用成片的草稿或排期仍能使用同一文件。

升级前盘点已受理、尚待渲染的历史任务，记录数量和状态，并在候选版本上验证这类任务跨升级的实际结果。目前没有现网数量或跨版本运行结果，本次决定没有授权取消或迁移这些任务。
