# 决定旧转码配置下编辑器如何接收 MOV 素材

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-editor-video-import)
Blocked by: 06

## Question

使用 Cloudflare 存储的商户已经配置 Transloadit。在仅接受图片和 MP4 的编辑器中拖入一段 `video/quicktime` 的 MOV 时，定制版会让 Transloadit 转换，再把结果存入媒体库。官方 v2.26.1 删除了这条入口，编辑器会移除不符合格式的文件。

已有媒体可以继续引用。这次选择影响手上仍有 MOV 原素材、需要新增上传的商户。升级后应继续接受并转码这类素材、提供等价转换途径，还是要求先转换为 MP4 并在界面清楚说明？请在确定策略后记录支持的入口和格式、失败提示及原有媒体的验收条件。

## Answer

用户选择沿用官方 v2.26.1 的编辑器上传行为和格式提示。对使用 Cloudflare 存储、仅配置旧 Transloadit 的实例，商户在普通帖子编辑器拖入或粘贴文件、或从附件框新选文件时，图片和 MP4 按入口允许的类型上传。导入 `video/quicktime` 的 MOV 时，编辑器在上传前将其移出队列，提示该文件的类型及当前入口允许的类型。商户可先转成 MP4 再上传。已启用官方 RunPod 处理器的 Cloudflare 实例继续接受 MOV 转码。[两版编辑器的格式对照](../assets/upstream-surfaces.md)

候选版本待验。在仅有旧配置的实例，用同一段 MOV 检查编辑器拖放、粘贴和附件新选时的提示，并确认媒体库没有新增记录。将该文件转成 MP4 后，应能上传并附到帖子。另在已启用 RunPod 的 Cloudflare 实例验证同一 MOV 能转码并作为附件使用。

历史素材按已入库的成品验收。选一条升级前由 Transloadit 生成的 MP4，从媒体库重新选用，并打开已引用它的旧草稿，核对两处都能读取原媒体记录，无需重传或重新转码。
