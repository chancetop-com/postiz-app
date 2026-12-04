# 08: Azure 旧媒体、旁白成片与 MOV 导入

**What to build:** 商户仍能从媒体库和旧草稿使用原成片，并能在当前存储、转码配置下知道可以新导入或生成哪些素材。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [决定 Azure 商户升级后如何生成旁白幻灯片](../../postiz-v2.26.1-wayfinder/issues/11-azure-narrated-slides.md#answer) · [决定旧转码配置下编辑器如何接收 MOV 素材](../../postiz-v2.26.1-wayfinder/issues/17-editor-video-import.md#answer)

- [ ] 在 Azure 配置读取原 Blob、已有旁白成片和草稿、排期引用，核对同一媒体记录及文件内容。盘点样本中升级前已受理的渲染任务并记录恢复结果。
- [ ] Azure 的生成选项隐藏图片文字旁白幻灯片，直接请求该类型也不能启动渲染。保留官方 Cloudflare 与 RunPod 及其生成服务配置下的功能。
- [ ] 在 Cloudflare 仅配旧 Transloadit 的实例，对同一 MOV 分别拖放、粘贴和选择，核对允许格式提示及媒体库未新增。MP4 可用，旧成品可从媒体库复用。启用 RunPod 后同一 MOV 可转码并作为附件。
