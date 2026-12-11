# 审查回归的本地入口

代码提交 `1e107ba2d0a15d6f1c4c3be855384a6363f21169`；最终测试提交 `3aa4e3fd168452b400ef3874ff98ea846856571d`。环境使用隔离的 PostgreSQL 17、Redis、Temporal 开发服务及本地 Chrome。两个浏览器权限场景只使用合成组织，供应商、付款与存储服务由本机替身处理。

从仓库根目录执行以下命令。数据库已在该版本 schema 上初始化。各环境变量均指向本机测试专用服务。

```sh
export DATABASE_URL='postgresql://postiz:synthetic-local@127.0.0.1:55522/postiz_review'
export BROWSER_CHANNEL_TEST_DATABASE_URL="$DATABASE_URL"
export BROWSER_TRACER_TEMPORAL='127.0.0.1:57522'
export CALENDAR_SEARCH_TEST_DATABASE_URL="$DATABASE_URL"
export AZURE_CONFIRM_TEST_DATABASE_URL="$DATABASE_URL"
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export CALENDAR_SEARCH_TEST_CHROMIUM="$CHROME_PATH"
export AZURE_UPLOAD_TEST_CHROMIUM="$CHROME_PATH"
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/calendar-thread-search.test.ts tests/designer-azure-credits.test.ts tests/digest-review-invitations.test.ts tests/first-payment-attribution.test.ts tests/checkout-pixels.test.tsx tests/channel-authorization-storage.test.ts tests/channel-public-connect-link.test.ts tests/channel-credentials.test.ts tests/channel-multistep-selection.test.tsx tests/channel-connect-callback.test.tsx
pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/browser-publishing-http.test.ts -t 'publishes once at the new time'
TICKET05_DATABASE_URL="$DATABASE_URL" REDIS_URL=redis://127.0.0.1:56522 pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/connect-link-page-batch.test.ts
CREDIT_USAGE_TEST_DATABASE_URL="$DATABASE_URL" pnpm exec vitest run --maxWorkers=1 --reporter=verbose tests/organization-credit-usage.test.ts
pnpm test:replay
pnpm typecheck
```

功能回归 136/136，两个工作流版本 2/2，链接批次 13/13，额度面板 2/2。计时器命令的名称过滤器排除了同一文件里 32 条其他场景。回放通过 16/16 份历史及 5/5 份回执；详细 JSON 只在 `tests/replay/results/` 生成。三项应用类型检查均成功。日志保留了宿主 Node 22.22.3 与项目声明 22.23.4 的版本提示。[功能回归](regressions.log) · [计时器](timer.log) · [链接批次](connect-link.log) · [额度面板](credits-panel.log) · [回放](replay.log) · [类型检查](typecheck.log)

两个提交均以 `bash tests/security/run-release.sh <完整提交> <全新日志目录>` 运行同一组 SHA 隔离验证。原始日志和测试文件校验值在相应目录。[初次修复](../security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/summary.txt) · [验证提交](../security/3aa4e3fd168452b400ef3874ff98ea846856571d/summary.txt)

补充根测试使用清空的进程环境并显式设置合成 JWT、环回前端地址和隔离 DATABASE_URL，执行 `pnpm run test --maxWorkers=2 --reporter=verbose`。1,280 项通过，104 项按各自的浏览器、Temporal、SAU 和其他显式测试开关跳过。第一次未设置 DATABASE_URL，Mastra 存储器使两个测试文件在导入时退出；补齐隔离数据库后根测试以 0 退出。完整开关的交付验收由 19 号任务单独记录。[根测试原始日志](root-smoke.log)
