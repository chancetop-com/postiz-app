# 盘点定制功能与代码落点

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-02

## Question

「保留所有定制功能」需要一份可核对的清单，而不是逐条提交标题。基线冻结在 `main@f937f05e784846a6dda8c9a5baded21742513adc`，清单来源三路互证：

1. v2.26.2 合并提交 `3557d7c8d` 的消息中「Preserved fork behaviour」清单（商户 SSO handoff、tab-scoped auth/showorg/代入会话与组织恢复、渠道授权绑定 provider 与一次性 state、issuer-owned Connect Links 与多页选择、浏览器发布与 SAU 锁、排队帖重排、日历线程搜索、Temporal 历史回放、Azure 媒体存储（直传/TIFF/旁白幻灯片）、定时附件替换与媒体积分记账、Meta 评论自动化、digest 去重、LeadJourney 首付归因等）。
2. `3557d7c8d` 之后的 3 个提交：浏览器发布预览（`00d9fb6f9`）、隐藏 YouTube/LinkedIn 添加渠道入口（`0c1674430`）、Instagram/Facebook 共同作者邀请（`f937f05e7`）。
3. `git diff v2.26.2..HEAD` 的实际代码差异中不属于上轮证据资产的部分，及上轮实施票（`.scratch/postiz-v2.26.2-implementation/issues/` 01–21）与 [CONTEXT.md](../../../CONTEXT.md) 术语所指行为。

产出逐项表格：定制行为 → 代码入口（文件/函数）→ 是否与上游 2.26.3/2.26.4 增量路径重叠 → 现有测试/验收证据（仓库内路径）→ 有意设计还是历史偶然（无证据则标注待裁决，不得猜）。`3557d7c8d` 清单每一项必须有落点，找不到落点的明确列为未对账项。

## Answer

已完成三路互证盘点，共 40 行定制行为条目：源 A 中 `3557d7c8d` 保留清单拆分的 20 个原子项全部对账（A1–A20 均有 HEAD 代码入口与守卫测试），源 B 的 3 个后续提交（B1 浏览器发布预览、B2 隐藏 YouTube/LinkedIn、B3 IG/FB 共同作者邀请管理）全部对账，源 C 由代码差异（2270 路径，排除 1591 个 `.scratch` 证据资产与 234 个测试文件后）与实施票 01–21、`CONTEXT.md` 六术语互证发现 17 项（C1–C17，含商户目录运营面、标准登录/邀请、团队权限、代入积分用量、AI 披露、内容地点、发布时共同作者、自托管可选服务启动、Mastodon 投递、存量 schema 兼容、构建部署管道、渠道 relay、Copilot/MCP 工具、digest 评价邀请、残余 provider 编辑器适配及共享回复/草稿保留）；未对账项为无（源 A/B 无缺口，源 C 全部入口已落行），仅 C14（Copilot/MCP 工具体系逐项适配）与 C16（残余 provider 编辑器/预览适配集合）意向证据不足标注「待裁决」待下游裁决；每行均含代码入口、上游 v2.26.2..v2.26.4 增量路径重叠标记（路径级，58 个交集路径为底）、测试/验收证据路径及有意性证据，细节见 [02 定制盘点](../assets/02-custom-feature-inventory.md)。
