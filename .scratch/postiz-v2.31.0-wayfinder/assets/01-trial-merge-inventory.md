# v2.31.0 试算完整合并盘点（票 01）

> 引用歧义警示：本地仓库存在同名分支 `refs/heads/v2.31.0`（指向 `65881861134bee5c27fa083ca3d5f7e568f67709`，与 `refs/heads/main` 相同）。本报告全程使用完整引用 `refs/tags/v2.31.0`（目标提交 `fac8de3eda2c79babfba1e962f0e4730479120e7`）或完整提交哈希。

## 结论摘要

以内容基线 `B=refs/tags/v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`、第一父 `M=refs/heads/main@65881861134bee5c27fa083ca3d5f7e568f67709`、第二父 `U=refs/tags/v2.31.0@fac8de3eda2c79babfba1e962f0e4730479120e7` 执行三方试算结果如下：

| 类别 | 数量 | 口径与核实说明 |
| --- | ---: | --- |
| 上游总改动路径（B→U） | 145 | `--no-renames`（修改 129、新增 16、删除 0；无重命名检测记录；+6567/−721） |
| 双方都改过的路径（交集 B→M ∩ B→U） | 89 | 树条目（mode + OID）比对；其中 39 个路径在 `efbd81489`（v2.26.4 压平）之后仍被 4 个定制提交触及 |
| 　a. 内容冲突（UU） | 54 | 索引三阶齐全（stage 1/2/3，均为 `100644`），含 39 个代码/配置/Schema/锁文件 + 15 个 `translation.json` |
| 　b. 修改/删除冲突 | 0 | B→U 无删除（0 条 D）；B→M 的 18 个删除与 B→U 交集为空；无两阶普通文件冲突 |
| 　c. 类型/符号链接冲突（逻辑路径 1，索引路径 2） | 1 | `CLAUDE.md`：定制侧 `120000` 软链指向 `AGENTS.md`，上游改普通文件（影子路径占额外 1 条 `DU` 索引项） |
| 　d. 自动合并·结果 blob 异于双亲（高契约风险） | 34 | 真实三方合成，合并后 `(mode, OID)` 同时异于 `M` 与 `U`（`auto_merged_eq_upstream = 0`、`auto_merged_eq_fork = 0`） |
| 　e. 自动合并·结果等同上游 | 0 | 无 |
| 　f. 自动合并·结果等同定制 | 0 | 无 |
| 　g. 仅上游改动/新增（onlyU） | 56 | 直接取 `U`；已校验索引 stage 0 与 `U` 完全一致（修改 40 + 新增 16） |
| 仅定制改动（onlyM） | 2810 | 定制存量（B→M 共 2899：新增 2580、修改 300、删除 18、类型变更 1；无重命名） |

关键核实点：

- **三种试算方法完全一致**：① 主仓 `git merge-tree --write-tree --merge-base=refs/tags/v2.26.4 refs/heads/main refs/tags/v2.31.0`（tree `62c9f853473448ddd9818d1140abcd75708d0ebb`）；② 临时克隆内以提交哈希调用的显式 `--merge-base` `merge-tree`（tree `3b8a9d21ff6475f8f70588a0938205c940b8d7b4`）与投影提交 `S` 的 `merge-tree`（tree `08f669030f5f890580654cc158f49591e7fdf08d`）；③ 临时克隆检出 `S` 上的真实 `ort` 合并（`git merge --no-commit --no-ff -s ort`）。三者冲突索引集合（56 条 = 54 `UU` + `CLAUDE.md` `AU` + 影子路径 `DU`、共 165 条 unmerged index entries）经归一化影子后缀后**逐项一致**；`mt1` 与 `mt2` 结果树仅在 54 个内容冲突文件的冲突标记标签上存在差异；全部 90 个非冲突 `B→U` 路径（34 自动合并 + 56 onlyU）在 `mt1` 树与 `ort` 索引 stage 0 间**零差异**。
- **超预期冲突提醒**：与 v2.26.4 不同，本轮 `schema.prisma`、`apps/backend/src/main.ts`、`apps/orchestrator/src/activities/post.activity.ts`、`i18n.lock`、`posts.repository.ts`、`posts.service.ts`、`media.repository.ts`、`media.service.ts`、`integrations.controller.ts`、`integration.service.ts` **均为真实 `UU` 内容冲突**（不再只是自动交织）。
- **`package.json` 与 `pnpm-lock.yaml` 自动合并但藏有隐性 Node 版本分裂**：`pnpm-lock.yaml` 干净合入上游仅新增的 2 个包（`disposable-email-domains-js@2.9.0`、`fakefilter@1.1.1759`，+16/−0）；`package.json` 干净合入 `engines.node: "22.24.0"` 与上述 2 个依赖，但定制侧第 297 行 `volta.node` 仍滞留 `"22.23.4"`，且定制 `k8s/Dockerfile` 与多处 `k8s/tests/*` 不在 B→U 145 路径内，须同步升至 `22.24.0`。
- **临时克隆已清理**：一次性目录 `/tmp/postiz-v2310-trial-1798084922-77609`（以及初次未完成克隆 `/tmp/postiz-v2310-trial-1798084896-77392`）均已 `rm -rf` 删除并复核不存在；主仓 `git status --short` 仅 `?? .scratch/postiz-v2.31.0-wayfinder/`。

## 固定输入与工具版本

| 角色 | 引用 / 对象 |
| --- | --- |
| Git 版本 | `git version 2.50.1 (Apple Git-155)` |
| 内容基线 B | `refs/tags/v2.26.4`（annotated tag `ad6d020ee7182fa63edd406ed7d2dd42183438e2` → commit `2174aebd2a17663f7617c6e84d481e81a67130d0`） |
| 第一父 M（定制冻结） | `refs/heads/main`（commit `65881861134bee5c27fa083ca3d5f7e568f67709`） |
| 第二父 U（上游冻结） | `refs/tags/v2.31.0`（annotated tag `12da913ee708b418f63043d4ea5850cded767225` → commit `fac8de3eda2c79babfba1e962f0e4730479120e7`） |
| 同名本地分支警示 | `refs/heads/v2.31.0` → `65881861134bee5c27fa083ca3d5f7e568f67709`（当前主仓 HEAD 处于 `heads/v2.31.0`） |
| 压平合并提交（v2.26.4） | `efbd81489fdcea9c5f317b5cc17430c5e521ab44`（单父 `f937f05e784846a6dda8c9a5baded21742513adc`） |
| 自然 merge-base(M, U) | `0b554e684483932d394e703208fe21648e7acd6f`（压平所致，不可用于裸 merge） |
| B→U 提交范围 | 105 个提交，含标签 `v2.27.0`、`v2.28.0`、`v2.30.0`、`v2.30.1`、`v2.31.0`（无 `v2.29.x`） |
| 树规模 | B: 1099 路径 / M: 3661 路径 / U: 1115 路径 |
| 投影提交 S（本次生成） | `d3fcce294fa7945c800dd7688b0cd1df09502541`（tree=`M^{tree}`, parent=`B`；`merge-base --all S U` 唯一返回 `B`） |
| 主仓 merge-tree 结果树 | `62c9f853473448ddd9818d1140abcd75708d0ebb`（exit 1） |
| 临时克隆显式基线 merge-tree 树 | `3b8a9d21ff6475f8f70588a0938205c940b8d7b4`（exit 1） |
| 临时克隆投影 S merge-tree 树 | `08f669030f5f890580654cc158f49591e7fdf08d`（exit 1） |

注：已核实 `B` 是 `U` 的祖先（`true`）、不是 `M` 的祖先（`false`）。主仓 `merge-tree --write-tree` 输出树、临时克隆 `mt1`（SHA 调用）、`mt1_ref`（`refs/remotes/origin/main` 调用）及 `mt2`（投影 `S` 调用）四者树哈希不同的唯一原因是冲突标记文本中的父引用标签不同（及 `CLAUDE.md~<suffix>` 影子文件名），非冲突路径树条目完全一致。

v2.26.4 压平提交 `efbd81489` 之后的 4 个定制提交（合计触及 447 个路径，其中 **39 个**落在 B→U 交集内）：

| 短哈希 | 提交说明 | 变更文件数 |
| --- | --- | ---: |
| `bf1bcd623` | fix(ui): shorten collaboration nav label and inset select chevron | 22 |
| `7a9086891` | fix(ui): center channel connection receipts and wrap long results | 2 |
| `1af0ed203` | feat(dm): manage Facebook, Instagram and TikTok messages and refine collaboration previews | 313 |
| `658818611` | feat(comments): manage Facebook, Instagram and TikTok comments and mentions | 218 |

## 复现命令

