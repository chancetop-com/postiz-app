# 13 取证记录：被裁剪测试的现状实测（2026-12-10，`main@0969bbe39`）

方法：用 `git show 74d69646a^:tests/<file>` 把 6 个旧测试取到 `/tmp/wf13/`，逐个拷进 `tests/` 跑 `npx vitest run`，跑完即删（`git status --porcelain tests/` 收尾为空）。另对「新增而非恢复」的两项写了最小探针测试。**取证阶段不修改产品代码、不留下测试文件。**

## 基线（全量 `npx vitest run`）

```
Test Files  109 passed | 7 skipped (116)
     Tests  1163 passed | 76 skipped (1239)
Duration  44.81s
[exited with code 0]
```

`k8s/tests/runtime-contract.test.sh`：`runtime-contract: 41 passed, 0 failed`（0.9s）。**它不在 `pnpm test` 里**，且全部是静态文本断言、不连 Docker/集群。

## 逐项结果

| # | 旧文件 | 直接恢复能否通过 | 实测 |
| --- | --- | --- | --- |
| 1 | `surface-theme.test.tsx` | **不能**（整文件失败） | `Failed to resolve import "@gitroom/frontend/components/analytics/chart-social"` —— 该组件在 `74d69646a` 被删，现在只有 `analytics/chart.tsx`。但其 analytics 部分已由 `analytics-surface.test.tsx:248` 覆盖（`tooltip.backgroundColor === '#ffffff'`）。**billing 部分无替代** |
| 2 | `youtube-empty-and-pending.test.ts` | 该文件从未在任何提交里存在（`git log --all` 无记录，`git show` 返回空），无法「恢复」 | 后端「零频道不写库、不占名额」**已被守护**：`tests/dashboard-channel-reconnect.test.ts:218` 的 `Ticket 05: YouTube 0-channel OAuth`（raises `NotEnoughScopes`、`createSpy` 未调用、`store.rows` 为 0、补建频道后重试成功）。缺的是 **UI 空态文案**（`youtube.continue.tsx:29`），全仓库无任何 `ContinueProvider` 测试 |
| 3 | `layout-navigation.test.tsx` | **能，逐字 3/3 通过** | `✓ tests/layout-navigation.test.tsx (3 tests) 49ms`（仅有一条 React `prefetch` 属性告警，非失败） |
| 4 | `optional-services-mcp.test.ts` | **不能**（1/3 失败） | 失败断言是 `expect(boot.app.listen).toHaveBeenCalledWith(3000)`，实际收到 `"3101"`。根因：`import '@prisma/client'` 会加载仓库 `.env`（实测 `PORT` 从 `undefined` 变为 `"3101"`），而测试只做了 `delete process.env.PORT`，删不掉后续注入的值。**改成 `vi.stubEnv('PORT','')` 后 3/3 通过**（4411ms，慢但不超时） |
| 5 | `schema-upgrade-contract.test.ts` | **能，逐字 6/6 通过** | `✓ (6 tests) 3ms`。它只 `readFileSync` 解析 `schema.prisma` 文本（`Organization/User.deletedAt` 可空、`User.timezoneName` 可空、`Media.status` 默认 `ready`、`Subscription.provider` 默认 `stripe`、`Post.creationMethod` 默认 `UNKNOWN`、`OAuthApp.dynamic` 默认 `false`），**完全离线、无需库** |
| 6 | `recurring-maintenance-workers.test.ts` | **能，逐字 1/1 通过** | `✓ (1 test) 2ms`。断言 `parseCompatWorkflowQueues`/`queueRunsWorkflows`（`worker.queues.ts:14`/`:27`） |
| 7 | `dashboard-channel-reconnect.test.ts` 的 6 项 | 现状 10/10 通过，但缺 `tiktok-business` | 仅把 `sixChannels`（`:298`）加一行 `{ id: 'tiktok-business', isBetweenSteps: false }`，**11/11 通过**（探针文件跑完即删） |
| 附 | `i18n-made-with-ai.test.ts` | **能，逐字 17/17 通过** | 不在本票 7 项清单里，但 `11` 的 E1 表记它也「无替代」。实测 17 个 locale 全部有非空 `made_with_ai`，且 `en` 为 `"Made with AI"` |

## 追加探针

- **billing 浅色 appearance**：新写最小 jsdom 测试，mock `@stripe/react-stripe-js/checkout` 捕获 `options`，断言 `elementsOptions.appearance.variables.colorText` 为 `#0e0e0e`（无 cookie）与 `#ffffff`（`mode=dark`）。**1/1 通过**。锚点 `embedded.billing.tsx:63`（`appearance`）与 `:65`（`colorText`）。
- **Settings 的 Agents tab**：新写 jsdom 测试，mock `useUser` 与 `useVariables`，断言 `tier.public_api=true` 时出现 `Agents / Dev`、为 `false` 时不出现。**2/2 通过**。锚点 `settings.component.tsx:91`。副作用：`loadProfile()` 会 `await fetch('/user/personal')`，探针里未 mock 该 fetch 会抛 `Unhandled Rejection`（不影响判定，但正式测试必须提供返回 `{json: async () => ({})}` 的 fetch）。
- **渠道白名单**：`allowed.channels.ts`（当时 `:12-20`，现 `:15-21`）现为 7 项（含 `tiktok-business`）；`channel-add-entries.test.tsx` 已穷举 7 项且正确。**2026-12-11 更新**：按产品方要求隐藏 YouTube 与 LinkedIn 后为 5 项；`channel-add-entries.test.tsx` 已改为穷举 5 项并断言两者不出现。
