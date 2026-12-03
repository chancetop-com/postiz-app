# 核实旧库索引和已有渠道权限在升级时如何变化

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: Codex

## Question

v2.26.0 至 v2.26.1 的 Prisma 索引及相关模型发生了哪些影响旧库的变化？哪些是数据库同步时生效，哪些是后续请求触发的 Meta 渠道权限回填？请从官方版本固定源码和 PostgreSQL 或 Prisma 一手资料，归纳触发条件、历史凭证适用边界、普通与并发建索引的写入影响，并指出需用实际部署数据验证的事项。

## Answer

Prisma 6.5.0 对两个官方 schema 的离线比较显示，旧表移除 10 个索引、新建 5 个普通索引，另增两个可空字段和三张自动化表。数据库同步后旧渠道的 `scopes` 为 `NULL`。普通建索引会阻塞目标表写入；预建并发索引能保留读写，但需两次扫描和事务等待，剩余的加列、删索引也有锁开销。[逐表清单与固定版本证据](../assets/upgrade-state.md) · [PostgreSQL 的建索引说明](https://www.postgresql.org/docs/17/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY)

完整启用自动化后，读取组织渠道列表才会异步探测符合条件的 Facebook Page 和经 Facebook 登录的 Instagram 旧令牌，每个渠道至多每 24 小时尝试一次。有效且同应用的令牌能补录原有权限；未授予的可选权限需要重新授权。Instagram 独立登录没有这条探测路径，旧记录可按必需权限显示公开回复，私信需要连接或重连时保存对应授权。[触发条件与三类渠道对照](../assets/upgrade-state.md#历史渠道何时能看到自动化权限)

实施时需在代表性数据库副本核对部署入口、数据库版本、实际索引及其有效状态、统计采样周期、自定义查询计划、长事务和写入等待，并比较升级前后的历史行数与日历、媒体、通知列表结果。渠道验收需分别覆盖三种登录方式、同应用有效令牌、过期或旧应用令牌、待刷新及禁用渠道；核对首次列表、补录后的再加载、重连后公开回复与私信的可用性。实际锁时长、历史令牌授权分布和真实动作执行结果均待测。

独立研究快照为 `research/postiz-v2.26.1-upgrade-state@6f90fb0`，根提交仅含公开依据笔记。[固定快照](https://github.com/chancetop-com/postiz-app/blob/6f90fb0cd22ef1a55f5bae2a3820a1dd7ad56c52/upgrade-state.md)
