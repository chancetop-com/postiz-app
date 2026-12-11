#补齐被裁剪测试的守护

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Claude Code
Blocked by:11

## Question

`74d69646a` 删除了 9 个测试文件并另有 2 个从未进入提交树（见 [11 的取证 E1](11-preservation-contract-and-infra.md#取证结果2026-12-10-实测)）。其中 **6 项行为当前完全无守护**，另有 1 项只覆盖了部分维度：

1. billing 的 Stripe 浅色 `appearance`（`apps/frontend/src/components/billing/embedded.billing.tsx:63`，原 `surface-theme.test.tsx` 覆盖）
2. YouTube 零频道提示与「不占名额」（原 `youtube-empty-and-pending.test.ts`）
3. Agents 页隐藏（`apps/frontend/src/components/layout/settings.component.tsx:92` 的 `tier.public_api` 门控，原 `layout-navigation.test.tsx`）
4. MCP 启动失败非致命（`apps/backend/src/main.ts:37` 的 `.catch()`，原 `optional-services-mcp.test.ts`）
5. 旧库列默认值 7 项（`Organization.deletedAt` 可空、空时区不猜、`Media` ready、`Subscription` stripe、`Post.createdMethod` unknown、静态 OAuth 应用等，原 `schema-upgrade-contract.test.ts`）
6. provider 队列 activity-only（`libraries/nestjs-libraries/src/temporal/worker.queues.ts`，原 `recurring-maintenance-workers.test.ts`）
7. `tests/dashboard-channel-reconnect.test.ts:298` 的 `sixChannels` 缺 `tiktok-business`（产品契约是 7 项，见 [11 的取证 E2](11-preservation-contract-and-infra.md#e2-仪表盘渠道清单三处不一致产品契约是-7-项)）

**这张票不是「把旧文件捡回来」**——旧断言多数已随实现变化，直接 `git checkout 74d69646a^ -- tests/…` 会带回失效实现细节。

**要定的**：每一项**当前**该断言什么、放在哪个文件、怎么在离线环境跑（哪些能纯 jsdom/HTTP，哪些必须真库或真浏览器）。产出是一份可交给实施阶段的「守护重建规格」，不是代码。

**已知约束**：

- `k8s/tests/runtime-contract.test.sh` 已覆盖 Node/pnpm 版本，但它不在 `pnpm test` 里；是否需要把它接进验收入口，与第 5 项的处理一并考虑（属验收基建，见 12）。
- 第 7 项只改测试不动产品代码（契约真源是 `allowed.channels.ts`）。
- 第 5 项若断言 schema 默认值，需决定是读 `schema.prisma` 文本（可离线）还是连隔离库（不可离线）。

## 交付

一份规格：逐项给出「文件路径、断言要点、运行条件（离线/需库/需浏览器）、对应契约行」。完成后在 12 的验收矩阵里作为非安全门槛引用。

---

## 取证结果（2026-12-10 实测，`main@0969bbe39`）

方法与逐项实测见 [wf13 取证记录](../assets/wf13-evidence.md)。要点：

- **7 项里 3 项可以直接恢复**（`layout-navigation` 3/3、`schema-upgrade-contract` 6/6、`recurring-maintenance-workers` 1/1，逐字通过）；**1 项恢复后 2/3 通过**（`optional-services-mcp`，需改 `PORT` 桩）；**2 项不能恢复**（`surface-theme` 整文件因导入已删组件而失败、`youtube-empty-and-pending` 从未进过任何提交）；**第 7 项是「补一行」而非「补一文件」**。
- **与工单原判断的两处更正**：`youtube-empty-and-pending.test.ts` 根本不存在于历史（不是「被删」）；它的后端一半其实**已被** `dashboard-channel-reconnect.test.ts:218` 守护，真正缺的只有 UI 空态。`i18n-made-with-ai` 也不在本票 7 项内，且逐字 17/17 通过。
- 基线：全量 `npx vitest run` = 116 文件 / **1163 通过、76 跳过**；`k8s/tests/runtime-contract.test.sh` = 41/41，0.9s，纯静态。

## Answer

**规格已定：7 项全部重建为「当前代码上的最小守护」，运行条件一律离线（无库、无浏览器、无 Docker）；`pnpm test` 是唯一验收入口，`k8s/tests/runtime-contract.test.sh` 是否接入由「验证合并后代码上十项安全修复与保留契约」（12）决定，不在本票。**

### 重建规格

| # | 文件（新建） | 断言要点 | 运行条件 | 契约行（`docs/preservation-contract.md`） |
| --- | --- | --- | --- | --- |
| 1 | `tests/billing-surface-theme.test.tsx` | jsdom；mock `@stripe/react-stripe-js/checkout` 捕获 `options`；无 cookie 时 `elementsOptions.appearance.variables.colorText === '#0e0e0e'`，`document.cookie='mode=dark'` 后为 `'#ffffff'`。锚点 `embedded.billing.tsx:63`（`appearance`）、`:65`（`colorText`）。**不**恢复 `chart-social` 部分——analytics 已由 `analytics-surface.test.tsx:248` 覆盖 | jsdom，离线 | 第 12 行「组织分析与缺少可选服务时的排期」 |
| 2 | `tests/youtube-continue-empty-state.test.tsx` | jsdom；渲染 `YoutubeContinue`（或 `withContinueProvider` 的 youtube 配置），SWR 返回 `[]`，断言三条空态文案逐条出现：`youtube_no_channels_found`、`youtube_ensure_channel_exists`、`youtube_try_again`；再加一条「返回 1 个频道时不显示空态」。锚点 `youtube.continue.tsx:29`。**后端「零频道不写库不占名额」不在此重写**，已由 `dashboard-channel-reconnect.test.ts:218` 守护，契约里指向它 | jsdom + mock `useCustomProviderFunction`，离线 | 第 3 行「仪表盘渠道绑定、重连与 YouTube 旧记录」 |
| 3 | `tests/settings-agents-tab.test.tsx` | jsdom；mock `useUser`/`useVariables`/`useSearchParams`；`tier.public_api=true && isGeneral && !onboarding` → 出现 `Agents / Dev`；`public_api=false` → 不出现；`role==='USER'` 仍出现（该 tab 不按 role 门控，与 `apps` tab 不同）。锚点 `settings.component.tsx:91`。**必须** mock `useFetch` 返回 `{json: async () => ({})}`，否则 `loadProfile()` 抛未处理 rejection | jsdom，离线 | 第 12 行（可选服务/AI 页面）+ 安全管理面 |
| 4 | `tests/optional-services-mcp.test.ts` | Node 环境；取旧文件，**唯一改动**：把 `delete process.env.PORT` 换成 `vi.stubEnv('PORT', '')` 并在 `afterEach` 加 `vi.unstubAllEnvs()`。断言：`startMcp` 被拒 → `Logger.error('MCP startup failed (non-fatal)', …)`、`app.listen` 被调；`startMcp` 挂起不阻塞 listen；CORS/rawBody 边界保持。锚点 `main.ts:37` | Node，离线（约 4.4s，全量套件里最慢的一支，可接受） | 第 12 行「缺少可选服务时的排期」 |
| 5 | `tests/schema-upgrade-contract.test.ts` | Node 环境；**逐字恢复**，只 `readFileSync` 解析 `schema.prisma` 文本：`Organization/User.deletedAt` 可空、`User.timezoneName` 可空、`Media.status` 默认 `ready`、`Subscription.provider` 默认 `stripe`、`Post.creationMethod` 默认 `UNKNOWN`、`OAuthApp.dynamic` 默认 `false` | Node，纯文本，离线 | 第 11 行「旧库 Schema 与 Meta 评论自动化」 |
| 6 | `tests/recurring-maintenance-workers.test.ts` | Node 环境；**逐字恢复**：`COMPAT_WORKFLOW_QUEUES` 空/未设 → `[]`；去重去空格；`queueRunsWorkflows('main')===true`、provider 队列默认 `false`、显式列出后 `true`、`email`/`email-bulk` 恒 `false`。锚点 `worker.queues.ts:14`/`:27` | Node，离线 | 第 10 行「Temporal 旧工作流恢复与渠道回执」 |
| 7 | 改 `tests/dashboard-channel-reconnect.test.ts:298` | 只动测试：`const sixChannels` → `sevenChannels`，加 `{ id: 'tiktok-business', isBetweenSteps: false }`（实测 11/11 通过）。**不改产品代码**——契约真源是 `allowed.channels.ts:12-20` 的 7 项 | Node，离线 | 第 3 行 |

### 附带（工单 7 项之外，顺手补，成本近零）

- `tests/i18n-made-with-ai.test.ts`：逐字恢复已 17/17 通过（覆盖全部 locale 的 `made_with_ai` 非空且 `en === 'Made with AI'`）。`11` 误记为「无替代」，实为可恢复。

### 硬约束

1. **不是 `git checkout` 批量捡回**：6 个文件里 3 个可逐字恢复、1 个改一行、2 个要按当前实现重写。实施者必须按上表逐项落地，禁止 `git checkout 74d69646a^ -- tests/` 整目录。
2. **全部离线**：不得引入 `DATABASE_URL`/`BROWSER_CHANNEL_TEST_DATABASE_URL` 依赖；不得把 `.env` 里的 `PORT=3101` 泄漏进断言（第 4 项的桩是硬性要求）。
3. **mock 完整性**：第 3 项必须 mock `fetch('/user/personal')`，否则套件虽「通过」却带未处理 rejection，`vitest` 会记 `Errors`（本次探针实测到）。
4. **`k8s/tests/runtime-contract.test.sh` 不接入本票**：它是 41 条纯静态断言、0.9s，实测可用；是否并入 `pnpm test` 由 12 统一决定（属验收入口形态，不是补测）。
5. **交付后回归**：全量基线须保持 `1163 passed` 以上、新增 6 个文件 + 1 个 `it.each` 增量且 0 skip；`pnpm typecheck` 三应用 exit 0。

### 交给 12 的引用

非安全门槛 = 上述 7 项对应契约行全部为 `guarded`；在此之后，`docs/preservation-contract.md` 里 `unguarded` 清单应被清空（本票第 7 项同时关闭「重连归属只覆盖 6 个渠道」这一已知缺陷）。**12 的验收矩阵不得再引用任何不存在的测试文件名**，只能引用上表 7 个真实路径。
