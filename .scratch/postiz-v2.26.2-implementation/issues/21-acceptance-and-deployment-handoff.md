# 21: Hand off code acceptance and deployment readiness

**What to build:** Give external acceptance owners and deployment operators a Chinese-language handoff that identifies the tested release, explains whether the standard deployment is sufficient, and tells them which observations still require live accounts.

**Blocked by:** [19 Run local code acceptance on the delivery SHA](19-delivery-sha-local-acceptance.md), [20 Rehearse startup against a populated pre-upgrade database](20-populated-database-upgrade.md)

**Status:** resolved

- [x] Write the external acceptance report in Chinese. Identify the implementation branch and exact delivery SHA, state the local code-acceptance result, explain remaining skips and their reasons, and link the preservation contract, security matrix, replay results and raw logs.
- [x] State the database-upgrade result separately in Chinese. Answer explicitly whether ordinary db push succeeded and whether `k8s/publish-and-deploy.sh --deploy` is sufficient. Include the starting version and data, the command, both sync results where reached, the before-and-after checks and whether the application started.
- [x] If the standard workflow is sufficient, state in the handoff that no extra operator action is required. If ordinary db push failed or another operator step is necessary, deliver a separate Chinese-language `deployment.md` alongside the handoff after coding and link to it.
- [x] In that guide, specify affected versions and data, the failed step and exact error where applicable, backup and preflight checks, command order around deployment, expected output, stop conditions and recovery steps. Rehearse from the same local pre-upgrade state. Record the original failure, db push retry, data checks and startup outcome. Mark an unverified remedy as an open deployment issue.
- [x] List outstanding real Meta authorization, viewer-visible AI Disclosure and Location on Facebook or Instagram Stories, and actual pixel receipt separately from required local checks. Any separate external acceptance checklist is also in Chinese and identifies the accounts, steps, observations and evidence needed.
- [x] Keep commands, SHAs and raw logs verbatim. Write their interpretation and operator instructions in Chinese. Base the handoff on local evidence without accessing production or performing a deployment.

[Parent specification](../spec.md)

## 最终交付记录

交付提交 `1f22c5647ccb5f69d9366bdf8aecc239bbb431b5` 已通过全部本地代码验收及存量数据库升级演练。标准部署命令已足够，单独编写部署指南和演练补救步骤的条件未触发。真实平台授权、内容展示及事件接收已列入待外部验收清单。[中文验收与部署交接](../handoff.md)

## 上一版本交付记录

已交付[中文验收与部署交接](../evidence/21/b51bf471c/handoff.md)。双亲合并提交 `b51bf471c640a2660c6760170c93b14a64b2e0fa` 通过本地代码验收及存量数据库演练。本次升级沿用标准部署命令即可，单独部署指南及补救演练的条件未触发。使用真实测试账号的待验事项已列入交接。

## 最终代码审查

工程规范六项和规格符合性六项均已有逐项处置和可复验的本地证据。[工程规范报告](../review/standards.md) · [规格符合性报告](../review/spec.md)
