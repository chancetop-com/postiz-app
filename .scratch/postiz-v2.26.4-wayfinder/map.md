# 保留 main 定制的 Postiz v2.26.4 合并决策图

Labels: wayfinder:map
Status: open

## Destination

为下次实际合并定死三件事：以定制基线 `main@f937f05e784846a6dda8c9a5baded21742513adc` 整包合入上游 v2.26.3 与 v2.26.4 的合并方法、每个定制行为在冲突时的去留裁决、以及 2.26.3/2.26.4 安全项在最终候选上用什么证据验收。本图只交付决策（地图 + 安全账本 + 验收门禁清单），实际合并、镜像与部署留给后续实施 effort。

## Notes

- **范围已决（整包 tag）**：目标为上游 `v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`，含 `v2.26.3@1a439bd27ade076914ca946944323e0f612c3ae8`；两版均为 annotated tag、说明 `security update`。合计 56 个提交、91 个文件（+1738/−293），相对内容基线 `v2.26.2@4a398a461488914be4322df19af1d489c8c40d9f`。`upstream/main` 超出 v2.26.4 的部分不在本图范围。
- **定制基线已冻结**：`main@f937f05e7`（含 v2.26.2 合并提交 `3557d7c8d` 与其后 3 个提交）。冻结后新增的定制提交不自动进入本图，须另行登记。术语沿用 [CONTEXT.md](../../CONTEXT.md)：商户、商户共享账户、Postiz 登录、AI 披露、共同作者、内容地点；本图自创术语仅两个：合并基线（内容比较基线 + 双亲）、安全账本（逐项安全条目映射表）。
- **合并基线已决（先完整试算）**：HEAD 的 v2.26.2 合并是压平单父提交，Git 共同祖先已退到 `0b554e68`，裸 merge 会重算已吸收内容并制造假冲突。采用上轮验证过的方法：以 v2.26.2 标签内容树为比较基线，真实 `main@f937f05e7` 与 `v2.26.4` 为双亲，在一次性工作区试算完整合并并盘点冲突，试算分支用完即弃、不碰 `main`。第一张票即这张试算票。
- **冲突处理顺序已决（用户 Q5/Q8 原话）**：先合并完整，然后冲突单独分析对比，必要时询问用户。分三档：①定制经适配可与上游修复共存（如 `isStoredUrl` 增加 Azure 实现）→ 保留定制，不问；②不共存且属安全姿态底线 → 采用修复、最小调整定制，记入票面答案，不问；③商户可见行为二选一、历史数据兼容或不可逆取舍 → 携具体场景（入口、同一输入两版结果、可选处理）问用户。非安全上游行为默认采用，除非定制清单证明该行为是定制有意设计。
- **安全验收已决（Q4/Q9）**：「解决」= 安全账本逐项在最终候选上用可运行场景复现已关闭（入口、输入、预期拒绝/放行），全部通过才放行；不以提交存在充数。上游增量零测试文件，场景在本图定死、实施阶段在候选上执行留证（沿用上轮 [security-acceptance-matrix.md](../postiz-v2.26.2-implementation/security-acceptance-matrix.md) 形式）。账本以最终标签代码树状态为准（2.26.4 billing 组中间提交互相矛盾）。离线无法实测的项标注外部待验。
- **验收门禁基线已决（Q10）**：以 [上轮验收交接](../postiz-v2.26.2-implementation/handoff.md) 的门禁清单为起点（三应用 typecheck、根 lint、身份/渠道/发布/媒体/日历回归、存量库升级演练、Temporal 历史回放、候选镜像），由收尾票按增量增删。上游增量不含 orchestrator 代码，但 posts 契约路径仍须回放回归。
- **已核实事实**：上游增量约 60 个路径与定制端同时改过，集中在 auth 中间件/服务、permissions guard、public/third-party/users controller、oauth/organization/users repository、`schema.prisma`、`custom.fetch`、`proxy/next.config`、`upload.interface` 与各 social provider、locale 与 `i18n.lock`。`schema.prisma` 上游只新增 `User.sessionsValidAfter`（可空）与 `User.sendInfoEmails`（默认 true）两列。增量不含 lockfile 与 orchestrator 文件。
- **续接材料**：上轮保留行为见合并提交 `3557d7c8d` 消息、`3557d7c8d` 之后的 `00d9fb6f9`/`0c1674430`/`f937f05e7`；上轮图与实施见 [v2.26.2 wayfinder](../postiz-v2.26.2-wayfinder/map.md)（如在）、[v2.26.2 implementation spec](../postiz-v2.26.2-implementation/spec.md) 及其 `issues/` 01–21。后续会话按[本地工单约定](../../docs/agents/issue-tracker.md)取首张可认领票：research 票用 research 技能，grilling 票用 grilling + domain-modeling，每会话至多一张票（research 票例外）。

