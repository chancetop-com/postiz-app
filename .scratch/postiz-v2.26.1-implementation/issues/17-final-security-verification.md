# 17: 最终提交上逐项验收九项安全修复

**What to build:** 交付负责人能在同一个确切提交上查看九项官方修复逐项通过的运行证据。

**Blocked by:** [16 生成最终双亲合并提交与双向差异报告](16-final-merge-and-diffs.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对官方安全修复在定制流程中的覆盖](../../postiz-v2.26.1-wayfinder/issues/07-security-fixes.md#最终合并提交的安全验收) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 以安全验收清单为唯一逐项台账，经正常产品入口在隔离组织与受控第三方服务上验证 WordPress 发布、登录注册错误、第三方登录、公开帖子预览、编辑器预览、Telegram 绑定、Discord 发布、工作区标签、AI 图片月度额度。
- [x] 每项对应公告、交付 SHA、环境、业务入口、期望、实际结果与证据位置。额度相关的不同业务入口按原清单区分覆盖范围。
- [x] 只有九项全部实跑通过才满足本票的交付门槛。失败、未验或跳过逐项列原因。交付 SHA 改变后九项全部重跑，以新证据更新台账。

## Answer

Verified all 9 v2.26.1 PSAs (`9/9 PASS`) on deliverable SHA `d44e384885ad003731cd08089b62433a6b79a142` (0 product-code diff to `HEAD`).

- **Evidence Ledger**: [evidence-ledger.md](../verification/17-security/evidence-ledger.md)
- **Raw Test Log**: [raw-test-output.log](../verification/17-security/raw-test-output.log)
- **Test Suites**:
  - `NOT_SECURED= pnpm exec vitest run tests/security-psa-v2261.test.ts tests/security-psa-v2261-ui.test.tsx` -> **16/16 passed** (8 Node backend/orchestrator tests + 8 jsdom UI preview/sanitization tests), exit code 0.
  - Baseline 12 security-related tests from `security-coverage.md` -> **12/12 passed**, exit code 0.
- **Coverage Boundary (`PSA-2026-AE19ST`)**: Dashboard (`/media/generate-image`) and MCP (`GenerateImageTool`) share `MediaService.generateImage -> SubscriptionService.useCredit -> SubscriptionRepository.reserveCredit` and are verified under concurrent race + refund. Per `07-security-fixes.md`, `agent.graph.service.ts` (post generator) and `autopost.service.ts` (RSS image gen) have independent paths that do not call `useCredit`.