```sh
# 1) 方法 A：主仓无工作树写入试算（务必用完整引用 refs/tags/v2.31.0）
git -C /Users/chancetio/Desktop/Web/postiz-app merge-tree --write-tree \
  --merge-base=refs/tags/v2.26.4 refs/heads/main refs/tags/v2.31.0
# 预期 exit 1；首行 tree 62c9f853473448ddd9818d1140abcd75708d0ebb；165 条 unmerged 索引项（56 个唯一路径）

# 2) 方法 B/C：一次性 /tmp 克隆 + 投影提交 + 真实 ort 合并交叉校验
repo=/Users/chancetio/Desktop/Web/postiz-app
trial=/tmp/postiz-v2310-trial-$(date +%s)-$$
B=2174aebd2a17663f7617c6e84d481e81a67130d0
M=65881861134bee5c27fa083ca3d5f7e568f67709
U=fac8de3eda2c79babfba1e962f0e4730479120e7
export GIT_AUTHOR_NAME='Wayfinder Trial' GIT_AUTHOR_EMAIL='trial@example.invalid'
export GIT_COMMITTER_NAME='Wayfinder Trial' GIT_COMMITTER_EMAIL='trial@example.invalid'

git clone --no-checkout --shared "$repo" "$trial"
cd "$trial" || exit 1
S=$(git commit-tree "$M^{tree}" -p "$B" -m "Wayfinder temporary base projection")
test "$(git merge-base --all "$S" "$U")" = "$B"
git merge-tree --write-tree --name-only --no-messages --merge-base="$B" "$M" "$U" # exit 1
git merge-tree --write-tree --name-only --no-messages "$S" "$U"                    # exit 1
git -c core.hooksPath=/dev/null -c rerere.enabled=false checkout --detach "$S"
git -c core.hooksPath=/dev/null -c rerere.enabled=false reset --hard "$S"
git -c core.hooksPath=/dev/null -c rerere.enabled=false merge --no-commit --no-ff -s ort "$U" # exit 1
git diff --name-only --diff-filter=U   # 56 个未合并路径（54 UU + CLAUDE.md AU + 影子路径 DU）
git status --porcelain                 # 54 UU + 1 AU + 1 DU + 74 M + 16 A（含 CLAUDE.md~... 影子路径）
cd / && rm -rf "$trial"
```

交叉校验结果：真实 `ort` 合并共打印 `Auto-merging` **88** 行（恰为交集 89 减去 `CLAUDE.md` distinct-types），`CONFLICT` **55** 行（54 content + 1 distinct types）；已暂存干净路径 **90** 条（`74 M + 16 A`），恰等于 `auto_merged_diff_both`（34）+ `onlyU`（56）。

## 专项深度检查

### 1. `package.json` 与 `pnpm-lock.yaml`（自动合并，异于双亲）

- **`package.json`**（B→U +3/−1，B→M +37/−21，Post-v2.26.4: `1af0ed203`）：
  - 上游新增生产依赖：`disposable-email-domains-js: "^2.9.0"`、`fakefilter: "^1.1.1759"`。
  - 上游改动 `engines.node`：`"22.23.4"` → `"22.24.0"`。
  - **隐性不一致**：定制侧在 `package.json:297` 新增了 `"volta": { "node": "22.23.4" }`，不在上游 diff 范围内，自动合并后呈现 `engines.node = "22.24.0"` 而 `volta.node = "22.23.4"`。须在 [09 票](../issues/09-database-node2224-runtime.md) 决定同步升至 `"22.24.0"`。
  - 定制 `scripts`、`@azure/storage-blob`、`eventsource-parser`、`prisma`、`ws`、`overrides`、`vitest` 等均完整保留；`pnpm-workspace.yaml` 三方完全相同（OID `17b02b86c`）。
- **`pnpm-lock.yaml`**（B→U +16/−0，B→M +2991/−1583，Post-v2.26.4: `1af0ed203`）：
  - **无冲突干净合并**：比对 `merged vs M` 恰好仅新增 `disposable-email-domains-js@2.9.0` 与 `fakefilter@1.1.1759` 两个零传递依赖条目（`snapshots` 均为 `{}`），无版本回退或升级，对离线镜像缓存的影响仅需新增这 2 个包。

### 2. `libraries/nestjs-libraries/src/database/prisma/schema.prisma`（内容冲突 `UU`）

- **上游侧（B→U，+2/−0，2 处插入）**：
  - `model Organization`（基线 L22 后）：`autoLinkPreview Boolean @default(false)`
  - `model Post`（基线 L502 后）：`note String?`
- **定制侧（B→M，+1012/−3，Post-v2.26.4: `1af0ed203`, `658818611`）**：在 `model Organization` 对齐并插入 `browserPublicationDeliveries`、`browserPublishing` 与 `directMessageLabels`；新增私信/评论/浏览器发布等大量模型（+1012 行）。
- **冲突形态**：**仅 1 处文本冲突 hunk**，落在 `model Organization` 第 19–28 行附近（定制侧重排 `allowTrial`/`isTrailing`/`shortlink` 列对齐与插入 `browser*` 关联，撞上上游 `autoLinkPreview` 插入行）。`Post.note String?` 与定制 `Post.browser*` 字段相隔上下文干净自动交织，未产生文本冲突。
- **语义提醒**：定制 `BrowserPostOccurrence` 模型内也已有 `note String?`（不同表，无字段名碰撞，但代码检索时需区分）；`autoLinkPreview` 与 `Post.note` 均带默认 `false`/`NULL`，存量库 `prisma db push` 的叠加影响交 [09 票](../issues/09-database-node2224-runtime.md) 裁决。

### 3. Node `22.23.4 → 22.24.0`（`Dockerfile.dev`、`k8s/Dockerfile`、`k8s/tests/*`）

上游 `v2.30.0` 仅修改了 `Dockerfile.dev:1` 与 `package.json:10`。在 `refs/heads/main` 全仓检索 `22.23.4` 与 `NODE_VERSION`（排除 `.scratch/` 历史文档共 374 条命中中的历史日志），非 `.scratch/` 实际锚点如下：

| 路径与行号 | 当前值 / 行为 | 是否在 B→U 145 清单 | 风险说明 |
| --- | --- | --- | --- |
| `Dockerfile.dev:1` | `FROM node:22.23.4-bookworm-slim` → 上游已改 `22.24.0` | 是（自动合并） | 仅上游开发镜像 |
| `package.json:10` | `"engines": { "node": "22.23.4" }` → 上游已改 `22.24.0` | 是（自动合并） | 触发下游断言 |
| `package.json:297` | `"volta": { "node": "22.23.4" }` | 否（仅定制） | 合并后与 `engines.node` 分裂 |
| `k8s/Dockerfile:3` | `ARG NODE_VERSION=22.23.4` | 否（仅定制） | **生产镜像构建基座，不改则不落地 `22.24.0`** |
| `k8s/tests/runtime-contract.test.sh:35` | `assert_contains ... "ARG NODE_VERSION=$EXPECTED_NODE"` | 否（仅定制） | 与 `package.json` 强绑定，只升 `package.json` 会直接红灯 |
| `k8s/tests/cache-layers.test.sh:66` | `sed 's/"22\.23\.4"/"22.24.0"/'` 验证 Node 升级刷新缓存键 | 否（仅定制） | **升至 `22.24.0` 后该替换会失效，须改目标版本** |
| `k8s/tests/cache-layers.test.sh:181` | 硬编码 `node22.23.4-pnpm10.6.1-000000000000` | 否（仅定制） | 随基线同步更新或确认用途 |
| `k8s/tests/acr-task.test.rb:20,36` | 夹具断言 `'nodeVersion' => '22.23.4'`、`NODE_VERSION=22.23.4` | 否（仅定制） | 随基线同步更新 |
| `k8s/tests/build-pipeline.test.sh:97,660` | 夹具断言 `p.toolchain?.node === "22.23.4"` 与非法样本 `'node:022.23.4'` | 否（仅定制） | L97 须随基线检查 |
| `k8s/tests/lib/fixture.sh:68` | 夹具 `"node": "22.23.4"` | 否（仅定制） | 随基线同步更新 |
| `tests/replay/fixtures/provenance.json:30` | `"node": "v22.23.4"` | 否（仅定制） | 历史回放元数据，按需决定保留或重录 |
| `docs/social-comment-deployment-and-recovery.md:9` | 部署文档写死 `Node 22.23.4` | 否（仅定制） | 文档同步 |
| `docs/social-comment-acceptance.md:29` | 历史验收运行记录（提及低于 22.23.4 image pin） | 否（仅定制） | 历史记录，一般不改 |

另：`k8s/build-app.yaml:7,23` 与 `k8s/build-local.sh:100,167` 动态读取 `NODE_VERSION` / `build_cache_node_version`，但 `fbr-env-project`（只读外部仓）传入的 `nodeVersion` 与 ACR 缓存键仍须在 [09 票](../issues/09-database-node2224-runtime.md) 核对。

