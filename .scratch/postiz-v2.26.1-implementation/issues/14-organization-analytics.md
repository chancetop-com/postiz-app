# 14: 组织分析与缺少可选服务时的排期

**What to build:** 成员能查看当前组织渠道的分析数据，无可选服务的商户也能完成上传、排期和日历查看。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对新增自动化、分析与可选服务的启用条件](../../postiz-v2.26.1-wayfinder/issues/06-upstream-surfaces.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [x] 在两个组织间切换，逐项核对渠道、可选时间范围、指标分项及热门帖子。已有渠道、有数据与空态各有可观察的页面结果。
- [x] 检查实际渲染的分析图表默认浅色和手动深色、桌面与移动菜单、定制品牌及中英文入口。分析可用渠道按服务端返回范围展示。
- [x] 保留核心所需服务，移除自动化、生成类和计费等可选配置。从商户登录开始上传受支持素材、排期、由受控渠道接收，再查看日历和分析。

## Answer

### Fixes & Updates
1. **`apps/frontend/src/components/platform-analytics/platform.analytics.tsx`**: Added `revalidateOnMount: true` to `useAnalyticsProviders` (`useSWR`) so the `/analytics` org-level empty state actually fetches `/integrations` and renders the supported analytics providers list instead of staying stuck on `fallbackData: []` due to `revalidateIfStale: false`.
2. **`tests/optional-services-core-flows.test.ts`**: Updated the legacy `PUT /posts/published-post/date` assertion (and added `changeDate` to the `PostsRepository` mock) to match the Ticket 10 / wayfinder issue 16 contract (`action: 'schedule'` without `republish` succeeds with `200` and requeues the post).
3. **`tests/analytics-org-switching.test.ts`**: Added NestJS HTTP seam tests for `AnalyticsController` (`GET /analytics/:integration`, `GET /analytics/:integration/posts`) across two organizations (`org-a` vs `org-b` via `showorg`) and `DISABLE_X_ANALYTICS` gating on `XProvider.analyticsDays()`.
4. **`tests/analytics-surface.test.tsx`**: Added jsdom seam tests for `PlatformAnalytics` covering two-org switching (populated channel with `[7, 30, 90]` date ranges, `AnalyticsChart`, `BreakdownPanels` `Meter`/`BarList`, `More metrics`, `TopPosts`, channel `EmptyState` on `[7, 30]` channel, and org-level empty state with `/integrations` supported providers) plus `zh` translations.

### Verification
- `NOT_SECURED= pnpm vitest run tests/surface-theme.test.tsx tests/optional-services-core-flows.test.ts tests/analytics-org-switching.test.ts tests/analytics-surface.test.tsx tests/layout-navigation.test.tsx tests/theme-brand.test.tsx`: exit code 0 (6 test files passed, 26 tests passed).
- `pnpm typecheck`: exit code 0 (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`).
