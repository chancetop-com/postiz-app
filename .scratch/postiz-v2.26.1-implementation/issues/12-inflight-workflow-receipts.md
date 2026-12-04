# 12: 旧工作流恢复与渠道发布回执

**What to build:** 候选 worker 可以接手续跑升级前的发布，商户能从平台标识、日历状态和通知判断每次实际结果。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)、[02 留存升级前的旧库与在途任务样本](02-pre-upgrade-fixtures.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [ ] 用封存样本运行历史回放，再让隔离 worker 接续休眠、重复或延迟任务，以及已交接、等待平台或待复核的发生次。记录工作流类型、原 ID、活动消费及平台受理次数。
- [ ] 核对 TikTok Business 草稿的图片、视频和声明字段及收件箱回执。用原会话和视频 ID 恢复 YouTube 续传与封面处理。用有或无替代文字的历史状态恢复 Pinterest 发布。
- [ ] 对普通 API 的明确成功、失败、结果未知、平台已受理但写回失败等情形核对日历、组织通知和平台账目。记录实际重试或重复受理的情况。
- [ ] 在 SAU 已交接、已有回执和待复核样本上查原发生次。将桌面准备、上传和结果通知关联到同一笔记录，并记录恢复后是否出现额外发布。
