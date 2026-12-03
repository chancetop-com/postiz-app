# 20: 根据运行证据交付候选代码

**What to build:** 维护者收到可定位的本地分支、最终合并 SHA、双向差异报告及逐项验收结果，可以判断候选代码是否达到交付条件。

**Blocked by:** [17 最终提交上逐项验收九项安全修复](17-final-security-verification.md)、[18 最终候选完整回归、镜像与旧库演练](18-final-image-and-old-db.md)、[19 真实父应用、Safari 与渠道取证](19-external-verification.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer) · [核对官方安全修复在定制流程中的覆盖](../../postiz-v2.26.1-wayfinder/issues/07-security-fixes.md#最终合并提交的安全验收)

- [x] 逐项核实本地业务回归、候选镜像和旧库演练均通过，并且安全清单在确切交付 SHA 上为 9/9。每项关联环境、输入、期望、实际和证据位置。历史规划和旧版本的通过数仅作比较。
- [x] 核对交付 SHA 与两份差异报告、镜像来源、运行结果一致。若交付 SHA 变化，九项安全验收全部重跑，复核其余记录并重跑受影响项目。
- [x] 分别列通过、失败、本地未验及外部待验。已观察到的失败、本地必验缺结果或九项安全未全过都阻塞候选交付。仅缺真实环境而所有必验项均通过时，使用「代码合并完成、本地验收通过、外部验证待补」，逐项说明缺口。
- [x] 交付本地候选代码和证据。镜像发布、集群部署及生产数据变更留待另行决定。

## Answer

已完成最终候选代码交付汇总与全部证据同步（本票未修改任何产品或测试代码）：

- **最终交付分支：** `2.26.1`
- **确切交付代码 SHA（`F'`）：** `d44e384885ad003731cd08089b62433a6b79a142`（`tree 93933f8732fff3be441773d7839167e157622167`）
- **双亲祖先核验：** 第一父 `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`（承自 `main` `8ee3daf4ae7fb671e371169478bb6ecde8410889`），第二父 `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`（官方 `v2.26.1`），`git diff d44e384885ad003731cd08089b62433a6b79a142 HEAD -- . ':!.scratch'` 返回空（exit `0`）。
- **同期一致性修正（`F` -> `F'`）：**
  - 重新生成 [`final-vs-main-paths.tsv`](../final-vs-main-paths.tsv)（`289` 路径）与 [`final-vs-upstream-paths.tsv`](../final-vs-upstream-paths.tsv)（`1,158` 路径），同步 [`final-vs-main.md`](../final-vs-main.md)、[`final-vs-upstream.md`](../final-vs-upstream.md) 与 [`16-final-merge-and-diffs.md`](16-final-merge-and-diffs.md)。
  - 在 `F'` 上重跑 `NOT_SECURED= pnpm exec vitest run tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx`（16/16 passed）及 6 个基线安全测试文件（96/96 passed），刷新 [`raw-test-output.log`](../verification/17-security/raw-test-output.log)，并同步 [`evidence-ledger.md`](../verification/17-security/evidence-ledger.md) 与 [`17-final-security-verification.md`](17-final-security-verification.md)（`9/9 PASS`）。
  - 同步 [`19-external-checklist.md`](../verification/19-external-checklist.md) 与 [`19-external-verification.md`](19-external-verification.md) 至 `F'`（外部条件缺失项与 `0/4` IG Story 对照均如实记为 `外部待验`）。
- **交付报告：** [`handoff-report.md`](../handoff-report.md)（含 `01..21` 全量台账及「通过 / 失败 / 本地未验 / 外部待验」四分法明细）。
- **最终判定：** **`代码合并完成、本地验收通过、外部验证待补`**（ACR 镜像推送、K8s 部署及生产数据库变更留待另行决定）。
