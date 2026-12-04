# 18: 最终候选完整回归、镜像与旧库演练

**What to build:** 维护者能从同一干净交付修订完成本地回归，并用同一候选镜像验证旧库启动、媒体保留与服务重启。

**Blocked by:** [16 生成最终双亲合并提交与双向差异报告](16-final-merge-and-diffs.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [验证能同时保留定制与官方版本历史的合并方法](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md#answer) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [ ] 从最终 SHA 的干净检出在根目录运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、连接隔离 PostgreSQL 的 `pnpm test`、`pnpm test:replay` 和 `pnpm build`。记录工具版本、命令、退出码、通过/失败/跳过数及原因。
- [ ] 按当前构建约定从仓库根快照构建本地镜像。记录源码 SHA、架构、image ID、构建来源，核对裁剪后 Azure SDK、Prisma CLI、Client 与引擎可用。
- [ ] 用这份镜像启动由指定 main 留存的代表性旧库，核对同步前后表行数、主键与原列摘要、索引有效性、DDL 锁与写入等待、日历、媒体和通知查询。解释旧表删 10 建 5 个索引、两个可空字段和三张自动化表与实际结果的对应关系。
- [ ] 同一镜像重启后旧媒体可读取且引用有效。确认同步成功后 nginx、前端、API、orchestrator、HTTP 就绪和 worker 消费均可用，在隔离的同步失败场景中应用停止启动。留存日志与镜像标识。
