# 02: 留存升级前的旧库与在途任务样本

**What to build:** 维护者可在隔离环境恢复指定 main 的代表性数据，并重现升级前一条排期及其平台状态，供候选版本做同输入比较。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [核对 Azure 媒体与在途发布从草稿到通知的行为](../../postiz-v2.26.1-wayfinder/issues/05-publishing.md#answer) · [确定候选版本的回归证据与放行条件](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)

- [ ] 在 `main@8ee3daf4` 记录完整 SHA、PostgreSQL 版本、代表性表行数、原列与主键摘要、现有索引及日历、媒体、通知的查询结果。使用可隔离重放的合成或脱敏数据。
- [ ] 保留可区分组织的旧渠道、YouTube 待选、Meta 旧权限、Azure 成片、草稿、循环排期与通知样本。记录媒体 ID、摘要和引用关系，注明样本来源及覆盖范围。
- [ ] 保存睡眠、预下载、已交接、等待平台、待复核等在途场景的历史或可复用既有 fixture，记录 workflow ID、发生次、平台受理次数和已取得的媒体或发布 ID。
- [ ] 在隔离环境试恢复并核对样本清单、查询与一条任务的历史状态。记录恢复方式及证据位置，使后续镜像和回放票可使用同一批数据。
