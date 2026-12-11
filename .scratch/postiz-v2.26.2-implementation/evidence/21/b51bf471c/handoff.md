# Postiz v2.26.2 验收与部署交接

历史交接记录，仅适用于 b51bf471c640a2660c6760170c93b14a64b2e0fa。该版本保存在 `archive/postiz-v2.26.2-b51bf471c-delivery`，原交接保存在 `archive/postiz-v2.26.2-b51bf471c-handoff`。

**本地代码验收通过，存量数据库升级通过。** 本次升级沿用仓库根目录的 `k8s/publish-and-deploy.sh --deploy` 即可，无需额外的运维操作。此结论来自本地演练。本次未推送 ACR 镜像、执行集群部署或访问生产数据库。下文列出的外部平台观察留待有测试账号的验收人完成。

当时的实现与证据分支为 `integration/postiz-v2.26.2`。该次交付使用 `delivery/postiz-v2.26.2` 指向的已验收双亲合并提交 **`b51bf471c640a2660c6760170c93b14a64b2e0fa`**。第一父提交为分叉主线 `0969bbe39ae9e44006f6eda49e686527a5aa81c0`，第二父提交为上游 v2.26.2 `4a398a461488914be4322df19af1d489c8c40d9f`。集成分支在交付提交之后收录验收证据及交接文档。[合并核验及分支记录](../../18/delivery-receipt-b51bf471c.md)

## 本地代码验收

