# Postiz v2.26.2 验收与部署交接

**后续本地修复已合入 `integration/postiz-v2.26.2`，产品提交为 `c297895ff`。** 两项独立复核的开放项均为 0。下文保留原交付 `1f22c5647` 的部署及数据库演练记录。[最新修复与验收结果](review/followup.md)

**本地代码验收通过，存量数据库升级通过。** 发布使用 `delivery/postiz-v2.26.2` 上的双亲合并提交 **`1f22c5647ccb5f69d9366bdf8aecc239bbb431b5`**。对于本次从分叉主线升级的数据库，标准命令 `k8s/publish-and-deploy.sh --deploy` 已足够，无需额外迁移或回填。本次只做了本地验收，未推送镜像或执行集群部署。

实现及验收资料位于 `integration/postiz-v2.26.2`。交付提交的第一父提交是分叉主线 `0969bbe39ae9e44006f6eda49e686527a5aa81c0`，第二父提交是上游 v2.26.2 `4a398a461488914be4322df19af1d489c8c40d9f`。规格符合性审查的 6/6 项发现和工程规范审查的 6/6 项发现均经独立复核关闭。[交付提交与复核记录](evidence/18/delivery-receipt.md) · [规格符合性](review/spec.md) · [工程规范](review/standards.md)

## 本地代码验收

**根测试 1,384/1,384 通过，覆盖 140 个文件，0 失败、0 跳过。** 本轮 29 份命令记录的退出码均为 0，所有必测场景均已执行。宿主机为 Node 22.22.3、pnpm 10.6.1。断网 Linux 容器按项目声明的 Node 22.23.4 验证运行时依赖。本地 PostgreSQL、Redis、Temporal 和 Chromium 使用合成商户与第三方服务替身。[命令与原始日志索引](evidence/19/summary.md) · [根测试命令](evidence/19/root-tests.command) · [根测试控制台](evidence/19/root-tests.log) · [Linux 容器日志](evidence/19/linux-pixels.log)