### 4. `apps/orchestrator/*`（B→U 5 个文件，B→M 37 个文件）

| 路径 | 类别 | B→U | B→M | 要点与风险 |
| --- | --- | --- | --- | --- |
| `apps/orchestrator/src/activities/post.activity.ts` | 内容冲突（UU） | M +7/−1 | M +213/−64 | 定制把 `postWorkflowV112` 分叉为 `browser-* ? 'browserPostWorkflow' : 'postWorkflowV112'`，直接撞上上游改为 `'postWorkflowV113'`；另上游新增 `@ActivityMethod() setPostNote(id, note)`（非冲突，与定制 `updatePost(..., submitted?)` 邻近） |
| `apps/orchestrator/src/workflows/index.ts` | 自动合并·异于双亲 | M +2/−0 | M +7/−0（Post: `1af0ed203`, `658818611`） | 合并结果同时保留上游 `post.workflow.v1.1.3`、`clipping.workflow.v2` 与定制 `browser-*`、`first-payment-attribution`、`direct-message-*`、`social-comment-import` 全部 7 个导出 |
| `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts` | 仅上游（onlyU） | A +754/−0 | - | 全新发帖工作流（引入 `HEARTBEAT_TIMEOUT` 3m、`setPostNote`、`resolvePending` 等），须与定制在途 `V101`–`V112` 及 `browserPostWorkflow` 共存；注意上游并未修改旧版本工作流文件 |
| `apps/orchestrator/src/workflows/clipping.workflow.v2.ts` | 仅上游（onlyU） | A +159/−0 | - | 媒体库视频裁剪新工作流（`submitClippingAnalyse`/`Render`、1h 轮询 TTL） |
| `apps/orchestrator/src/activities/clipping.activity.ts` | 仅上游（onlyU） | M +16/−0 | - | 新增 `submitClippingRender`、`checkClippingRender` |

### 5. `.env.example`（自动合并，异于双亲）

- B→U（+10/−3，3 hunk）：更新 RunPod/clipping 注释（从 YouTube 改为 media library video + `ALLOWED_SOURCE_HOSTS`）；新增注释掉的 `#DISALLOW_PLUS=true` 与 `#DISALLOW_DISPOSABLE_EMAILS=true`；新增 `X_OAUTH_VERSION=""`、`X_CLIENT_ID=""`、`X_CLIENT_SECRET=""`。
- B→M（+57/−14，Post: `1af0ed203`, `658818611`）：新增 Azure Blob、`DISABLE_PUBLISH_IMAGE_PROCESSING`、SSO、`FRAME_ANCESTORS_EXTRA`、`DIRECT_MESSAGES_*`、`META_COMMENTS_*`/`TIKTOK_COMMENTS_*` 与 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY`。
- 合并结果干净并入两侧新增变量，无文本冲突；但各变量在生产/测试的默认取值（尤其 `DISALLOW_PLUS`、`DISALLOW_DISPOSABLE_EMAILS`、`X_OAUTH_VERSION` 未设时行为）须在 [09 票](../issues/09-database-node2224-runtime.md) 逐项确认。

### 6. `apps/backend/src/main.ts`（内容冲突 `UU`）

- **上游（B→U，+35/−35）**：导入 `trustedOrigins` 与 `hasMoreArrayItemsThan`；将内联静态 `cors: { ... }` 改为按请求 `cors: (req, callback) => ... origin: trustedOrigins(req.url.split('?')[0])`；新增 `app.use('/copilot/{*splat}', ...)` 在 CopilotKit 解析前拒绝超长数组（HTTP 413，`#137`）。
- **定制（B→M，+18/−37，Post: `1af0ed203`）**：抽离 `getCorsOptions()`（`apps/backend/src/cors.config.ts`）与 `configureTrustedProxies`；`startMcp(app)` 改非阻断 `.catch(...)`；raw body 路径扩展为 `['/public/automations', '/public/direct-messages/tiktok-business']`；`loadSwagger(app, publicPostSchemas())`；启动 `startBrowserPublishingCallback`；注册 `unhandledRejection`。
- **冲突落点**：集中在顶部 import 与 `NestFactory.create(..., { cors: ... })` 两处；`copilot` 413 守卫位置须与定制 raw body 解析顺序核对。
- **连带边界**：定制 `apps/backend/src/cors.config.ts` 不在 B→U 145 清单内，但上游 `trustedOrigins` 安全逻辑必须与 `getCorsOptions()` 语义对齐（避免被丢弃或覆盖 iframe/SSO/Canva 来源）。

### 7. `docker-compose.yaml`（仅上游 `onlyU`）

- B→U（M +3/−0）：仅在环境变量透传块追加 `X_OAUTH_VERSION: ''`、`X_CLIENT_ID: ''`、`X_CLIENT_SECRET: ''`；未触碰端口绑定与网络配置。`docker-compose.dev.yaml` 三方完全相同。

### 8. `CLAUDE.md`（类型/符号链接冲突）

- 基线 `B` 为普通文件（`100644`, `50a6ed7e2`）；定制 `M` 将其改为符号链接（`120000`, `47dc3e3d8`，目标 `AGENTS.md`）；上游 `U` 修改普通文件末尾（`100644`, `ed4a503fa`，将原 2 条 GAdvisory 规则重写为 4 条，补充 `preview_scanner_round`/`import_scanner_round`/`promote_scanner_findings` 及禁公开讨论 embargoed 报告）。
- `ort` 合并索引：`CLAUDE.md` 为 `AU`（仅 stage 2，`120000`）；影子路径 `CLAUDE.md~fac8de3eda2c79babfba1e962f0e4730479120e7`（主仓 `merge-tree` 中为 `CLAUDE.md~refs_tags_v2.31.0`）为 `DU`（stage 1/3，`100644`）。
- **连带核查**：已确认 `refs/heads/main:AGENTS.md:26-27` 保留着旧版 2 条 GAdvisory 规则。保留软链时，须删除影子文件并将上游 4 条新版并入 `AGENTS.md`（交 [08 票](../issues/08-copilot-mcp-billing-locales.md) 汇总确认）。

### 9. `v2.26.4` 之后 4 个定制提交触及的交集路径（39 个）

按提交归因（同一路径可能命中多个提交）：

- **`bf1bcd623`（协作导航与下拉 UI）**：`facebook.provider.tsx`（冲突），14 个冲突 locales（除 `bn`/`ka_ge`）。
- **`7a9086891`（渠道连接回执居中与换行）**：`continue.integration.tsx`（冲突）。
- **`1af0ed203`（私信管理）**：`.env.example`、`integrations.controller.ts`（冲突）、`public.controller.ts`（冲突）、`main.ts`（冲突）、`auth.service.ts`（冲突）、`first.billing.component.tsx`、`launches.component.tsx`、`platform.analytics.tsx`（冲突）、`apps/orchestrator/src/workflows/index.ts`、`integration.service.ts`（冲突）、`organization.repository.ts`、`organization.service.ts`、`posts.service.ts`（冲突）、`schema.prisma`（冲突）、`users.service.ts`、`facebook.provider.ts`、`instagram.provider.ts`（冲突）、`social.integrations.interface.ts`（冲突）、`tiktok.business.provider.ts`（冲突）、`package.json`、`pnpm-lock.yaml`、14 个冲突 locales。
- **`658818611`（社交评论与提及管理）**：`.env.example`、`integrations.controller.ts`（冲突）、`apps/orchestrator/src/workflows/index.ts`、`integration.service.ts`（冲突）、`schema.prisma`（冲突）、`facebook.provider.ts`、`instagram.provider.ts`（冲突）、`social.integrations.interface.ts`（冲突）、`tiktok.business.provider.ts`（冲突）、15 个冲突 locales、`locales/ka_ge/translation.json`（自动合并）。

## 表面票归属汇总（主归票计数，共 145）

| 表面票 | 内容冲突 | 类型冲突 | 自动合并·异于双亲 | 交集小计 | 仅上游（onlyU） | 总计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [04 身份/会话/删号/组织](../issues/04-identity-session-deletion-org.md) | 7 | 0 | 6 | 13 | 9 | 22 |
| [05 渠道授权/重连/Webhook/私信评论](../issues/05-channels-reconnect-webhooks-inbox.md) | 8 | 0 | 1 | 9 | 6 | 15 |
| [06 发帖排程/v1.1.3/Provider](../issues/06-publishing-workflow-v113-providers.md) | 10 | 0 | 9 | 19 | 9 | 28 |
| [07 媒体/上传/裁剪/链接预览](../issues/07-media-uploads-clipping-link-previews.md) | 8 | 0 | 5 | 13 | 12 | 25 |
| [08 Copilot/MCP/计费/本地化](../issues/08-copilot-mcp-billing-locales.md) | 19 | 1 | 9 | 29 | 19 | 48 |
| [09 数据库/Node 22.24/运行环境](../issues/09-database-node2224-runtime.md) | 2 | 0 | 4 | 6 | 1 | 7 |
| **合计** | **54** | **1** | **34** | **89** | **56** | **145** |

