# 16: 生成最终双亲合并提交与双向差异报告

**What to build:** 维护者取得包含已验证业务切片的最终本地合并提交，并能从升级前定制版和官方版两个方向逐项解释候选树。

**Blocked by:** [03 商户登录与失效标签页恢复](03-merchant-session-recovery.md)、[04 普通登录、组织邀请与旧改密链接](04-login-invite-reset.md)、[05 仪表盘绑定、重连与 YouTube 旧记录](05-dashboard-channel-reconnect.md)、[06 公开 Connect Link 跨组织绑定](06-public-connect-organization.md)、[07 Instagram 旧排期、Story 声明与轮播恢复](07-instagram-ai-and-carousel.md)、[08 Azure 旧媒体、旁白成片与 MOV 导入](08-azure-media-and-mov.md)、[09 从公共 API 和 MCP 替换排期附件](09-replace-scheduled-attachments.md)、[10 已发布帖再次排期与 SAU 待复核处理](10-republish-and-review.md)、[11 Mastodon 媒体回退与回复去重](11-mastodon-delivery.md)、[12 旧工作流恢复与渠道发布回执](12-inflight-workflow-receipts.md)、[13 Meta 旧渠道权限与评论自动化](13-meta-automation.md)、[14 组织分析与缺少可选服务时的排期](14-organization-analytics.md)、[15 LeadJourney 订阅首次实付归因](15-first-payment-attribution.md)、[21 统一将原 is_ai_generated 设置字段迁移为上游 made_with_ai](21-unify-made-with-ai.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [验证能同时保留定制与官方版本历史的合并方法](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 把各业务票完成后的集成树写成最终合并提交。记录本地分支、树对象及完整 SHA，验证交付树与集成结果一致，第一父严格为 `8ee3daf4ae7fb671e371169478bb6ecde8410889`（经 `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3` 承接），第二父严格为 `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`，两端历史均可追溯。
- [x] 相对定制 main 按商户流程列出实际变化、历史数据影响和验证证据。相对官方 v2.26.1 列完整差异路径、来源、保留理由和关联用例。
- [x] 以 v2.26.0 为内容比较基准，复核上游增量 158 个提交、197 个路径，重点审阅 35 个冲突（1 个修改/删除 + 34 个内容冲突）、56 个双方改动且自动合并的路径、锁文件与单边改动的去向。
- [x] 向安全、镜像及外部取证票交接同一完整交付 SHA 和证据位置。后续修正若改变交付 SHA，重新核对父序、树及双向报告，并通知验收票按新 SHA 取证。

## Answer

已完成最终双亲合并提交 `F` 的历史校验与双向差异报告生成（本票仅新增/更新 `.scratch/postiz-v2.26.1-implementation/` 下文档与 TSV，未改动任何产品代码或构建产物）：

### 1. 交付提交与祖先验证
- **本地分支：** `ticket/16-final-merge-and-diffs`
- **最终双亲合并提交（`F'`）：** `d44e384885ad003731cd08089b62433a6b79a142`
- **最终树对象（`F'^{tree}`）：** `93933f8732fff3be441773d7839167e157622167`
- **第一父提交（`M`）：** `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`（承自 `main` `8ee3daf4ae7fb671e371169478bb6ecde8410889`）
- **第二父提交（`U` / 官方 `v2.26.1`）：** `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`
- **三方内容基线（`B` / 官方 `v2.26.0`）：** `132859f32d854830ce44b509da87409c3ec10a77`
- **校验命令与结果：**
  - `git show -s --format='%H %P %T' d44e384885ad003731cd08089b62433a6b79a142` → `d44e384885ad003731cd08089b62433a6b79a142 b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3 12e34e52bc0dde0bbdcc0f352c06ed6bee49f137 93933f8732fff3be441773d7839167e157622167`
  - `git merge-base --is-ancestor` 对 `8ee3daf4`、`b3b6961b`、`12e34e52` 均返回 exit `0`。

### 2. 双向差异与上游 197 路径审计报告
- [`final-vs-main.md`](../final-vs-main.md) 与 [`final-vs-main-paths.tsv`](../final-vs-main-paths.tsv)：相对 `M` 共 **289** 个差异路径（`213 M / 75 A / 1 D`；相对 `M0` `8ee3daf4` 共 326 个差异路径），按 13 个商户业务流程列出变更、历史数据/Schema 影响与 Ticket 01–15 & 21 验证指针。
- [`final-vs-upstream.md`](../final-vs-upstream.md) 与 [`final-vs-upstream-paths.tsv`](../final-vs-upstream-paths.tsv)：相对 `U`（`v2.26.1`）共 **1,158** 个差异路径（`939 A / 199 M / 19 D / 1 T`），其中产品源码 252 条，其余为根构建/CI（31）、文档（14）、`k8s/`（20）、`tests/`（121）及 `.scratch/`（720），全部逐路径记录于 TSV 并归类说明保留理由。
- [`upstream-197-audit.tsv`](../upstream-197-audit.tsv)：以 `B`（`v2.26.0`）为基准审计 `B -> U` 158 个上游提交、**197** 个路径（`166 M / 30 A / 1 D`），覆盖 35 个冲突（1 个修改/删除 `chart-social.tsx` + 34 个内容冲突，含 `package.json` 与 `pnpm-lock.yaml`）、56 个自动合并路径与 106 个单边路径；其中 **104** 个最终与 `v2.26.1` 逐字相同，**93** 个保留定制/合并调整。

### 3. 下游交接
- 向 Ticket 17（九项安全验收）、Ticket 18（本地候选镜像与旧库启动演练）、Ticket 19（外部实测）与 Ticket 20（候选交付）统一交接产品树 `F'` = `d44e384885ad003731cd08089b62433a6b79a142`（`tree 93933f8732fff3be441773d7839167e157622167`）。
