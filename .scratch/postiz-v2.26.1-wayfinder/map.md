# 保留 main 定制的 Postiz v2.26.1 合并决策图

Labels: wayfinder:map
Status: open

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

## Not yet specified

当组织归属、渠道授权、媒体交付和历史任务的证据齐备，再判断哪些真实商户场景必须补测。只有出现同一操作在两个版本上产生不同结果的具体例子，才新增对应的产品取舍票。

## Out of scope

产品代码合并、镜像发布、部署及生产数据变更留到实施阶段。独立分支上的 Kubernetes 部署目标校验和 Jenkins 增量发布另行安排。