## 全量 145 路径分类明细

列说明：`B→U` 为上游增量（`A`=新增 / `M`=修改，含行数）；`B→M` 为定制增量（仅交集列示）；`Post` 为 `efbd81489` 之后触及该文件的定制提交；`B/M/U` 为短 blob OID（冲突文件无 stage-0 合并结果，非冲突文件已核实 `ort` stage-0 与 `mt1` 树完全一致）。

### 内容冲突（UU）（54）

| # | 路径 | B→U | B→M | Post-v2.26.4 | B / M / U | 主归 | 次归 | 上游要点 |
| ---: | --- | --- | --- | --- | --- | :---: | :---: | --- |
| 1 | `apps/backend/src/api/routes/auth.controller.ts` | M `+9/-1` | M `+76/-134` | - | `d746844dc` / `fc8f90853` / `13d9d8a24` | 04 | - | OAuth 登录复用已有 `oauth_state` 防双击覆盖，`WALLET` 除外（`#138`） |
| 2 | `apps/backend/src/api/routes/integrations.controller.ts` | M `+15/-1` | M `+64/-46` | `1af0ed203`,`658818611` | `6763919b2` / `d90e2ef7c` / `2623e5388` | 05 | 04 | 返回 `missingFeatures`；连接入口写 `connectBrowser` cookie 绑定发起浏览器 |
| 3 | `apps/backend/src/api/routes/media.controller.ts` | M `+1/-32` | M `+60/-49` | - | `7b174a40c` / `da5955d3c` / `f0262b178` | 07 | - | 移除 `POST /save-media`（-31 行）；`handleR2Upload` 增加 `org.id` 归属参数 |
| 4 | `apps/backend/src/api/routes/no.auth.integrations.controller.ts` | M `+59/-3` | M `+220/-176` | - | `0bb55d1f8` / `813ac48e5` / `d42638469` | 05 | 04 | 校验 `connectBrowser`；连接失败回跳原链接 `redirectUrl` 并附原因；归属/绑定校验 |
| 5 | `apps/backend/src/api/routes/public.controller.ts` | M `+24/-3` | M `+50/-46` | `1af0ed203` | `c68e85183` / `f1dbc1aa9` / `977ad6f48` | 04 | 05 | 新增 `POST /delete-account-link` 等免登录删号链接端点（24h 有效）；公开分享链接预览相关注入 |
| 6 | `apps/backend/src/main.ts` | M `+35/-35` | M `+18/-37` | `1af0ed203` | `5b16e5363` / `aa0c8af8d` / `8ef173761` | 09 | 04, 08 | CORS 改按请求路径调 `trustedOrigins()`；`/copilot/{*splat}` 前置 `hasMoreArrayItemsThan` 超限返回 413（`#137`） |
| 7 | `apps/backend/src/services/auth/auth.middleware.ts` | M `+75/-2` | M `+109/-54` | - | `186cccb8d` / `ca34f496c` / `02f9c4147` | 04 | 05 | 新增 `connectBrowser` cookie 与 `trustedOrigins`；收紧请求/凭据与过期选择校验（+75/-2） |
| 8 | `apps/backend/src/services/auth/auth.service.ts` | M `+161/-17` | M `+246/-102` | `1af0ed203` | `9ab6eb4a8` / `93400d60d` / `2b50ce468` | 04 | 09 | 24h 免登录删号链接、一次性邮箱/加号注册拦截（引入新包）、错误激活码返回 4xx、钱包登录 state（+161/-17） |
| 9 | `apps/frontend/src/components/auth/providers/wallet.provider.tsx` | M `+3/-1` | M `+6/-6` | - | `71000ce65` / `ca73e3cfe` / `3c45fce91` | 04 | - | 钱包登录重定向携带 `encodeURIComponent(info)` 与 `&state=${challenge}`（`#138`） |
| 10 | `apps/frontend/src/components/auth/register.tsx` | M `+38/-12` | M `+65/-20` | - | `1f0646be2` / `105c4cde2` / `eab5c9a75` | 04 | - | OAuth `/exists` 增加 `try/catch` 与 `!response.ok` 失败态页面提示（`#138`） |
| 11 | `apps/frontend/src/components/automations/automations.tsx` | M `+18/-97` | M `+50/-8` | - | `be3a9b3a4` / `12726c7c5` / `8203cb87f` | 05 | - | 移除内联 `ReconnectBanner` 改复用 `reconnect.suggested.tsx`（+18/-97） |
| 12 | `apps/frontend/src/components/launches/calendar.tsx` | M `+36/-2` | M `+97/-49` | - | `1f31c6a6d` / `20b12be9b` / `924e30e82` | 05 | 06 | 状态角标 z-index 降至 `z-[16]`；展示 `post.note` 蓝标并联动 `suggestedFeatures('calendar')` |
| 13 | `apps/frontend/src/components/launches/connect.link.tsx` | M `+1/-1` | M `+160/-160` | - | `2474f4808` / `9e0aea1b8` / `bb6cdb8f9` | 05 | - | 连接链接归属与浏览器绑定安全校验对应前端变更（+1/-1） |
| 14 | `apps/frontend/src/components/launches/continue.integration.tsx` | M `+146/-14` | M `+242/-157` | `7a9086891` | `4f8b12c36` / `301d5f570` / `108797c1e` | 05 | 06 | 失败回跳原链接 redirect URL、跨浏览器确认交互、`X_OAUTH_VERSION` OAuth 2.0 适配（+146/-14） |
| 15 | `apps/frontend/src/components/layout/logout.component.tsx` | M `+3/-19` | M `+10/-12` | - | `2e681c82a` / `c1f601b27` / `dcc38501c` | 04 | 08 | 计费付费墙展示纯文本 Logout 按钮（免翻译，上游两提交均属 `fix(billing)`） |
| 16 | `apps/frontend/src/components/new-launch/providers/facebook/facebook.preview.tsx` | M `+8/-1` | M `+2/-16` | - | `d774d6ab2` / `3f9ebe7fd` / `2044eb476` | 07 | 06 | 链接预览卡片渲染；设置预览 URL 时隐藏背景色（+8/-1） |
| 17 | `apps/frontend/src/components/new-launch/providers/facebook/facebook.provider.tsx` | M `+11/-2` | M `+107/-12` | `bf1bcd623` | `c06f92ffa` / `9636eef3c` / `9f5f64b69` | 07 | 06 | 手动/自动链接预览卡片输入与联动（+11/-2） |
| 18 | `apps/frontend/src/components/new-launch/providers/instagram/instagram.collaborators.tsx` | M `+13/-3` | M `+64/-15` | - | `92ca657a5` / `fe50a5343` / `7c61aedbf` | 06 | - | 新增 Instagram `Paid partnership` 付费合作标记选项（+13/-3） |
| 19 | `apps/frontend/src/components/new-launch/providers/linkedin/linkedin.preview.tsx` | M `+8/-0` | M `+2/-15` | - | `425b7e2b6` / `9ce704bbe` / `b972eb3d3` | 07 | 06 | LinkedIn 链接预览卡片渲染（+8/-0） |
| 20 | `apps/frontend/src/components/platform-analytics/platform.analytics.tsx` | M `+21/-0` | M `+28/-153` | `1af0ed203` | `43b21f403` / `f0011d736` / `5c331c1e7` | 05 | 06 | 分析页对缺失 `user.insights` 的 TikTok Business 渠道显示重连提示（+21/-0） |
| 21 | `apps/frontend/src/components/settings/global.settings.tsx` | M `+2/-0` | M `+3/-2` | - | `f45bafd6d` / `b77d5139b` / `e925c19a8` | 07 | - | 组织全局设置挂载 `autoLinkPreview` 开关组件（+2/-0） |
| 22 | `apps/orchestrator/src/activities/post.activity.ts` | M `+7/-1` | M `+213/-64` | - | `f203010f5` / `e02a3b44a` / `aa2dd2873` | 06 | - | `searchForMissingThreeHoursPosts` 切至 `postWorkflowV113`；新增 `@ActivityMethod() setPostNote` |
| 23 | `i18n.lock` | M `+39/-0` | M `+4/-2` | - | `08fac5c89` / `e52ba5314` / `359f6f639` | 08 | - | 新增 37+ 翻译键校验和（link preview、billing、connect confirm、impersonate、deletion link、reconnect 等） |
| 24 | `libraries/nestjs-libraries/src/chat/start.mcp.ts` | M `+105/-4` | M `+49/-17` | - | `20eac815a` / `ddd30c52b` / `913695c43` | 08 | - | MCP Apps widgets 注册与显示模式、请求/上传/套餐校验收紧（+105/-4） |
| 25 | `libraries/nestjs-libraries/src/chat/tools/integration.schedule.post.ts` | M `+35/-0` | M `+51/-32` | - | `f87f7d806` / `6196c606f` / `315ade9c6` | 08 | 06 | 返回结果适配 MCP posts widget（+35/-0） |
| 26 | `libraries/nestjs-libraries/src/chat/tools/post.analytics.tool.ts` | M `+46/-5` | M `+9/-104` | - | `25482e1ce` / `111aca5f0` / `25d25a7ba` | 08 | - | 接入 analytics widget 帖子视图与全屏模式（+46/-5） |
| 27 | `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts` | M `+65/-6` | M `+1039/-375` | `1af0ed203`,`658818611` | `a8a737cc0` / `3ae2c9e5f` / `04ef889f1` | 05 | - | 新增 `missingFeatures`/`reconnectSuggested`；重连账号不匹配提示预期账号；归属/绑定校验（+65/-6） |
| 28 | `libraries/nestjs-libraries/src/database/prisma/media/media.repository.ts` | M `+18/-0` | M `+148/-18` | - | `4859a06ca` / `a2595b5ed` / `6f966d877` | 07 | - | 媒体库视频裁剪查询支持（+18/-0） |
| 29 | `libraries/nestjs-libraries/src/database/prisma/media/media.service.ts` | M `+4/-0` | M `+510/-105` | - | `0c74e71e4` / `f91d99a43` / `a99115f26` | 07 | - | 媒体库视频裁剪服务支持（+4/-0） |
| 30 | `libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts` | M `+54/-1` | M `+1149/-307` | - | `a9fb5e7f4` / `62ea1801f` / `6e2ee2e1a` | 06 | - | 帖子列表可选附件字段、分页支持、`Post.note` 写入（+54/-1） |
| 31 | `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts` | M `+186/-7` | M `+722/-340` | `1af0ed203` | `ec6fff780` / `0d9894e93` / `1d1d81227` | 06 | 07 | `getPostsPage`、`updatePostDate`、可选附件、`setNote`、分享页与自动链接预览拉取（+186/-7） |
| 32 | `libraries/nestjs-libraries/src/database/prisma/schema.prisma` | M `+2/-0` | M `+1012/-3` | `1af0ed203`,`658818611` | `51af48dd6` / `fb85c0986` / `34b846fa9` | 09 | 07, 06 | 新增 `Organization.autoLinkPreview Boolean @default(false)`（冲突 hunk）与 `Post.note String?`（自动交织） |
| 33 | `libraries/nestjs-libraries/src/dtos/posts/providers-settings/instagram.dto.ts` | M `+9/-1` | M `+49/-9` | - | `a226e4dc2` / `a03d98bf0` / `503f84365` | 06 | - | 音频音量 `@Min(0)` → `@Min(1)`；新增 `paid_partnership?: boolean` |
| 34 | `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts` | M `+108/-1` | M `+485/-209` | `1af0ed203`,`658818611` | `769e3b7e4` / `84323a326` / `71894a022` | 06 | - | 拦截 `2207099` 零音量错误、paid partnership、`@` 提及查询（Facebook Login）、blocked media 发布核查日志（+108/-1） |
| 35 | `libraries/nestjs-libraries/src/integrations/social/reddit.provider.ts` | M `+59/-7` | M `+6/-4` | - | `d82fd72fa` / `c9ff42b15` / `3849582ca` | 06 | 07 | 新增 `history` scope、`linkPreviewUrl`、`media_post_links` feature、上传租约重试与错误日志（+59/-7） |
| 36 | `libraries/nestjs-libraries/src/integrations/social/social.integrations.interface.ts` | M `+23/-1` | M `+178/-5` | `1af0ed203`,`658818611` | `55ce2ee22` / `fd64a37e7` / `0ac5d6e6d` | 06 | 05 | 新增 `ProviderFeaturePage`/`ProviderFeature`、`PostResponse` `note?` 等接口字段（+23/-1） |
| 37 | `libraries/nestjs-libraries/src/integrations/social/telegram.provider.ts` | M `+32/-20` | M `+32/-32` | - | `b61cd65c5` / `25910eb28` / `c4558a214` | 06 | - | 兼容 `/connect@<bot> <code>` 与其他会话已读后的共享队列匹配（+32/-20） |
| 38 | `libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider.ts` | M `+28/-8` | M `+432/-86` | `1af0ed203`,`658818611` | `2b92bf86b` / `a3bda1838` / `fcf7bb655` | 06 | 05 | 新增 `user.insights` scope 与 `account_insights` feature；照片草稿附随机配乐（+28/-8） |
| 39 | `libraries/nestjs-libraries/src/upload/r2.uploader.ts` | M `+118/-22` | M `+174/-160` | - | `f753c4967` / `76589c9e9` / `fa372f6c5` | 07 | - | Redis 跟踪 multipart upload key 归属、参数强校验与租户隔离（+118/-22） |
| 40 | `libraries/react-shared-libraries/src/translation/locales/ar/translation.json` | M `+41/-1` | M `+508/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `e86989c3a` / `22bfd53b5` / `1631c5898` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 41 | `libraries/react-shared-libraries/src/translation/locales/bn/translation.json` | M `+41/-1` | M `+289/-2` | `658818611` | `c65fa9d38` / `0c8de1c41` / `d1127f45b` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 42 | `libraries/react-shared-libraries/src/translation/locales/de/translation.json` | M `+41/-1` | M `+460/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `d1f29f3d2` / `c70137d90` / `5040929c9` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 43 | `libraries/react-shared-libraries/src/translation/locales/en/translation.json` | M `+41/-1` | M `+694/-5` | `bf1bcd623`,`1af0ed203`,`658818611` | `bea2d9636` / `3778dd0ca` / `b62bbdf8d` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 44 | `libraries/react-shared-libraries/src/translation/locales/es/translation.json` | M `+41/-1` | M `+472/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `7262c446d` / `00602ed14` / `8e0e54513` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 45 | `libraries/react-shared-libraries/src/translation/locales/fr/translation.json` | M `+41/-1` | M `+472/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `8fbaa7ba7` / `d14e8341f` / `b58fdbd2f` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 46 | `libraries/react-shared-libraries/src/translation/locales/he/translation.json` | M `+41/-1` | M `+472/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `266fa00c8` / `914650ed5` / `1f7cd873d` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 47 | `libraries/react-shared-libraries/src/translation/locales/it/translation.json` | M `+41/-1` | M `+472/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `55f1cfc5c` / `b1b441470` / `e8b72b64e` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 48 | `libraries/react-shared-libraries/src/translation/locales/ja/translation.json` | M `+41/-1` | M `+448/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `47579cc31` / `3316ff49e` / `33b55337a` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 49 | `libraries/react-shared-libraries/src/translation/locales/ko/translation.json` | M `+41/-1` | M `+448/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `ffb4a7a3e` / `7a5b5dea6` / `16422ef88` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 50 | `libraries/react-shared-libraries/src/translation/locales/pt/translation.json` | M `+41/-1` | M `+472/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `a3263a878` / `5d44ebe69` / `4782a8ca7` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 51 | `libraries/react-shared-libraries/src/translation/locales/ru/translation.json` | M `+41/-1` | M `+484/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `042069faa` / `68263e131` / `a6cb2e7b8` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 52 | `libraries/react-shared-libraries/src/translation/locales/tr/translation.json` | M `+41/-1` | M `+460/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `c5272852a` / `66657390b` / `00656dfb7` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 53 | `libraries/react-shared-libraries/src/translation/locales/vi/translation.json` | M `+41/-1` | M `+448/-2` | `bf1bcd623`,`1af0ed203`,`658818611` | `9b54604c4` / `1389a6a1d` / `47ae1e2f1` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |
| 54 | `libraries/react-shared-libraries/src/translation/locales/zh/translation.json` | M `+41/-1` | M `+682/-3` | `bf1bcd623`,`1af0ed203`,`658818611` | `5232680b1` / `a4215d6e1` / `ffaf842d2` | 08 | - | 翻译文案增量（+41/-1）与定制译文同区冲突，机械取键并集 |

### 类型/符号链接冲突（AU+DU）（1）

| # | 路径 | B→U | B→M | Post-v2.26.4 | B / M / U | 主归 | 次归 | 上游要点 |
| ---: | --- | --- | --- | --- | --- | :---: | :---: | --- |
| 1 | `CLAUDE.md` | M `+4/-2` | T `+1/-82` | - | `50a6ed7e2` / `120000:47dc3e3d8` / `ed4a503fa` | 08 | - | 类型冲突（定制侧 `120000` 软链指向 `AGENTS.md`，上游改普通文件更新 GAdvisory 4 条规则）；影子路径 `CLAUDE.md~fac8de3eda2c79babfba1e962f0e4730479120e7` |

### 自动合并·异于双亲（34）

| # | 路径 | B→U | B→M | Post-v2.26.4 | B / M / U | 主归 | 次归 | 上游要点 |
| ---: | --- | --- | --- | --- | --- | :---: | :---: | --- |
| 1 | `.env.example` | M `+10/-3` | M `+57/-14` | `1af0ed203`,`658818611` | `f5028a1a0` / `a6e4b7df7` / `4a6fd9c3e` | 09 | 04, 06, 07 | 新增 `DISALLOW_PLUS`、`DISALLOW_DISPOSABLE_EMAILS`、`X_OAUTH_VERSION`/`X_CLIENT_ID`/`X_CLIENT_SECRET`，更新 clipping 注释 |
| 2 | `Dockerfile.dev` | M `+1/-1` | M `+6/-0` | - | `476ad2161` / `32d0beff6` / `f155dffcb` | 09 | - | `FROM node:22.23.4-bookworm-slim` → `22.24.0`（定制 `k8s/Dockerfile` 不在此列！） |
| 3 | `apps/backend/src/api/routes/copilot.controller.ts` | M `+1/-1` | M `+17/-5` | - | `66c3ff171` / `de82ef1e7` / `8c8efa367` | 08 | 04 | `copilotCors` 移除 `MAIN_URL`；`POST /chat` 增加 `@CheckPolicies(Create, AI)` |
| 4 | `apps/backend/src/api/routes/posts.controller.ts` | M `+17/-2` | M `+42/-8` | - | `4e9da0b70` / `62fe35ec6` / `a14d7a50b` | 06 | 07, 08 | 新增限流 `GET /posts/link-preview`；`/separate-posts` 增加 `SeparatePostsDto` 与 AI 策略校验 |
| 5 | `apps/backend/src/api/routes/users.controller.ts` | M `+26/-17` | M `+54/-119` | - | `e1489e915` / `e116bfada` / `049729da2` | 04 | - | 返回 `orgName`；删号复用 `cancelBillingAndDeleteAccount`；新增 `POST /user/impersonate/send-deletion-link` |
| 6 | `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` | M `+19/-5` | M `+67/-30` | - | `9d58ab795` / `67caad079` / `1f27678c0` | 06 | 05 | `GET /posts` 改分页 `getPostsPage(...,100)`；渠道列表返回 `reconnectSuggested`；新增 `PUT /posts/:id/date` |
| 7 | `apps/frontend/src/app/(app)/(preview)/p/[id]/page.tsx` | M `+36/-0` | M `+14/-7` | - | `8054f926b` / `de0d7586e` / `db10ea2cb` | 07 | - | 公开预览页渲染 `p.linkPreview` 卡片（+36/-0） |
| 8 | `apps/frontend/src/components/billing/first.billing.component.tsx` | M `+8/-5` | M `+3/-3` | `1af0ed203` | `d2ecbe929` / `b9e69dba0` / `6f28b5483` | 08 | - | 付费墙 `FREE` 态改展示 `<LogoutComponent isShort={true} />` |
| 9 | `apps/frontend/src/components/launches/calendar.context.tsx` | M `+2/-0` | M `+4/-0` | - | `568903bfe` / `93e24de6c` / `6c4b43c53` | 08 | 05 | `Integrations` 接口新增 `missingFeatures?: ReconnectFeature[]` |
| 10 | `apps/frontend/src/components/launches/general.preview.component.tsx` | M `+3/-1` | M `+2/-16` | - | `36450f39a` / `adf09132c` / `23f4063ab` | 07 | - | 新增 `firstPostCard?: ReactNode` 插槽（首页链接预览卡片） |
| 11 | `apps/frontend/src/components/launches/launches.component.tsx` | M `+20/-0` | M `+34/-52` | `1af0ed203` | `8c26ee314` / `0d07fadc1` / `7ffd9ba28` | 05 | - | 渠道头像左上显示 `↻` `reconnectSuggested` 琥珀色标记与点击弹窗 |
| 12 | `apps/frontend/src/components/layout/impersonate.tsx` | M `+116/-4` | M `+86/-51` | - | `a1695326c` / `61a68e8fe` / `f495c4161` | 04 | - | 新增 `ImpersonatedUser` 详情弹窗（含组织/角色/套餐/认证方式与发送删号链接操作） |
| 13 | `apps/frontend/src/components/new-launch/providers/instagram/instagram.audio.tsx` | M `+1/-1` | M `+26/-90` | - | `ba8a6f32e` / `3722f3a23` / `1677ce7fb` | 06 | - | 音频音量滑块 `min={0}` → `min={1}` |
| 14 | `apps/frontend/src/proxy.ts` | M `+2/-0` | M `+51/-91` | - | `374c0a112` / `577dffada` / `a2964a116` | 04 | - | 免登录白名单新增 `/delete-account/` 前缀 |
| 15 | `apps/orchestrator/src/workflows/index.ts` | M `+2/-0` | M `+7/-0` | `1af0ed203`,`658818611` | `20eec767c` / `5127510f1` / `47b9b49a1` | 06 | 07 | 追加导出 `post.workflow.v1.1.3` 与 `clipping.workflow.v2`（与定制 7 个导出共存） |
| 16 | `libraries/helpers/src/auth/auth.service.ts` | M `+3/-3` | M `+84/-0` | - | `30d4b6457` / `67c3b64c2` / `e714c5213` | 04 | - | `verifyJWT(token, options?: VerifyOptions)` 透传验证选项 |
| 17 | `libraries/nestjs-libraries/src/chat/load.tools.service.ts` | M `+4/-1` | M `+2/-2` | - | `d579986d1` / `c34635f96` / `4b60708de` | 08 | - | 系统提示词补 `postDateTool`、`postsListTool` 分页与 `includeAttachments` 指引 |
| 18 | `libraries/nestjs-libraries/src/chat/tools/integration.analytics.tool.ts` | M `+7/-0` | M `+9/-104` | - | `dd2fcd823` / `b7989f8bb` / `6df2d3b7f` | 08 | - | 返回 `_meta.ui.resourceUri = ANALYTICS_WIDGET_URI` |
| 19 | `libraries/nestjs-libraries/src/chat/tools/integration.list.tool.ts` | M `+7/-1` | M `+9/-2` | - | `7feeb1855` / `1a907e992` / `5eae49ec5` | 08 | 05 | 输出 schema 新增 `reconnectSuggested` 布尔字段与提示说明 |
| 20 | `libraries/nestjs-libraries/src/database/prisma/organizations/organization.repository.ts` | M `+25/-0` | M `+131/-34` | `1af0ed203` | `bbf1eee17` / `ee7f65960` / `a50200adb` | 07 | 04 | 新增 `getAutoLinkPreview`/`updateAutoLinkPreview`（上游纯新增，不触权限查询） |
| 21 | `libraries/nestjs-libraries/src/database/prisma/organizations/organization.service.ts` | M `+11/-0` | M `+44/-30` | `1af0ed203` | `831fc951a` / `06b4874d7` / `bcd2eab62` | 07 | 04 | 透传 `getAutoLinkPreview`/`updateAutoLinkPreview` |
| 22 | `libraries/nestjs-libraries/src/database/prisma/users/users.repository.ts` | M `+8/-0` | M `+27/-12` | - | `0f92d1296` / `c56194ef5` / `84580caf8` | 04 | - | 新增 `isAccountDeleted(id)` 查询 |
| 23 | `libraries/nestjs-libraries/src/database/prisma/users/users.service.ts` | M `+4/-0` | M `+34/-20` | `1af0ed203` | `6de748d0b` / `2aafea955` / `11f311a5d` | 04 | - | 透传 `isAccountDeleted(id)` |
| 24 | `libraries/nestjs-libraries/src/dtos/posts/providers-settings/facebook.dto.ts` | M `+1/-1` | M `+94/-8` | - | `8383d2323` / `48d68dd00` / `e3ad3b4ba` | 07 | 06 | `url` 字段 schema 描述同步 `autoLinkPreview` 语义 |
| 25 | `libraries/nestjs-libraries/src/integrations/social.abstract.ts` | M `+9/-3` | M `+34/-30` | - | `8d4791498` / `9ce62b61b` / `057d2c43c` | 06 | 05 | `NotEnoughScopes` 增 `returnURL?`；`handleErrors` 增 `url?` 并传 `stripQuery(url)` |
| 26 | `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts` | M `+1/-0` | M `+1711/-259` | `1af0ed203`,`658818611` | `0f19c0ed5` / `bedee8a70` / `56b7db5fe` | 06 | 07 | 类属性新增 `autoLinkPreview = true`（+1/-0） |
| 27 | `libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts` | M `+105/-9` | M `+106/-42` | - | `bca3c948a` / `e8eed1c7a` / `581c4b7a2` | 06 | 07 | API `202611` 下新增 `autoLinkPreview = true` 与 `buildArticle()` 抓取标题/摘要/缩略图（+105/-9） |
| 28 | `libraries/nestjs-libraries/src/integrations/social/x.provider.ts` | M `+126/-77` | M `+92/-36` | - | `052b10b9c` / `7558eac28` / `670b71a55` | 06 | - | 支持 `X_OAUTH_VERSION === '2'`（`oauth2:` 前缀与 `refreshRepeat`）及统一 `getClient`（+126/-77） |
| 29 | `libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts` | M `+38/-14` | M `+20/-37` | - | `77fd602f7` / `a7d626107` / `fd81ec270` | 06 | - | 映射 `youtubeSignupRequired`/`authenticatedUserAccountSuspended`；缩略图上传错误日志 |
| 30 | `libraries/nestjs-libraries/src/services/stripe.service.ts` | M `+11/-17` | M `+135/-80` | - | `8c7a60766` / `55d6a6794` / `5f465888f` | 08 | - | Dub 归因改用 checkout `client_reference_id`；新增 `unpaid` 账单状态判定 |
| 31 | `libraries/react-shared-libraries/src/sentry/initialize.sentry.next.basic.ts` | M `+4/-0` | M `+7/-2` | - | `2dc4fa5ac` / `72967c3c7` / `5101512b0` | 08 | - | ignoreErrors 新增 Solana mobile wallet 与注入脚本 `M_ID` 两正则 |
| 32 | `libraries/react-shared-libraries/src/translation/locales/ka_ge/translation.json` | M `+2/-1` | M `+17/-2` | `658818611` | `1d16986f7` / `be2cd6b95` / `0d97e65ad` | 08 | - | 格鲁吉亚语翻译键增量（唯一未冲突自动合并的 locale，+2/-1） |
| 33 | `package.json` | M `+3/-1` | M `+37/-21` | `1af0ed203` | `1805115f0` / `c046e2c01` / `ae74652a9` | 09 | - | `engines.node` 升 `22.24.0`；增 `disposable-email-domains-js` 与 `fakefilter`；**注意 `volta.node` 仍留 `22.23.4`** |
| 34 | `pnpm-lock.yaml` | M `+16/-0` | M `+2991/-1583` | `1af0ed203` | `9d878740f` / `30e0b1b60` / `093c8a9f8` | 09 | - | 仅新增 `disposable-email-domains-js@2.9.0` 与 `fakefilter@1.1.1759`（+16/-0，无升级/删除） |

### 仅上游（onlyU）（56）

| # | 路径 | B→U | U Blob | 主归 | 次归 | 上游要点 |
| ---: | --- | --- | --- | :---: | :---: | --- |
| 1 | `apps/backend/src/api/routes/settings.controller.ts` | M `+18/-0` | `e4553dad9` | 07 | - | 组织 `autoLinkPreview` 读写端点 |
| 2 | `apps/backend/src/api/routes/webhooks.controller.ts` | M `+1/-1` | `4568a6df1` | 05 | - | Webhook 归属/绑定校验 |
| 3 | `apps/backend/src/services/auth/permissions/subscription.exception.ts` | M `+5/-0` | `fdc8370c6` | 08 | - | 订阅异常补充（+5/-0） |
| 4 | `apps/backend/src/services/auth/providers/wallet.provider.ts` | M `+11/-12` | `53a57357f` | 04 | - | 钱包登录 state 校验 |
| 5 | `apps/frontend/src/app/(app)/(preview)/delete-account/[token]/page.tsx` | A `+25/-0` | `185b38ceb` | 04 | - | 新增 24h 免登录删号确认页 |
| 6 | `apps/frontend/src/components/auth/providers/apple.provider.tsx` | M `+13/-3` | `3aaee7cfb` | 04 | - | OAuth 登录防双击/状态保持 |
| 7 | `apps/frontend/src/components/auth/providers/github.provider.tsx` | M `+13/-3` | `8112d88e4` | 04 | - | OAuth 登录防双击/状态保持 |
| 8 | `apps/frontend/src/components/auth/providers/google.provider.tsx` | M `+13/-3` | `1db00909e` | 04 | - | OAuth 登录防双击/状态保持 |
| 9 | `apps/frontend/src/components/auth/providers/oauth.provider.tsx` | M `+9/-1` | `997e04dd7` | 04 | - | OAuth 登录防双击/状态保持 |
| 10 | `apps/frontend/src/components/billing/main.billing.component.tsx` | M `+32/-5` | `4623b2479` | 08 | - | 未付款取消与年转月积分说明弹窗 |
| 11 | `apps/frontend/src/components/launches/menu/menu.tsx` | M `+22/-0` | `34942235d` | 08 | - | 菜单栏增量（+22/-0） |
| 12 | `apps/frontend/src/components/launches/reconnect.suggested.tsx` | A `+192/-0` | `a0b827248` | 05 | - | 新增重连建议弹窗与共用组件 |
| 13 | `apps/frontend/src/components/layout/user.context.tsx` | M `+1/-0` | `5d0193fe7` | 08 | 04 | UserContext 补充字段（+1/-0） |
| 14 | `apps/frontend/src/components/new-launch/providers/link.preview.card.tsx` | A `+160/-0` | `21aeb7c05` | 07 | - | 新增链接预览卡片 UI 组件 |
| 15 | `apps/frontend/src/components/new-launch/providers/linkedin/linkedin.provider.tsx` | M `+18/-0` | `3c5b7b860` | 06 | 07 | LinkedIn 发布面板接入链接预览 |
| 16 | `apps/frontend/src/components/new-launch/providers/reddit/reddit.provider.tsx` | M `+18/-1` | `72cd67460` | 06 | 07 | Reddit 发布面板接入链接预览 |
| 17 | `apps/frontend/src/components/settings/auto-link-preview.component.tsx` | A `+89/-0` | `a958db6c8` | 07 | - | 新增组织自动链接预览开关 UI |
| 18 | `apps/frontend/src/components/settings/delete-account.component.tsx` | M `+27/-14` | `ad764de27` | 04 | - | 删号流程交互调整 |
| 19 | `apps/frontend/src/components/settings/delete-account.link.tsx` | A `+168/-0` | `2e8b0b1d0` | 04 | - | 新增删号确认链接前端组件 |
| 20 | `apps/orchestrator/src/activities/clipping.activity.ts` | M `+16/-0` | `708ec0011` | 07 | - | 新增 `submitClippingRender`/`checkClippingRender` |
| 21 | `apps/orchestrator/src/workflows/clipping.workflow.v2.ts` | A `+159/-0` | `ccf2d7f0a` | 07 | - | 新增媒体库视频裁剪工作流 v2 |
| 22 | `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts` | A `+754/-0` | `f49b2e059` | 06 | - | 新增发帖工作流 v1.1.3（754 行） |
| 23 | `chatgpt-app-submission.json` | M `+23/-3` | `e783a13f8` | 08 | - | ChatGPT/MCP 应用提交清单更新 |
| 24 | `docker-compose.yaml` | M `+3/-0` | `dd5e589a1` | 09 | 06 | 补充 `X_OAUTH_VERSION`/`X_CLIENT_ID`/`X_CLIENT_SECRET` 空默认值 |
| 25 | `libraries/helpers/src/utils/array.items.limit.ts` | A `+36/-0` | `66daabffa` | 08 | - | 新增 Copilot 请求体数组上限校验工具 |
| 26 | `libraries/helpers/src/utils/strip.links.ts` | M `+5/-0` | `ac3cc6b84` | 08 | 07 | 新增 `firstLink` 提取辅助函数 |
| 27 | `libraries/nestjs-libraries/src/chat/tools/clipping.status.tool.ts` | M `+1/-1` | `0331a6e7f` | 08 | 07 | 裁剪状态工具小改（+1/-1） |
| 28 | `libraries/nestjs-libraries/src/chat/tools/clipping.tool.ts` | M `+8/-2` | `de8c0b03c` | 08 | 07 | 裁剪工具适配媒体库视频 |
| 29 | `libraries/nestjs-libraries/src/chat/tools/integration.connect.tool.ts` | M `+2/-2` | `40d769d9e` | 08 | 05 | 连接工具提示微调 |
| 30 | `libraries/nestjs-libraries/src/chat/tools/post.date.tool.ts` | A `+82/-0` | `c58175303` | 08 | 06 | 新增 MCP 改期工具 |
| 31 | `libraries/nestjs-libraries/src/chat/tools/posts.list.tool.ts` | M `+73/-9` | `6f7e7a0d0` | 08 | 06 | MCP 帖子列表分页与可选附件 |
| 32 | `libraries/nestjs-libraries/src/chat/tools/tool.list.ts` | M `+2/-0` | `abdb28cf3` | 08 | - | 注册新 MCP 工具 |
| 33 | `libraries/nestjs-libraries/src/chat/ui/analytics.widget.ts` | A `+493/-0` | `c4fde12b4` | 08 | - | 新增 MCP 分析 widget |
| 34 | `libraries/nestjs-libraries/src/chat/ui/clipping.widget.ts` | M `+7/-4` | `e588267e2` | 08 | 07 | 裁剪 widget 微调 |
| 35 | `libraries/nestjs-libraries/src/chat/ui/posts.widget.ts` | A `+760/-0` | `6cd1f4ff6` | 08 | - | 新增 MCP 帖子 widget |
| 36 | `libraries/nestjs-libraries/src/chat/ui/upload.widget.ts` | M `+6/-1` | `c92aafe34` | 08 | 07 | 上传 widget 微调 |
| 37 | `libraries/nestjs-libraries/src/database/prisma/clipping/clipping.repository.ts` | M `+4/-2` | `399fc9618` | 07 | - | 裁剪仓储调整 |
| 38 | `libraries/nestjs-libraries/src/database/prisma/clipping/clipping.service.ts` | M `+181/-107` | `33f96062d` | 07 | - | 媒体库视频裁剪与公开媒体域名白名单（`v2.30.1`） |
| 39 | `libraries/nestjs-libraries/src/database/prisma/webhooks/webhooks.repository.ts` | M `+13/-0` | `7e5f6fd11` | 05 | - | Webhook 归属查询 |
| 40 | `libraries/nestjs-libraries/src/database/prisma/webhooks/webhooks.service.ts` | M `+16/-2` | `2df513c45` | 05 | - | Webhook 归属/绑定校验 |
| 41 | `libraries/nestjs-libraries/src/dtos/billing/billing.subscribe.dto.ts` | M `+8/-0` | `900e53d51` | 08 | - | 订阅 DTO 增量 |
| 42 | `libraries/nestjs-libraries/src/dtos/clipping/clipping.dto.ts` | M `+1/-0` | `a6a2794e6` | 07 | - | 裁剪 DTO 增量 |
| 43 | `libraries/nestjs-libraries/src/dtos/integrations/connect.integration.dto.ts` | M `+6/-1` | `78fbff5d9` | 05 | - | 渠道连接 DTO 增量 |
| 44 | `libraries/nestjs-libraries/src/dtos/posts/get.posts.dto.ts` | M `+17/-0` | `4327b004d` | 06 | - | 帖子列表分页/附件 DTO |
| 45 | `libraries/nestjs-libraries/src/dtos/posts/link.preview.dto.ts` | A `+6/-0` | `0bb275fd2` | 07 | - | 新增链接预览查询 DTO |
| 46 | `libraries/nestjs-libraries/src/dtos/posts/providers-settings/linkedin.dto.ts` | M `+12/-2` | `62ecf1846` | 06 | 07 | LinkedIn 链接预览 DTO 字段 |
| 47 | `libraries/nestjs-libraries/src/dtos/posts/providers-settings/reddit.dto.ts` | M `+1/-1` | `a291b4079` | 06 | 07 | Reddit 设置 DTO 微调 |
| 48 | `libraries/nestjs-libraries/src/dtos/posts/separate.posts.dto.ts` | A `+12/-0` | `c2c6e68ea` | 06 | 08 | 新增 `/separate-posts` 校验 DTO |
| 49 | `libraries/nestjs-libraries/src/dtos/posts/update.post.date.dto.ts` | A `+17/-0` | `8a9135037` | 06 | - | 新增改期 DTO |
| 50 | `libraries/nestjs-libraries/src/dtos/settings/auto-link-preview.dto.ts` | A `+6/-0` | `254fabf48` | 07 | - | 新增自动链接预览设置 DTO |
| 51 | `libraries/nestjs-libraries/src/dtos/users/deletion-link.dto.ts` | A `+6/-0` | `272015d83` | 04 | - | 新增删号链接 token DTO |
| 52 | `libraries/nestjs-libraries/src/integrations/integration.missing.scopes.ts` | M `+4/-3` | `67ba3a758` | 05 | - | 缺失 scope 计算调整 |
| 53 | `libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider.ts` | M `+3/-1` | `abe02ee0e` | 06 | - | LinkedIn 主页 Provider 微调 |
| 54 | `libraries/nestjs-libraries/src/openai/extract.content.service.ts` | M `+90/-0` | `611d8cead` | 07 | - | 新增 `linkPreview`/`fetchLinkPreview` 与 SSRF 防护（+90/-0） |
| 55 | `libraries/nestjs-libraries/src/services/payment/payment.provider.interface.ts` | M `+2/-2` | `e7131f2c4` | 08 | - | 支付接口 `unpaid` 等字段签名调整 |
| 56 | `libraries/nestjs-libraries/src/upload/clipping.processor.interface.ts` | M `+4/-20` | `d8183d3ec` | 07 | - | 裁剪处理器接口瘦身重构（+4/-20） |

## Fog 候选与连带文件（超出 145 清单或跨票边界）

145 个上游路径本身均可归入 `04`–`09`，无完全游离的孤儿路径；但以下**不在 B→U 145 路径内**的定制侧连带文件与**跨票主审边界**建议在对应票或子票显式盯防：

1. **Node `22.24.0` 连带定制文件（不在 145 清单，归 09 扩围盯防）**：`package.json:297`（`volta.node`）、`k8s/Dockerfile:3`、`k8s/tests/runtime-contract.test.sh:35`（强断言匹配 `package.json`）、`k8s/tests/cache-layers.test.sh:66,181`（L66 `sed` 把 `22.23.4` 换成 `22.24.0` 的测试将失效）、`k8s/tests/acr-task.test.rb:20,36`、`k8s/tests/build-pipeline.test.sh:97,660`、`k8s/tests/lib/fixture.sh:68`、`tests/replay/fixtures/provenance.json:30`、`docs/social-comment-deployment-and-recovery.md:9`。另需只读核对 `fbr-env-project` 构建入参 `nodeVersion`。
2. **`AGENTS.md`（不在 145 清单，因 `CLAUDE.md` 软链连带）**：`refs/heads/main:AGENTS.md:26-27` 含旧版 2 条 GAdvisory 规则；若按 08 票保留 `CLAUDE.md → AGENTS.md` 软链，须把上游 4 条新版规则迁入 `AGENTS.md`（并删影子文件），否则新版安全披露约定会静默丢失。
3. **`apps/backend/src/cors.config.ts`（不在 145 清单，因 `main.ts` CORS 重构连带）**：上游在 `main.ts` 改用按请求路径 `trustedOrigins()`，定制侧已把 CORS 配置抽至 `cors.config.ts`；建议 **04 + 09** 明确主审，防止丢失安全收紧或误伤 iframe/SSO/Canva 来源。
4. **跨票双归属边界需提前锁定主审**：
   - `apps/backend/src/api/routes/public.controller.ts`：05 票面有列出，但本轮上游改动主体是免登录删号链接端点（归 04）。
   - `apps/frontend/src/components/layout/logout.component.tsx`：04 票面有列出，但本轮上游两提交均属 `fix(billing)` 付费墙 Logout（交叉 08）。
   - `libraries/nestjs-libraries/src/database/prisma/organizations/organization.{repository,service}.ts`：04 票面有范围，但本轮上游改动纯为 `getAutoLinkPreview`/`updateAutoLinkPreview`（归 07）。
   - `apps/backend/src/api/routes/posts.controller.ts`：同时含 `link-preview` SSRF 端点（07）、`separate-posts` AI 校验（08）与帖子主干（06）。
5. **语义同名提醒**：`schema.prisma` 新增 `Post.note String?` 与定制 `BrowserPostOccurrence.note String?` 分属不同模型，无 schema 冲突，但在后续排查与 MCP/API 返回审计（06 票）须防止混淆。

## 局限与已验证卫生项

- 本盘点仅做三方试算、分类、差异摘录与归属建议，不做冲突消解与行为裁决；自动合并 34 文件的逐入口语义及安全加固落地核验留待票 03 与票 04–09。
- `merge-tree` 比较口径为 `--no-renames`；经独立校验 B→U 与 B→M 均无 Git 重命名检测记录，与 `ort` 实际合并口径一致。
- 主仓检查：`git -C /Users/chancetio/Desktop/Web/postiz-app status --short` 仅 `?? .scratch/postiz-v2.31.0-wayfinder/`，未切换分支、未改动 `main`/`refs/heads/v2.31.0`/任何受追踪产品文件、未执行 `git push`。
- 临时克隆目录已全部删除：`/tmp/postiz-v2310-trial-*` 无残留。