## Decisions so far

<!-- 图建立时为空；每张票关闭时在此追加一行指针（票名链接 + 一行 gist），正文只留在票内。 -->

- [裁决 OAuth 与组织权限门禁](issues/05-oauth-org-permissions.md#answer) — 12 项现状均为 v2.26.2 上游原样非 fork 定制；逐字采用上游：移除吊销+活跃成员+真实 role 无豁免、统一管理员定义、评论隔离与 OAuth 字段收窄、S-V10 例外保留 fork `channelLimit`；autopost 门禁 C1（生产未配 Stripe 已确认，预授权商户权益回退分支保留）。
- [建立上游安全修复账本](issues/03-security-fix-ledger.md#answer) — 28 项逐项核验到入口与场景：HEAD 仅 1 项与上游同、4 项重叠、23 项分叉；billing 最终态为 sync 放行成员、read 仅管理员；外部待验 2 项。账本见 [03 安全账本](assets/03-security-ledger.md)。
- [盘点定制功能与代码落点](issues/02-custom-feature-inventory.md#answer) — 40 行条目三路互证：`3557d7c8d` 保留清单 20 项与后续 3 提交全部对账至 HEAD 入口与守卫测试，代码差异另发现 17 项；58 个交集路径为冲突底数；C14/C16 两项意向证据不足标待裁决。清单见 [02 定制盘点](assets/02-custom-feature-inventory.md)。
- [试算完整合并并盘点冲突](issues/01-trial-merge-inventory.md#answer) — 三种试算方法冲突集合一致：58 个双方改过路径中内容冲突 32、`CLAUDE.md` 链接型冲突 1、自动合并但结果异于两版 25（契约风险最高）；lockfile 上游零改动取定制侧，`schema.prisma` 无文本冲突仅叠加两列；另有 2 项 fog 候选已并入前端票。清单见 [01 试算盘点](assets/01-trial-merge-inventory.md)。
- [裁决发布与社交渠道](issues/06-publishing-and-channels.md#answer) — 根源均在上游 v2.26.2、定制仅 graft 落点：Q1 普通视频 AI 采上游等待就绪+编辑关联 Page post（graft 进定制 pending，覆盖含视频 Feed 帖；Reel/Story 非创建带参机理、保留并外部待验）、Q2 IG 创建重试+发布 probe graft 至定制 unconfirmed 契约、Q3 选择器新选过滤 `refreshNeeded`（既有帖不动）；X 链接、GMB 日志、Telegram 直连、停帖原因、删渠道拒绝（落 `postingIntegration` 单门禁）、OpenAI 模型名等上游修复默认采用；真实渠道发布外部待验。
- [裁决身份登录与会话](issues/04-identity-and-session.md#answer) — 登录侧 10 项定案：`loggedAuth` 仅限 `/provider/`、双凭据冲突拒绝并清 legacy cookie、365 天+吊销线保留 fork 用途分离、注册恒校验且保持关闭；防框采用收窄版 `'self'` + `FRAME_ANCESTORS_EXTRA`（生产父应用 `merchant.connexup-dev.net`，modal 无 docs 例外），部署手册要求已登记收尾票。
- [裁决媒体存储与流](issues/07-media-storage-stream.md#answer) — 流代理定案：Azure `isStoredUrl` 取本容器公开基址前缀（同构 Cloudflare 版），fork 四处定制（四扩展名/转发 Range/416/Accept-Ranges 条件转发）保留、上游新增守卫+禁压缩+条件 Content-Length 采用且 headers 合并；SAU 不经代理不受影响；第三方门禁整包采用；扩展面因生产未配 `EXTENSION_ID` 记不适用。
- [裁决前端编辑器与日历](issues/08-frontend-composer-calendar.md#answer) — 呈现面全随 06/04 定案 graft：选择器新选隐藏 `refreshNeeded`（既有帖不动、类型行补导出接口）、X 文章 `stripLinks` 记录与警告、S-C3 转义、防框头按 04 契约落 `baseNextConfig.headers()`；邮件开关整包采用默认开（digest/SAU 路径不受影响）、`info_emails` 补 en/zh 键；locale 取 union（FB 扩展文案键保留 fork 值、上游 15 键全 locale 原样）、`CLAUDE.md` 符号链接保留且 GAdvisory 两行并入 `AGENTS.md`、CLA 法律文本原样、图标 union。
- [裁决数据库升级与在途令牌](issues/09-database-upgrade-and-tokens.md#answer) — 两列纯叠加、`sessionsValidAfter` 初始 NULL 禁回填零批量失效、`sendInfoEmails` 默认 true 与 B 行为等价；吊销线仅 `activateUser`/`updatePassword` 两写点＋上游秒级比较（fork 仅 `verifySessionJWT` 透传 `iat`、SSO 签发不写线），商户 GENERIC 共享行恒 NULL；在途激活链接存活、域分离重置链接存活且一次性，生产已含 `838843077` 故删除旧格式 `{id,expires}` 回退层（对齐上游）；`db push` 空库/存量双路径验收清单已定，执行留实施。
- [确定候选验收门禁与实施交接](issues/10-acceptance-gates-and-handoff.md#answer) — 两层门槛收口本图：本地未过（含回放全量与 S-V8）阻断合入、「安全已解决」须外部 8 项全关；混合形态（双亲候选验收＋压平落 `main` 断言产品树一致）；实施交付物沿上轮目录加 `deployment.md`（fbr env 注入、自动 `db push` 无额外操作、禁回填、回滚三情形）与 `external-verification.md`（真实验收由用户部署后执行、不阻断交付）两份独立文档；S-M1 记不适用、S-V6 必测、S-V8 归本票。十票全决、地图收口。

## Not yet specified

（无——三项 fog 均已收口：路径级单点冲突由 04–09 表面票与 08 的机械处置项逐项裁决；Temporal 回放范围定为全量保留加 FB pendingData 新形状定向场景；外部待验清单定为 8 项并写入实施交付的 `external-verification.md` 格式（见 [10 收尾票](issues/10-acceptance-gates-and-handoff.md#answer)）。后续执行细节归实施 effort，不再属本图 fog。）

## Out of scope

- 实际代码合并、镜像发布、部署与生产数据变更：留给实施 effort（沿用 `.scratch/postiz-v2.26.4-implementation/` 形态另行建图谱外交付）。
- `upstream/main` 超出 v2.26.4 的内容及未来版本：冻结在 v2.26.4 标签，不顺带追新。
- 依赖 CVE 扫描与上游两版公告之外的安全审计：本图安全范围 = 2.26.3/2.26.4 代码修复项，上游增量无 lockfile 变更。
- 冻结基线 `f937f05e7` 之后新增的定制提交：须另行登记评估，不静默纳入。
