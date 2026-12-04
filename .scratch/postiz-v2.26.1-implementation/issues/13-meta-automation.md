# 13: Meta 旧渠道权限与评论自动化

**What to build:** 组织成员从老渠道列表重连后能看到实际获准的动作，符合条件的评论才触发回复或私信，退订会持续生效。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [核对新增自动化、分析与可选服务的启用条件](../../postiz-v2.26.1-wayfinder/issues/06-upstream-surfaces.md#answer)

- [ ] 分别运行默认关闭、仅收 Webhook、完整启用。核对菜单、直达页面、编辑器、已签名回调与普通排期。仅接收模式处理 STOP 并记录退订，普通评论不执行动作。
- [ ] 从旧渠道权限为空的记录加载渠道列表，比较即时结果和后台完成后的再加载。完整启用时 Facebook Page 和经 Facebook 授权的 Instagram 仅探测符合条件的记录，同一渠道 24 小时至多尝试一次。
- [ ] 独立 Instagram 通过连接或重连保存可选私信权限。验证旧探测结果不会覆盖期间重连写回的权限。嵌入页从权限提示重连后回到原组织和渠道。
- [ ] 通过有效评论触发匹配的启用规则，按当前组织套餐、额度、权限和退订状态观察实际公开回复或私信。记录成员及管理员各自的计费反馈。
