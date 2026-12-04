# 16: 生成最终双亲合并提交与双向差异报告

**What to build:** 维护者取得包含已验证业务切片的最终本地合并提交，并能从升级前定制版和官方版两个方向逐项解释候选树。

**Blocked by:** [03 商户登录与失效标签页恢复](03-merchant-session-recovery.md)、[04 普通登录、组织邀请与旧改密链接](04-login-invite-reset.md)、[05 仪表盘绑定、重连与 YouTube 旧记录](05-dashboard-channel-reconnect.md)、[06 公开 Connect Link 跨组织绑定](06-public-connect-organization.md)、[07 Instagram 旧排期、Story 声明与轮播恢复](07-instagram-ai-and-carousel.md)、[08 Azure 旧媒体、旁白成片与 MOV 导入](08-azure-media-and-mov.md)、[09 从公共 API 和 MCP 替换排期附件](09-replace-scheduled-attachments.md)、[10 已发布帖再次排期与 SAU 待复核处理](10-republish-and-review.md)、[11 Mastodon 媒体回退与回复去重](11-mastodon-delivery.md)、[12 旧工作流恢复与渠道发布回执](12-inflight-workflow-receipts.md)、[13 Meta 旧渠道权限与评论自动化](13-meta-automation.md)、[14 组织分析与缺少可选服务时的排期](14-organization-analytics.md)、[15 LeadJourney 订阅首次实付归因](15-first-payment-attribution.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [验证能同时保留定制与官方版本历史的合并方法](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [ ] 把各业务票完成后的集成树写成最终合并提交。记录本地分支、树对象及完整 SHA，验证交付树与集成结果一致，第一父严格为 `8ee3daf4ae7fb671e371169478bb6ecde8410889`，第二父严格为 `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`，两端历史均可追溯。
- [ ] 相对定制 main 按商户流程列出实际变化、历史数据影响和验证证据。相对官方 v2.26.1 列完整差异路径、来源、保留理由和关联用例。
- [ ] 以 v2.26.0 为内容比较基准，复核上游增量 158 个提交、197 个路径，重点审阅 34 个冲突、57 个双方改动且自动合并的路径、锁文件与单边改动的去向。
- [ ] 向安全、镜像及外部取证票交接同一完整交付 SHA 和证据位置。后续修正若改变交付 SHA，重新核对父序、树及双向报告，并通知验收票按新 SHA 取证。
