# 试算完整合并并盘点冲突

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-01

## Question

按地图 Notes 已决的合并基线试算一次完整合并，产出可核对的冲突与重叠清单：以内容基线 `v2.26.2@4a398a461488914be4322df19af1d489c8c40d9f`，双亲为真实 `main@f937f05e784846a6dda8c9a5baded21742513adc` 与 `v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`（v2.26.3 已含在 2.26.4 祖先链内）。优先复用上轮验证过的技术：把 main 文件树投影到仅以上一官方版本为父的临时提交再做三方合并（见 [v2.26.1 合并基线票](../../postiz-v2.26.1-wayfinder/issues/03-merge-basis.md) 的方法与记录），或等价的 `git merge-tree --merge-base=v2.26.2` 试算；试算在临时克隆/工作区完成，产物用完即弃，不改产品代码、不动 `main`。

清单须逐路径区分三类：内容冲突、修改/删除冲突、可自动合并但双方都改过的路径（契约变更风险）。另单列：`pnpm-workspace.yaml`/lockfile 在增量中的状态（预期无变更，须核实）、`schema.prisma` 的冲突形态、以及每条路径初步归属的表面票（身份会话 / OAuth 权限 / 发布渠道 / 媒体流 / 前端编辑器）。结果供各表面裁决票分票：无法归入现有表面票的单点冲突，列入地图 fog 候选。

## Answer

试算完成（三种方法冲突集合逐项一致，试算克隆已删、主仓未动）：双方都改过 58 个路径，其中内容冲突 32 个（以 auth 中间件/服务、permissions guard、users/public/no-auth controller、custom.fetch、oauth/organization repository、facebook/instagram provider 与 facebook.dto、posts.service、proxy.ts 及 15 个 locale 译文为头部）、修改/删除冲突 0 个、`CLAUDE.md` 符号链接 vs 普通文件型冲突 1 个（逻辑路径），另 25 个双方改过路径被 Git 自动合并且结果与两版均不同（契约风险最高，含 `posts.repository.ts`、`upload.interface.ts`、`next.config.js` 与自动合入的 `schema.prisma`——其仅叠加 `User.sessionsValidAfter`/`sendInfoEmails` 两列且无文本冲突，语义归 09 票）；`pnpm-lock.yaml`/`pnpm-workspace.yaml`/根 `package.json` 上游零改动核实属实、取定制侧无冲突。初步归属：04 身份会话 8、05 OAuth组织权限 8、06 发布渠道 14、07 媒体流 2、08 前端编辑器 25、09 数据库升级 1，fog 候选 2 项（CLAUDE.md 符号链接去留、icons 注册表）。逐路径清单、复现命令、lockfile 状态与 schema 形态见 [01 试算盘点](../assets/01-trial-merge-inventory.md)。