| 验收项 | 结果与证据 |
| --- | --- |
| 历史用例 | 分叉主线原有 1,163 项通过、76 项因数据库、浏览器、Temporal、SAU 或大文件测试开关而跳过。本轮保留原名的 1,148 项、改名的 15 项、原跳过的 76 项及新增的 145 项全部通过。上一候选版本通过的 1,380 项全部继续通过。本轮新增 4 项覆盖带格式的回复搜索、两页设计稿导出、领取评价邀请时退出及结账事件归因。[逐例对照及原跳过原因](evidence/19/case-comparison.tsv) · [改名对照](evidence/19/renamed-cases.tsv) · [与上一候选逐例对照](evidence/19/previous-delivery-comparison.tsv) |
| 构建与运行时 | 冻结依赖安装、Prisma Client 生成、三个应用的类型检查及生产构建、根目录 lint 均通过。运行时契约通过 43/43 项，含基线 41 项，缓存层通过 61/61 项。容器加载了 Azure SDK、Prisma CLI、Client 和两个引擎。[安装](evidence/19/install.log) · [Prisma](evidence/19/prisma.log) · [类型](evidence/19/typecheck.log) · [Lint](evidence/19/lint.log) · [构建](evidence/19/build.log) · [运行时](evidence/19/runtime.log) · [缓存层](evidence/19/cache-contract.log) |
| 安全与回放 | 安全矩阵 10/10 行通过，包括 16 项策略与渠道检查、6 项真实 Chromium 检查，以及前版九项修复的 15 项断言。`pnpm test:replay` 在交付提交上通过 16/16 份历史工作流和 5/5 份补充回执历史，涵盖等待、预下载、桌面交接、平台与审核轮询。[安全矩阵](security-acceptance-matrix.md#delivery-1f22c5647) · [策略与渠道日志](evidence/19/security/v2262.log) · [Chromium 日志](evidence/19/security/browser.log) · [前版断言](evidence/19/security/legacy.log) · [回放结果](evidence/19/replay-result.md) · [逐份回放控制台](evidence/19/replay.log) |
| 商户操作与审查修复 | 13 项既有流程均有本地执行记录。两种工作流在改期后的旧截止时间均未提交，到新时间各提交一次。双页设计稿仅关联实际导出页的额度，搜索可匹配跨标签的回复，编辑后可返回后续页，用户退出后不会被并发领取评价邀请。七渠道重连、双组织的 Connect Link 归属与配额、团队邀请、历史媒体和首付归因均有回归记录。[保留契约](../../docs/preservation-contract.md) · [13 项执行结果](evidence/19/preservation.md) · [定时器](evidence/19/review-timers.log) · [审查回归](evidence/19/review-regressions.log) · [Connect Link](evidence/19/review-connect-link.log) · [商户 HTTP](evidence/19/merchant-http.log) |

## 存量数据库升级

起点为第一父提交的分叉版 schema。在隔离的 PostgreSQL 17.12 中，19 张表预置 61 行数据，覆盖两个组织、3 个用户、3 笔额度记录、9 个渠道、14 条帖子、5 条浏览器工作流记录，以及 6 个分叉自定义模型。[版本与输入](evidence/20/1f22c5647/provenance.txt) · [起始快照](evidence/20/1f22c5647/pre.dump) · [商户数据清单](evidence/20/1f22c5647/before-merchant-inventory.tsv)

| 检查 | 交付提交上的观察 |
| --- | --- |
| 首次普通同步 | 在仓库根目录关闭标准输入，执行启动入口使用的 `pnpm run prisma-db-push`，128 ms 完成同步，退出码 0。旧用户的 `reviewAskCount` 均为 0，`reviewAskedAt`、`reviewClickedAt`、`reviewOptOutAt`、`reviewBannerClosedAt` 均为 NULL。旧额度的 `mediaId`、`source` 和旧帖子的 `publishedAt` 均为 NULL。8 项离线默认值断言全部通过。[首次输出](evidence/20/1f22c5647/first-push.log) · [逐行取值](evidence/20/1f22c5647/after-defaults.log) · [离线断言](evidence/20/1f22c5647/offline-defaults.log) |
| 再次同步与数据保全 | 相同命令再次退出 0，输出 `The database is already in sync with the Prisma schema.`。两次同步后，61 行的全部原始字段一致。列数从 1,181 增至 1,189，97 张表、310 个索引、164 个约束（含 70 个外键）核对相符。[第二次输出](evidence/20/1f22c5647/second-push.log) · [升级前](evidence/20/1f22c5647/before-rows.tsv) · [首次后](evidence/20/1f22c5647/after-rows.tsv) · [再次同步后](evidence/20/1f22c5647/repeated-rows.tsv) · [结构与行值校验](evidence/20/1f22c5647/result.txt) |
| 应用启动 | 交付版本的启动入口完成自己的 schema 同步，编译后的后端连接本地 Temporal。`GET /` 返回 200，两个历史 API key 请求 `GET /public/v1/me` 均返回 200，分别识别原组织 Acme Retail 和 Beta Studio。[启动日志](evidence/20/1f22c5647/startup.log) · [HTTP 响应](evidence/20/1f22c5647/http.log) |
| 权限失败时的启动 | 对单独恢复的初始副本使用只读角色，得到 `must be owner of table Credits`。入口以 1 退出，应用未启动，端口拒绝连接。该副本保留全部 61 行，新增列为零。[原始错误](evidence/20/1f22c5647/failed-startup.log) · [退出码](evidence/20/1f22c5647/failed-startup.exit) · [监听检查](evidence/20/1f22c5647/failed-http.log) · [列计数](evidence/20/1f22c5647/failure-added-column-count.txt) |

**部署结论。** 沿用现有具备表结构修改权限的数据库角色，普通 db push 成功。标准命令 `k8s/publish-and-deploy.sh --deploy` 会在应用启动前自动完成同步，运维无需另行执行数据库操作。[发布说明](../../k8s/README.md) · [演练步骤](rehearsals/20/README.md)

## 待外部验收

以下观察需真实测试账号。本地已验证请求内容、模拟接收结果和失败处理。验收人应记录测试提交、平台、账号角色和时间，保存脱敏截图或回执。

| 项目 | 所需账号与操作 | 要记录的观察 |
| --- | --- | --- |
| Meta 真实授权 | 用可管理测试 Facebook Page 和关联 Instagram 专业账号的 Meta 用户，从测试商户发起授权，选择主页，再重连同一渠道。 | 保存授权及选择结果，核对回调返回发起方组织、正确的主页和渠道身份，重连后渠道仍为同一条。 |
| AI Disclosure、Location 与协作者 | 准备可发布的测试主页、Instagram 专业账号、地点 Page ID 和独立观看账号。在 Facebook、Instagram 的常规帖子及 Stories 上分别测试支持的设置。如添加协作者，用协作者测试账号接受邀请。 | 从观看者端记录实际 AI 标识、地点名称或链接，以及接受后的署名。分平台、分内容类型保存内容 ID 与截图。若选项不可用或展示缺失，记录实际现象。 |
| 像素与首付归因 | 用测试商户触发约定事件和一笔测试模式的首次正额付款。使用有查看权限的 Meta、X、LinkedIn 事件账号，如配置了 LeadJourney，也使用其测试接收账号。 | 在各已配置接收端核对事件 ID、时间、次数和适用金额，核对 LeadJourney 的 WonClient 转化，保存接收端回执。 |
