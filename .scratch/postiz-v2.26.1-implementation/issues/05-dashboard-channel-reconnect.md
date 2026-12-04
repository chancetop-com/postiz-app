# 05: 仪表盘绑定、重连与 YouTube 旧记录

**What to build:** 商户能从仪表盘正确绑定、重连六种渠道，并在升级后继续管理历史 YouTube 绑定和已有排期。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [决定新连 YouTube 时没有频道应保留什么](../../postiz-v2.26.1-wayfinder/issues/13-youtube-empty-account.md#answer) · [决定历史 YouTube 待选渠道怎样继续选择](../../postiz-v2.26.1-wayfinder/issues/14-youtube-pending-selection.md#answer)

- [ ] 在 iframe 弹窗与独立窗口验证 YouTube、LinkedIn、TikTok、Facebook Page 及两种 Instagram 授权。即使用户切换组织，回调仍归于发起组织，成功后原窗口可读到保存结果。
- [ ] 验证既有渠道重连保留原 ID 和排期关联。将旧刷新与新授权交错执行，核对组织、平台账户和最终凭证。使用受控平台与隔离记录。
- [ ] Google 返回零频道时提示先创建频道或换账号，渠道行数及套餐用量保持原值。准备好后从仪表盘重新授权，实际新增时才占名额。
- [ ] 以升级前中断选择的 YouTube 旧行核对原名称、头像与排期引用，日历没有「继续选择」，未禁用时可在发帖中选择，标为须重连时仍有重连入口。
