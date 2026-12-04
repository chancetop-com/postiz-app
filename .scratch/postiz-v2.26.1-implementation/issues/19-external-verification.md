# 19: 真实父应用、Safari 与渠道取证

**What to build:** 交付负责人可逐项看清最终候选在真实平台上的表现，以及哪些结果仍需账号、设备或发布授权才能确认。

**Blocked by:** [16 生成最终双亲合并提交与双向差异报告](16-final-merge-and-diffs.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [验证 Instagram 图片和视频 Story 发布后的 AI 标签](../../postiz-v2.26.1-wayfinder/issues/09-story-ai-publish-check.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [ ] 按交付 SHA 分列真实父应用 SSO、Safari 跨站会话与弹窗，以及 YouTube、LinkedIn、TikTok、Facebook Page、两种 Instagram 渠道的真实授权和重连。对使用真实 Azure、SAU Gateway／桌面的场景分别记录状态及证据。
- [ ] 在获准的测试账号与素材范围内，两种 Instagram 授权分别核对图片、视频 Story，每组以同类素材省略声明作对照。用已发布媒体 ID 将创建结果、字段读回和观看者页面或菜单的观察关联起来，逐组记录。
- [ ] 有可复核的现成结果则注明修订和适用范围。缺账号、设备、授权或环境时可用逐项待验记录完成本票，明确缺失条件、本地已覆盖部分和剩余影响。已观察到的失败如实记录并通知交付负责人。
- [ ] 把四组 Story 的实际完成数和外部清单交给交付票。仅缺外部条件时可继续候选交付判定。
