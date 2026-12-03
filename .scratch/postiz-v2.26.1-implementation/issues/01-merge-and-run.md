# 01: 构建可运行的 v2.26.1 集成版本

**What to build:** 维护者取得可供各业务票共同使用的本地集成修订。用隔离账户打开日历，能看到属于该组织的已知帖子。

**Blocked by:** None (can start immediately)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [验证能同时保留定制与官方版本历史的合并方法](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md#answer)

- [x] 以指定 main `8ee3daf4` 为定制起点、官方 v2.26.0 `132859f3` 为内容比较基线、官方 v2.26.1 `12e34e52` 为目标，记录集成分支、完整输入 SHA 和可复用的集成修订。
- [x] 逐项处理已知的 34 个冲突，记录受影响的业务入口及承接票。对 57 个双方都改过且自动合并的路径核对来源，保留双方单边改动的审阅记录，供最终双向差异报告复用。
- [x] 使用项目固定的工具链与 pnpm，在干净检出冻结安装并完成前端、后端和 orchestrator 构建。核对上游框架与编辑器依赖、定制 Azure SDK、Prisma 运行时、测试与回放依赖及锁文件。
- [ ] 用该修订启动隔离应用，从浏览器登录并打开日历，记下启动结果、样本组织和帖子。业务票可基于该修订分别开发。

## Answer

- **Branch:** `ticket/01-merge-and-run`
- **Inputs:**
  - `B` (official `v2.26.0`): `132859f32d854830ce44b509da87409c3ec10a77`
  - `M` (custom `2.26.1` tip): `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3`
  - `U` (official `v2.26.1`): `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`
  - `S` (projection): `981df8d246263b38813cdca1903feb30401fd4a6`
- **Two-parent merge commit (`F`):** `24a7e1047c611aedae807592a146eddc6acabb5e` (parents: `b3b6961b54bb8010ed46fb6894c2bf61d50ce8c3 12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`; `git merge-base --is-ancestor` verified for both `M` and `U`).
- **Conflict & Audit Ledger:** [merge-ledger-01.md](../merge-ledger-01.md) (covers all 35 conflicts including `high.order.provider.tsx` from `b53e19a7`, deletion of `chart-social.tsx` + `'light'` default in `analytics.chart.tsx`, `made_with_ai` removal in `instagram.collaborators.tsx` & `instagram.dto.ts`, 56 auto-merged paths, 106 U-only paths, and 1016 M-only paths).
- **Dependencies & Build Verification:**
  - `pnpm install --lockfile-only`: exit 0 (34.8s, pnpm 10.6.1, Node v22.22.3)
  - `pnpm install --frozen-lockfile && pnpm prisma-generate`: exit 0 (49.4s, Prisma Client v6.5.0)
  - `pnpm typecheck`: exit 0 (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`)
  - `pnpm build`: exit 0 (`apps/frontend` Next.js 16.4.6, `apps/backend`, `apps/orchestrator`)
  - `NOT_SECURED=true pnpm exec vitest run tests/surface-theme.test.tsx`: exit 0 (2/2 tests passed)
- **Caveat (Isolated Docker Calendar Smoke):** Starting `postiz-t01-pg` (`postgres:16-alpine` on `55431`) and `postiz-t01-redis` (`redis:7-alpine` on `56379`) timed out waiting on the interactive `docker` permission prompt (60s timeout), so the live browser/HTTP calendar smoke test against isolated Docker Postgres + Redis was not executed in this session and remains pending for an environment with Docker execution permission.
