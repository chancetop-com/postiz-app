# 试算完整合并并盘点冲突

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-01
Blocked by:

## Question

按地图 Notes 已决的合并基线试算一次完整三方合并，产出可核对的全量 145 个上游路径分类清单：以内容基线 `refs/tags/v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`，双亲为真实 `refs/heads/main@65881861134bee5c27fa083ca3d5f7e568f67709` 与 `refs/tags/v2.31.0@fac8de3eda2c79babfba1e962f0e4730479120e7`（务必使用完整引用 `refs/tags/v2.31.0`，避开同名本地分支 `refs/heads/v2.31.0`）。同时用 `git merge-tree --write-tree --merge-base=refs/tags/v2.26.4`（若本机 git 支持）与一次性 `/tmp/` 临时克隆投影合并做交叉校验；试算克隆用完即删，不碰主仓工作树与 `main`，不执行 `git push`。

清单须逐路径区分四类：内容冲突、修改/删除冲突、类型/符号链接冲突（如 `CLAUDE.md` 软链 vs 普通文件）、以及 Git 自动合并但结果 blob 异于双亲的路径（隐性契约风险最高）；另单列 56 个（以实测为准）仅上游改动/新增的路径。须专项检查：`package.json`、`pnpm-lock.yaml`、`schema.prisma`、`Dockerfile.dev` 与 `k8s/Dockerfile`（Node `22.23.4 → 22.24.0`）、`apps/orchestrator/*`、`.env.example`、`apps/backend/src/main.ts` 与 `v2.26.4` 之后私信/评论提交触及的交集路径，并标出每个交集路径的初步表面票归属（[裁决身份登录、会话、删号链接与组织权限](04-identity-session-deletion-org.md) / [裁决渠道授权、重新授权提示、Webhook 与私信/评论兼容](05-channels-reconnect-webhooks-inbox.md) / [裁决发帖排程、Temporal v1.1.3 工作流与社交渠道 Provider](06-publishing-workflow-v113-providers.md) / [裁决媒体存储、上传校验、视频裁剪与链接预览卡片](07-media-uploads-clipping-link-previews.md) / [裁决 Copilot / MCP 工具、计费界面与本地化文档](08-copilot-mcp-billing-locales.md) / [裁决数据库升级、Node 22.24.0 依赖与构建运行环境](09-database-node2224-runtime.md)）与 fog 候选。

## Answer

试算完成（三种方法冲突集合与 90 条非冲突路径完全一致，`/tmp/postiz-v2310-trial-*` 临时克隆已删除，主仓未动）：上游 `refs/tags/v2.26.4..refs/tags/v2.31.0` 共 **145** 个路径（修改 129、新增 16、删除 0），其中双方交集 **89** 个（**39** 个在 `efbd81489` 后仍被 4 个定制提交触及），仅上游 **56** 个；交集分类为：内容冲突（`UU`）**54** 个（含 39 个代码/配置/Schema/锁文件 + 15 个 `translation.json`；`schema.prisma`、`main.ts`、`post.activity.ts`、`i18n.lock`、`posts.{repository,service}.ts`、`media.{repository,service}.ts`、`integrations.controller.ts`、`integration.service.ts`、`public.controller.ts`、`auth.{middleware,service}.ts`、`r2.uploader.ts` 等均升级为真实内容冲突）、修改/删除冲突 **0** 个、类型/符号链接冲突 **1** 个逻辑路径（`CLAUDE.md` `120000` 软链 vs 普通文件，含 `DU` 影子路径）、自动合并但结果 blob 异于双亲 **34** 个（含 `package.json`、`pnpm-lock.yaml`、`.env.example`、`Dockerfile.dev`、`locales/ka_ge/translation.json`、`apps/orchestrator/src/workflows/index.ts`）。专项发现：`package.json:297` `volta.node` 与 `k8s/Dockerfile:3` 及多处 `k8s/tests/*` 仍滞留 `22.23.4`（其中 `k8s/tests/cache-layers.test.sh:66` 硬写 `22.23.4 -> 22.24.0` 替换）；`AGENTS.md:26-27` 须并入上游 4 条 GAdvisory 规则；`apps/backend/src/cors.config.ts` 须与 `main.ts` `trustedOrigins()` 联合核对；`Post.note` 与 `BrowserPostOccurrence.note` 同名不同表。全部 145 路径已归入六张表面票（04: 22、05: 15、06: 28、07: 25、08: 48、09: 7）。详见 [01 试算盘点](../assets/01-trial-merge-inventory.md)。