| 检查 | 最终交付提交上的结果 |
| --- | --- |
| 安装、编译与运行时 | 根目录冻结依赖安装、Prisma Client 6.5.0 生成、`pnpm typecheck`、`pnpm lint`、`pnpm build` 全部通过，涵盖 frontend、backend、orchestrator。宿主机使用 Node 22.22.3、pnpm 10.6.1，安装时出现 Node 版本提示。断网 Linux 容器以项目声明的 Node 22.23.4 加载 Azure Blob SDK、Prisma Client、查询引擎和 schema 引擎。`pnpm test:runtime-contract` 通过 43/43 项（基线 41 项加新增 2 项），缓存层检查 61/61 项通过。[安装](../../19-b51bf471c/install.log) · [Prisma](../../19-b51bf471c/prisma.log) · [类型](../../19-b51bf471c/typecheck.log) · [Lint](../../19-b51bf471c/lint.log) · [构建](../../19-b51bf471c/build.log) · [运行时](../../19-b51bf471c/runtime.log) · [缓存层](../../19-b51bf471c/cache-contract.log) · [Linux 原始日志](../../19-b51bf471c/linux-pixels.log) |
| 根测试及历史用例 | 140 个文件，1,380/1,380 通过，0 项失败、0 项跳过，必测场景全部执行。第一父提交的 1,239 项中，原先通过的 1,163 项有 1,148 项同名通过、15 项改名后通过。原先跳过的 76 项涉及数据库、浏览器、Temporal、SAU 或大文件测试开关，本次也全部通过。另有 141 项新增用例通过。第一次候选提交 `56d991bbf27a48d92aa39aa1fd6b8222ea6f835b` 有 11 项失败（1 项 Azure 头像、10 项浏览器发布），修正测试数据和角色后这 11 项通过，原通过的 1,369 项继续通过。[最终根测试命令](../../19-b51bf471c/root-tests.command) · [最终原始日志](../../19-b51bf471c/root-tests.log) · [逐例对照和历史跳过原因](../../19-b51bf471c/case-comparison.tsv) · [15 项改名映射](../../19-b51bf471c/renamed-cases.tsv) · [首轮原始日志](../../19-56d991bbf/root-tests.log) |
| 安全与工作流 | 安全矩阵 10/10 行通过，含 16 项策略与渠道断言、6 项本地 Chromium 断言（覆盖第 4、5 行），以及前版九项修复的 15/15 项断言。`pnpm test:replay` 通过 16/16 份历史工作流及 5/5 份回执历史，涵盖等待、准备、交接、平台轮询与审核轮询。[安全矩阵](../../../security-acceptance-matrix.md#delivery-b51bf471c) · [策略与渠道](../../19-b51bf471c/security/v2262.log) · [Chromium](../../19-b51bf471c/security/browser.log) · [前版断言](../../19-b51bf471c/security/legacy.log) · [回放日志](../../19-b51bf471c/replay.log) |
| 商户操作 | 13 项既有商户流程均有本地执行记录。其中 11 项覆盖契约约定的行为，Instagram 展示与 LeadJourney 归因两项仍各有外部观察待确认。两个组织验证了登录与邀请、七个渠道重连、Connect Link 归属与名额竞争、日历搜索和编辑返回。生成的媒体可解码、消费归属正确、普通上传扣费为零。改期后的工作流只在新时间提交，历史帖保留回执。已验证首笔正额付款归因、摘要去重、可选 MCP 启动失败后的上传与排期，以及像素脚本在配置、停用和下载失败时的 HTTP 响应。第三方认证、存储及投递使用本地替身。[13 项保留契约](../../../../../docs/preservation-contract.md) · [各项执行结果](../../19-b51bf471c/preservation.md) · [双标签页与邀请](../../19-b51bf471c/rehearsal-07.log) · [角色和团队](../../19-b51bf471c/rehearsal-08.log) · [历史媒体与草稿](../../19-b51bf471c/rehearsal-13.log) · [SAU 全套执行](../../19-b51bf471c/sau-all.log) · [商户 HTTP](../../19-b51bf471c/merchant-http.log) · [验收报告与原始日志索引](../../19-b51bf471c/summary.md) |

## 存量数据库与部署

演练从第一父提交的分叉版 Prisma schema 建库，使用隔离的 PostgreSQL 17.12。19 张表中预置了 61 行数据，包括两个组织、3 个用户、3 笔额度记录、9 个渠道、14 条帖子和 5 条浏览器工作流记录，涵盖已交接与待审核任务，以及 6 个分叉自定义模型。[版本与输入](../../20/b51bf471c/provenance.txt) · [初始数据库快照](../../20/b51bf471c/pre.dump) · [商户数据清单](../../20/b51bf471c/before-merchant-inventory.tsv)

| 检查 | 观察结果 |
| --- | --- |
| 首次同步 | 关闭标准输入，在仓库根目录运行启动入口使用的 `pnpm run prisma-db-push`，退出码 0，136 ms 后 schema 同步完成。共新增 8 列。3 个旧用户的 `reviewAskCount` 均为 0，`reviewAskedAt`、`reviewClickedAt`、`reviewOptOutAt`、`reviewBannerClosedAt` 均为 NULL。旧额度记录的 `mediaId`、`source` 及旧帖子的 `publishedAt` 均为 NULL。默认值离线测试 8/8 通过。[首次输出](../../20/b51bf471c/first-push.log) · [退出码](../../20/b51bf471c/first-push.exit) · [逐行默认值](../../20/b51bf471c/after-defaults.log) · [离线测试](../../20/b51bf471c/offline-defaults.log) |
| 第二次同步与数据核对 | 再次运行同一命令，退出码 0，输出 `The database is already in sync with the Prisma schema.`。两次同步后，61 行的所有原始列值均与升级前一致。列数从 1,181 增至 1,189。97 张表、310 个索引、164 个约束（含 70 个外键）核对相符。[第二次输出](../../20/b51bf471c/second-push.log) · [退出码](../../20/b51bf471c/second-push.exit) · [升级前行值](../../20/b51bf471c/before-rows.tsv) · [首次后行值](../../20/b51bf471c/after-rows.tsv) · [再次同步后行值](../../20/b51bf471c/repeated-rows.tsv) · [结构与数据摘要](../../20/b51bf471c/result.txt) |
| 应用启动 | 交付版本的启动入口自行完成同步、启动编译后的后端并连接本地 Temporal。健康探针 `GET /` 返回 200，两个组织各自的历史 API key 访问 `GET /public/v1/me` 均返回 200 和各自原有的组织身份。[启动日志](../../20/b51bf471c/startup.log) · [HTTP 响应](../../20/b51bf471c/http.log) |
| 权限失败时的启动 | 在单独恢复的升级前副本上，以只读角色执行同一启动入口，PostgreSQL 返回 `must be owner of table Credits`，入口以 1 退出。后端启动标记未出现，端口拒绝连接。该副本保留全部 61 行，新增列为 0。[错误原文](../../20/b51bf471c/failed-startup.log) · [退出码](../../20/b51bf471c/failed-startup.exit) · [启动与监听检查](../../20/b51bf471c/failed-http.log) · [新增列计数](../../20/b51bf471c/failure-added-column-count.txt) |

**部署结论。** 对上述升级起点，普通 db push 成功。使用现有具备表结构修改权限的部署角色，标准命令 `k8s/publish-and-deploy.sh --deploy` 已足够，启动入口会自动同步数据库。无需手工迁移、回填或另行执行 db push。[现行发布说明](../../../../../k8s/README.md) · [可复现的本地演练](../../../rehearsals/20/README.md)

## 待外部验收

以下项目需要真实测试账号。本地已核对发出的请求和模拟接收结果，第三方平台上的实际观察仍待记录。请在外部验收记录中注明已验收 SHA、平台、账号角色、时间和实际结果，截图遮盖令牌及个人资料。

| 待确认事项 | 账号与操作 | 预期观察及留证 |
| --- | --- | --- |
| Meta 真实授权 | 用有测试 Facebook Page 和关联 Instagram 专业账号管理权限的 Meta 用户，从测试商户发起授权，在平台同意授权、选择目标主页，再对同一渠道重连。 | 回到发起方组织，列出正确主页／账号，重连后仍为同一渠道。保留同意页、选择结果和渠道状态截图，记下测试主页 ID。 |
| Facebook／Instagram 的 AI Disclosure、Location 与协作者 | 准备可发布测试内容的主页及 Instagram 专业账号、地点 Page ID 和独立观看账号。协作者场景另需可接受邀请的测试账号。在两平台按支持的发布入口填写 AI Disclosure 和 Location，发布测试内容，分别观察常规帖子和 Stories，记录各入口实际提供的选项。若设置了协作者，由对方接受。 | 以观看者身份记录 AI 标识、地点名称或链接，以及协作者接受后显示的署名。按平台和内容类型保存内容 ID、截图和时间。选项不可用或发布后未展示时如实登记。 |
| 像素与首付归因真实送达 | 使用测试商户及有查看权限的 Meta、X、LinkedIn 事件后台。配置 LeadJourney 时同时使用其测试接收账号。触发约定的测试事件与一笔测试模式的首次正额付款，记录事件 ID、金额及时间。 | 在各已配置接收端找到对应事件，核对时间、金额（如适用）和接收次数。在 LeadJourney 核对这一笔首付的 WonClient 转化，保存平台回执或脱敏截图。 |
