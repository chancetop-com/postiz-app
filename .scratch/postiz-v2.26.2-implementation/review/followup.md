# v2.26.2 修复复核与本地验收

本轮核对的产品提交为 `c297895ffd87c95d4669d9f0b10a6b1eeded33b2`，位于本地 `integration/postiz-v2.26.2`。对照版本为原交付 `1f22c5647` 和上游标签 v2.26.2（`4a398a461`）。规格符合性与工程规范由两位复核者独立审查，最终开放项各为 **0**。

## 原交付与修复后的实测结果

独立测试在原交付和修复提交上执行了相同的 12 组检查。原交付通过 1 组，修复提交通过 12 组。另有 3 项针对 HTTP 406 的界面重试检查，最终全部通过。

| 场景 | 修复提交的观察 |
| --- | --- |
| 定时与改期 | 每日重复帖到期读取晚 1 毫秒仍放行当次发布。一次性排期、提前、推迟和撤销等对照行为通过。历史回放通过 16 份工作流历史及 5 份补充历史。[工作流到期确认](../../../apps/orchestrator/src/workflows/post-workflows/wait-for-publish-date.ts#L34) · [延迟读取用例](../../../tests/temporal-continuity.test.ts#L63) |
| 日历搜索 | 改期后的回复按主帖新日期命中。48 个帖串按 20、20、8 翻页，同串回复分处扫描边界时仅返回一个主帖。从搜索结果完成 SAU 审核后可刷新并继续编辑。搜索与额度历史在 HTTP 500 或断网时显示错误，重试恢复。[数据库查询](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L673) · [改期与分页回归](../../../tests/calendar-thread-search.test.ts#L190) |
| 生成媒体与积分 | MCP 生图、HTTP 生图和同步视频在积分关联写入失败后，分别用有键和无键请求重试。六种组合各留下一份素材和一笔已关联积分。异步视频用掉最后一笔积分后，连续五次写入失败仍能恢复原任务，只生成一次、上传一次、扣费一次。[生成失败回归](../../../tests/generated-media-credits.test.ts#L270) · [生成积分标识](../../../libraries/nestjs-libraries/src/database/prisma/subscriptions/generation-credit.ts#L1) |
| HTTP 406 界面重试 | 图片生成、视频资格检查和视频生成各触发一次 406。三种情况下均保留表单并允许重试，成功后只附加一份素材。两个已发出的生成请求沿用同一幂等键。[图片对话框](../../../apps/frontend/src/components/launches/ai.image.tsx) · [视频对话框](../../../apps/frontend/src/components/launches/ai.video.tsx) · [请求处理](../../../libraries/helpers/src/utils/custom.fetch.func.ts) |

## 上游依赖补丁

核对 5 个包、6 条主版本线及其 39 条相关引用。五条旧版本线已升级。既有的 ws 8.x 满足上游修复要求。[依赖策略断言](../../../tests/security/policies.test.ts#L145)

| 依赖 | 原交付 | 修复提交 | 核对的引用数 |
| --- | --- | --- | ---: |
| cross-spawn | 7.0.6 | 7.1.2 | 10 |
| dompurify | 3.4.17 | 3.5.1 | 2 |
| follow-redirects | 1.16.1 | 1.16.3 | 1 |
| node-forge | 1.4.0 | 1.4.4 | 1 |
| ws 7.x | 7.5.13 | 7.5.14 | 7 |
| ws 8.x | 8.23.2 | 8.23.2 | 18 |

## 验收范围

**根测试 1,398/1,398 通过，覆盖 141/141 个文件，0 失败、0 跳过，耗时 434.93 秒。** 与原交付相比，1,383 项保留原名，15 个新名称中包含将原有并发用例拆分为两种胜出顺序的两项。11 份直接受影响的测试文件单独执行也通过 80/80 项。根测试回执 `root-c297895ff.json` 的 SHA-256 为 `fb67d0f1975d8ed4bb1ad23982df7ed0057222d858d4e7297fe2cfc8acbf1191`。

三个应用的类型检查与生产构建通过，仓库 lint 报告 0 个错误、694 个警告。运行时契约 43/43、缓存契约 61/61 通过。安全套件通过 16 项策略与渠道检查、16 项前版回归、6 项 Chromium 检查。商户流程、编译产物 HTTP 检查和断网 Linux 容器验证均通过。本轮修复未修改 Prisma schema，原有数据库升级演练对应 `1f22c5647`。[原交付演练](../handoff.md#存量数据库升级)

控制台、选页批次与 Connect Link 共用渠道凭据保存逻辑，授权状态由服务交给仓库写入 Redis。对于镜像自带 nginx 之前另设 Ingress 或负载均衡器的环境，`POSTIZ_TRUSTED_PROXIES` 应填写实际代理跳点的专用 IP 或 CIDR，以便按客户端地址计入公开接口配额。[渠道凭据保存](../../../libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts#L246) · [授权状态保存](../../../libraries/nestjs-libraries/src/database/prisma/integrations/connect.link.repository.ts#L61) · [代理配置](../../../k8s/README.md#ingress-client-addresses)

搜索与计费实测使用隔离的本地 PostgreSQL，生成及存储服务使用测试替身。定时边界使用确定性时钟，界面故障使用真实 React 组件与模拟 HTTP 响应。真实 Meta 授权、平台端内容展示和营销接收端归因仍待外部账号验收。本轮交付范围为本地分支。[外部验收清单](../handoff.md#待外部验收)
