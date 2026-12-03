# 保留 main 定制的 Postiz v2.26.1 合并决策图

Labels: wayfinder:map
Status: resolved

## Destination

为下次实际合并确定三件事：怎样将官方 v2.26.1 合入当前 main，哪些对商户可见的行为必须保留，以及在候选提交上用什么证据验收。本轮交付决策地图。

## Notes

- 用户要求在最终合并提交上逐项确认官方公告列出的九个漏洞修复有效。以[安全验收清单](issues/07-security-fixes.md#最终合并提交的安全验收)记录实际运行结果，九项全部通过作为交付条件。
- 用户选定定制基线 `main@8ee3daf4ae7fb671e371169478bb6ecde8410889`。以上一官方版 `v2.26.0@132859f32d854830ce44b509da87409c3ec10a77` 识别增量，目标为 `v2.26.1@12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`。[官方发布说明](https://github.com/gitroomhq/postiz-app/releases/tag/v2.26.1)
- 上一次升级在当前 main 的历史上是单父提交 `609bf6b8`。当前 main 与新标签的 Git 共同祖先为 `0b554e68`。直接基于这个祖先做差异分析会把已吸收的代码也算进来。
- 两个官方标签之间共有 158 个提交。按 `git diff --no-renames --name-only` 统计，上游改动 197 个路径，其中 91 个相对上一标签在定制端也发生了变化。指定 v2.26.0 为基线的三方试算报告 34 个冲突路径。路径相交和文本冲突都不能单独证明业务行为冲突。
- 用户要求每次拿一个经证实的行为差异单独决定。提交给用户的问题须写出实际入口、同一份输入在两版的结果、受影响的历史数据及可选处理方式。历史上已废弃的字段以 main 的现状为准。
- 既有验收从[商户与登录术语](../../CONTEXT.md)、[上次逐流程验收](../postiz-v2.26.0-implementation/issues/14-verify-and-report.md)、[渠道发布选项约定](../publish-options-ig-tiktok/release-note.md)、[Azure 媒体约定](../azure-blob-storage/spec.md)和[浏览器发布约定](../../docs/browser-publishing.md)续接。后续会话按[本地工单约定](../../docs/agents/issue-tracker.md)取首张可认领票，外部事实用 research，产品取舍用 grilling 和 domain-modeling。

## Decisions so far

- [确定 Instagram Story 是否显示并发送 AI 标记](issues/01-instagram-ai.md#answer) — 图片和视频 Story 显示可操作的开关，勾选后向 Meta 发送 AI 声明。
- [核实旧库索引和已有渠道权限在升级时如何变化](issues/02-upgrade-state.md#answer) — 旧表移除 10 个索引并新建 5 个，历史渠道的权限补录取决于登录方式、实例开关和后续渠道请求。
- [验证能同时保留定制与官方版本历史的合并方法](issues/03-merge-basis.md#answer) — 用 v2.26.0 比较内容，以真实 main 和 v2.26.1 作双亲；试算逐项核对了冲突清单及双方单独改动的路径。
- [核对商户身份、邀请与渠道回调在新版中的组织归属](issues/04-identity-channels.md#answer) — 核实登录、邀请与两种渠道绑定的组织来源；两版对失效选择和待选频道的处理有差异。
- [核对 Azure 媒体与在途发布从草稿到通知的行为](issues/05-publishing.md#answer) — 核实普通渠道和 SAU 读取素材的时点、在途任务恢复与通知，并记录已发布帖子重新排期和 Mastodon 媒体回退的差异。
- [核对新增自动化、分析与可选服务的启用条件](issues/06-upstream-surfaces.md#answer) — 自动化默认关闭，仅收 Webhook 时保留退订；完整启用后按组织套餐和渠道授权执行，普通排期仍可独立工作。
- [核对官方安全修复在定制流程中的覆盖](issues/07-security-fixes.md#answer) — 九项 PSA 已对应到具体修复和业务验收，最终交付提交上的九项运行结果均待验。
- [确定历史排期和两个 Instagram AI 输入字段的兼容方式](issues/10-instagram-ai-compatibility.md#answer) — 统一使用 main 的 `is_ai_generated`，旧 Story 也按已保存的值发布。
- [决定 Azure 商户升级后如何生成旁白幻灯片](issues/11-azure-narrated-slides.md#answer) — 保留 Azure 存储和官方 v2.26.1 的 RunPod 实现，在 Azure 配置下禁用旁白幻灯片生成。
- [决定已选组织失效时商户怎样回到工作区](issues/12-stale-organization.md#answer) — 组织失效时拒绝原请求，当前页清除失效的 `sessionStorage.showorg` 后自动重新加载。
- [决定新连 YouTube 时没有频道应保留什么](issues/13-youtube-empty-account.md#answer) — 采用官方行为，零频道授权不建渠道、不占名额，商户准备好频道后从仪表盘重试。
- [决定历史 YouTube 待选渠道怎样继续选择](issues/14-youtube-pending-selection.md#answer) — 沿用官方行为，日历不再显示「继续选择」，未禁用的旧绑定可在发帖时选用。
- [决定代入目标失效后管理员怎样返回自己的身份](issues/15-stale-impersonation.md#answer) — 失效请求返回 403，旧页清除代入值后自动刷新，以管理员本人身份继续。
- [决定已发布帖子再次排期时是否需要显式确认](issues/16-published-post-reschedule.md#answer) — 普通渠道和 SAU 已确认成功且已解锁的帖子都可按官方规则重新排期或立即发布，无需额外重发标记；SAU 待复核时继续持锁。
- [决定旧转码配置下编辑器如何接收 MOV 素材](issues/17-editor-video-import.md#answer) — 沿用官方上传规则，Cloudflare 仅配旧转码服务时提示允许格式，启用 RunPod 时可导入 MOV。
- [决定既有归因配置是否同时上报首次付费](issues/18-attribution-first-payment.md#answer) — 沿用官方行为，既有 LeadJourney 配置自动回传订阅首笔实付的邮箱和金额，包含商户共享账户。
- [决定 Mastodon 拒绝媒体后何时再传一次](issues/19-mastodon-media-fallback.md#answer) — 沿用官方规则，v2 上传遇到 429 以外的 HTTP 失败时重读素材并尝试 v1，已有媒体 ID 的任务继续查询原 ID。
- [决定 Mastodon 上传成功却缺少媒体 ID 时能否继续发帖](issues/20-mastodon-missing-media-id.md#answer) — 保留 main 的处理，任一附件缺少媒体 ID 即停止发送当前主帖或回复，并告知商户。
- [决定 Mastodon 回复提交重试时如何避免重复回复](issues/21-mastodon-reply-retry.md#answer) — 保留 main 的回复去重行为，同一次发布的 HTTP 重试复用同一幂等键。
- [确定候选版本的回归证据与放行条件](issues/08-acceptance.md#answer) — 最终合并提交九项安全验收、本地回归、候选镜像及旧库演练均通过后，可先交付候选代码，逐项列出外部待验。

## Not yet specified

规划问题已全部解决。跨流程场景已纳入[候选版本验收](issues/08-acceptance.md#跨流程回归)。

## Out of scope

产品代码合并、镜像发布、部署及生产数据变更留到实施阶段。独立分支上的 Kubernetes 部署目标校验和 Jenkins 增量发布另行安排。

用户将[验证 Instagram 图片和视频 Story 发布后的 AI 标签](issues/09-story-ai-publish-check.md)留到实施阶段。两种登录各有图片和视频两组，四组真实发布均待验。
