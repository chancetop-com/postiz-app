# 确定候选验收门禁、Temporal 回放范围与实施交接

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-10
Blocked by: 04, 05, 06, 07, 08, 09

## Question

收尾票：在前九张票全部裁决后，定死 `postiz-v2.31.0-implementation` 实施阶段的候选形态、验收门禁、安全落地放行标准与交接文档（本图不执行任何门禁）：

- **候选与落地形态**：双亲候选分支（第一父 `refs/heads/main@658818611`，第二父 `refs/tags/v2.31.0@fac8de3ed`，比较基线 `refs/tags/v2.26.4`）跑全量门禁，验收后压平单父提交落到基于 `main@658818611`新建的本地落地分支 `landing/postiz-v2.31.0`（不修改 `main`） 并断言非 `.scratch/` 产品树逐文件字节一致；明确记录同名分支 `refs/heads/v2.31.0` 的处置提示。
- **两层安全门禁**：[建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 每一条 `S-*` 项须在最终候选 SHA 上以可运行场景实测留证（本地层任一必测失败/跳过/未执行即阻断代码交付；外部待验层全部关闭后才可宣称「`v2.27.0`–`v2.31.0` 安全更新已解决」）。
- **门禁清单**：以 [v2.26.4 验收交接](../../postiz-v2.26.4-implementation/handoff.md) 的 5 道本地门禁为起点，叠加：① 私信会话与社交评论/提及回归（`docs/social-comment-acceptance.md` 与 `.scratch/local-ui-mock/`）、② `post.workflow.v1.1.3.ts` / `clipping.workflow.v2.ts` 与既有 `V101`/`V102`/`V112`/浏览器工作流的 Temporal 回放清单、③ Node `22.24.0` 下的 `k8s/tests`、ACR 缓存契约与候选镜像启动冒烟、④ 含私信/评论新表的存量库 `prisma db push` 双路径演练（依 [裁决数据库升级、Node 22.24.0 依赖与构建运行环境](09-database-node2224-runtime.md)）。
- **独立交付文档格式**：定死 `security-acceptance-matrix.md`、`disposition-ledger.md`、`deployment.md`（环境变量、`fbr-env-project` 联动如有时、DB 同步结论、回滚三情形）、`external-verification.md` 与 `handoff.md` 的记录口径。

**HITL 规则**：使用 `grilling` + `domain-modeling`；前置票任一未决时本票不得开工。

## Answer

经三轮 HITL裁决达成一致（第1轮 Q1–Q7呈报，用户答复「测试在本机环境测试，真实验收不影响代码验收，coding结束以后需要部署文档（如果 db push会失败的话）」；第2轮 Q8/Q9/Q10按推荐；第3轮 Q2/Q3/Q5/Q6按推荐）。前置票04–09全部 resolved。本票只定标准、不执行任何门禁；执行与留证归后续 `postiz-v2.31.0-implementation`实施阶段，目录沿上轮形态 `.scratch/postiz-v2.31.0-implementation/`。

###1.候选与落地形态（Q1、Q8）

- **验收候选为双亲合并提交**（实施分支 `delivery/postiz-v2.31.0`）：第一父 =冻结基线 `refs/heads/main@65881861134bee5c27fa083ca3d5f7e568f67709`，第二父 =上游 `refs/tags/v2.31.0@fac8de3eda2c79babfba1e962f0e4730479120e7`，内容比较基线 `refs/tags/v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`；树由地图 Notes已决的投影三方合并方法产生。候选后的任何产品代码修复均为该分支后续提交并铸出新候选 SHA；旧 SHA的所有门禁证据作废，安全矩阵全量重跑，其余门禁按受影响面重跑。
- **落 `landing/postiz-v2.31.0`压平为单父提交**：验收通过后以最终候选的产品树生成基于 `main@658818611`的本地落地分支 `landing/postiz-v2.31.0`落地提交（不修改 `main`），断言最终候选与落地提交的非 `.scratch/`产品文件树**逐文件字节一致**（`git diff --raw --exit-code <DELIVERY_SHA> <LANDING_SHA> -- ':(exclude).scratch'`退出 `0`），并记录候选 SHA ↔落地 SHA对应关系。实施阶段不执行 `git push`。
- **同名分支处置**：当前本地分支 `refs/heads/v2.31.0`指向冻结基线 `658818611`（与 `refs/heads/main`相同），是本次引用歧义的根源。实施前置动作须将其**改名归档**为 `archive/v2.31.0-frozen-baseline`（可逆、不删除），并在 `handoff.md` / `deployment.md`明确警示：所有命令与证据一律使用完整引用 `refs/tags/v2.31.0`或提交哈希 `fac8de3eda2c79babfba1e962f0e4730479120e7`，切勿裸写 `v2.31.0`。
- **逐路径处置**：89个交集路径（54 `UU`内容冲突 +1 `CLAUDE.md`类型/软链冲突 +34自动合并异于双亲）在 `disposition-ledger.md`逐行记录采用上游 /保留定制 / graft适配及依据票号；自动合并路径不得因「Git没报冲突」免核。56个仅上游路径按票分组逐路径登记；冻结基线81行定制盘点（78有意 + `C14`/`C16`/`D16`已由票06/07/08收口）另附收口表。实施期间新发现的产品冲突或行为/安全隐性变更，不得由实施会话自行裁决：携「现在的行为 /上游的行为 /推荐方案与理由」呈报用户决定。

###2.本机执行环境与门禁总则（Q9）

- **全部本地门禁在本机环境执行**（含本机一次性 Docker容器：`postgres:17-alpine`、`redis:7-alpine`、Temporal、本地 Chrome；不触任何线上环境、不读写真实凭证）。**本机一次性 Docker容器计入本机环境测试**。
- **全部本地门禁统一在本机 Node `22.24.0`**（`pnpm10.6.1`）下运行——当前本机 `node -v`为 `v22.22.3`，实施阶段须先在本机切换到 `22.24.0`（版本管理器或容器），未在 `22.24.0`下执行的 Node版本相关门禁结果（含 `pnpm test:replay`、`k8s/tests/*`）不作数，以真实兑现 `S-30-1`。候选镜像内实测 `node -v`亦须输出 `v22.24.0`。
- **真实验收不阻断代码交付**：部署前外部核对、部署后外部待验与真实平台/外仓实测一律只入部署/外部验证文档，**不阻断本机代码交付与落 `landing/postiz-v2.31.0`**；仅对外宣称「`v2.27.0`–`v2.31.0`安全更新已解决」以外部待验项全部关闭为前提（两层口径沿用 v2.26.4）。
- **本地门禁判定**：任一必测项失败、跳过或未执行即阻断代码交付，不做部分通过放行。允许保留的跳过仅限既有 `tests/browser-publishing-http.test.ts`因外部 `BROWSER_TRACER_SAU`未设的用例，须逐条登记原因，且不得属于安全矩阵必测项。

###3.六道本地门禁（Q2）

|门禁 |范围与内容 |通过标准 |
|---|---|---|
| **Gate1 —基线、构建、全量测试与保留契约** |离线冻结安装（`pnpm install --frozen-lockfile --offline`）、`pnpm run prisma-generate`、三应用 `typecheck`、根 `lint`、`NODE_OPTIONS=--max-old-space-size=4096 pnpm run build`、`pnpm run test:runtime-contract`、`bash k8s/tests/cache-layers.test.sh`、`bash tests/security/run-release.sh <DELIVERY_SHA> ...`（`v2262`/`legacy`/`browser`三批）、全量 `pnpm test --maxWorkers=1`（逐例对照与跳过原因登记）、13项商户保留契约流程（`docs/preservation-contract.md`） |全部 exit `0`；安全三批 `16/16`、`16/16`、`6/6`；全量测试0失败，仅允许已登记的 `BROWSER_TRACER_SAU`跳过；13/13保留流程通过 |
| **Gate2 —私信会话、社交评论与提及回归** |在干净一次性检出（含完整 Git历史以读取 `1af0ed203`，不得用浅克隆）跑 `bash k8s/tests/social-comment-release.sh comments`与 `regressions`两组（自起隔离容器，含 `SocialComment*` / `DirectConversation` / `DirectMessage`等新旧表升级对比、只读角色启动中止、worker/continuity/analytics/publish回归）；`node .scratch/local-ui-mock/smoke.cjs`（零网络）；按 `docs/social-comment-acceptance.md`六项收件箱设置逐行映射到**具名自动化用例**并记录该候选 SHA的实际结果；`.scratch/local-ui-mock/`浏览器演练仅作人工补充佐证，不替代自动化门禁 |两组脚本 exit `0`且无未解释跳过；`smoke.cjs`报告 `Network calls:0`；六项设置逐项有候选 SHA实测结果，不引用历史版本计数 |
| **Gate3 —安全验收矩阵** |第4节定死的 **49行必测**在最终候选 SHA上逐项实测留证 +12行未触及既有基线指针表 |49行本地必测项 `0`失败、`0`跳过、`0`未执行（`S-F-5`外部腿按条件性不适用登记，离线单测仍必测） |
| **Gate4 —存量库升级演练** |第5节五段演练 +回滚双路径实测，全部在本机一次性 Postgres容器 |五段与双路径均留原始日志；据此写定 `deployment.md`开头 `db push`定论 |
| **Gate5 — Temporal回放与定向确定性测试** | `pnpm test:replay`（源码）与 `node tests/replay/run.mjs replay --dist`（编译产物）在 Node `22.24.0`下均 **16/16 +5/5**全绿；`node tests/replay/run.mjs check-detection`报确定性违例；定向 V113/clipping测试（第6节）；既有16+5夹具**不重录、不手改**；生成结果不入版本控制 |全部通过，`replay-latest.json`不提交；定向测试0失败 |
| **Gate6 — Node `22.24.0` k8s/ACR契约与候选镜像冒烟** |全部 `k8s/tests/*`（`runtime-contract.test.sh`、`cache-layers.test.sh`、`build-pipeline.test.sh`、`docker-context.test.sh`、`acr-task.test.rb`）；运行配置与构建脚本内 `22.23.4`零残留扫描（排除历史夹具 `tests/replay/fixtures/provenance.json`、历史验收文档与 `.scratch/`）；干净构建候选镜像并实测 `docker run --rm <img> node -v` = `v22.24.0`；启动冒烟（`var/docker/entrypoint.sh`同步 schema、三 PM2进程 online、Temporal连接、`GET /api/`、`GET /api/public/v1/me`、`GET /`、`/auth/login`、`/oauth/authorize`含 `frame-ancestors`且无 `X-Frame-Options`）；核对 `k8s/lib/build-cache.sh`的 `base-tag`/`deps-hash`因 Node与依赖锁变化按预期刷新 |全部通过；`k8s/tests/*`0失败；镜像 `v22.24.0`；冒烟全绿。ACR任务入参 `nodeVersion=22.24.0`属部署前外部核对（第7节），不得以 Dockerfile默认值变更冒充 ACR已升级 |

###4.安全验收矩阵（Q3）

- **必测行集 =33项新 `S-*` +16项被 `refs/tags/v2.26.4..refs/tags/v2.31.0`再次触及的 v2.26.4基线回归项 =49行**；另12项未被本轮触及的既有基线（`S-C3`/`S-C4`/`S-M1`/`S-L1`–`S-L4`/`S-L6`/`S-V2`/`S-V4`/`S-V5`/`S-V10`）列指针表说明文件未改动、由全量 `pnpm test`覆盖，不重造场景。
-每行沿用 v2.26.4矩阵列：条目 ID、表面票、入口·输入·预期（按票04–09修正后定案口径）、证据分类（离线 /需库 /构建·候选镜像 /外部 /不适用）、单一被测候选 SHA、执行命令/套件、实测结果、原始日志指针。
 - **33项新 `S-*`行归属**：`04`（11：`S-27-1`/`S-28-4`/`S-28-5`/`S-30-2`/`S-30-3`/`S-30-4`/`S-31-2`/`S-31-3`/`S-31-4`/`S-F-3`/`S-F-9`）、`05`（4：`S-28-1`/`S-28-6`/`S-F-4`/`S-F-6`）、`06`（2：`S-F-7`/`S-F-10`）、`07`（6：`S-27-2`/`S-28-2`/`S-28-3`/`S-F-1`/`S-F-2`/`S-F-5`）、`08`（8：`S-27-3`/`S-27-4`/`S-27-5`/`S-27-6`/`S-27-7`/`S-31-1`/`S-F-8`/`S-F-11`）、`09`（2：`S-30-1`/`S-30-5`）。
 - **16项回归行**（以 [安全修复账本](../assets/03-security-fix-ledger.md)「`v2.26.4`安全基线回归检查表 A节」为准，15项直接项 + `S-H1`间接关联 =16）：`S-C1`/`S-C2`/`S-H1`/`S-M2`/`S-M3`/`S-M4`/`S-M5`/`S-L5`/`S-T1`/`S-T2`/`S-V1`/`S-V3`/`S-V6`/`S-V7`/`S-V8`/`S-V9`（`S-H1`与 `S-V8`计离线必过；`S-V6` autopost门禁计必过，生产 `STRIPE_PUBLISHABLE_KEY`未配的惰性行为写入部署文档；`S-M5`本地桩腿计本地必过，Azure实桶腿归部署后外部待验）。
- **内外层分界**：本地层49行本地必测项全绿才可称「代码交付完成」并落 `landing/postiz-v2.31.0`；`S-28-6`按票05零 cookie方案**已降为本地可测必过**（真机商户 iframe冒烟仅作可选外部项）；`S-F-5`离线单测必过，其 RunPod `postiz-uploader`/实桶外部腿因当前 dev `STORAGE_PROVIDER=azure`（裁剪按票07维持503）登记为**条件性不适用**，写明启用 Cloudflare/RunPod裁剪时的重开要求；`S-30-1`的 ACR `nodeVersion`入参核对归部署前外部核对（第7节）。
- **C14回归**：`optional-services-copilot`、`session-copilot-headers`、`agents-dev-settings`三测须全绿，纳入 Gate1全量测试记录。
- **两层状态术语**沿用 v2.26.4：**最终候选** =全部本地门禁通过的候选提交 SHA；**代码交付完成** =本地门禁层全绿；**安全已解决** =本地门禁层通过且外部待验登记表每一项均已关闭后才可使用的宣称。

###5.存量库升级演练与 `deployment.md`开头定论（Q6、Q10）

- **演练基线**：第一父 `refs/heads/main@658818611` schema（含私信会话、社交评论/提及全部新表与既有 `User.sendInfoEmails`/`sessionsValidAfter`列），预置跨 `Organization`/`Post`/`User`/`Integration`/`DirectConversation`/`DirectMessage`/`SocialComment*`/`AutomationRun`等代表性数据（沿用并扩展上轮 `rehearsals/12`种子）。
- **五段必跑（本机一次性容器）**：① **Path A**空库直接 `prisma db push`候选 schema；② **Path B**基线库升级，断言只新增 `Organization.autoLinkPreview boolean NOT NULL DEFAULT false`与 `Post.note text NULL`、零其他列/索引/约束变更、存量行值不变（`autoLinkPreview=false`、`Post.note=NULL`及既有数据逐行一致）、`prisma migrate diff`归零；③第二次 push输出 `The database is already in sync with the Prisma schema.`且行/目录哈希不变；④只读角色副本启动入口退出 `1`、不启动后端、零部分写入；⑤入口 +编译后端启动，`GET /api/`与 `/api/public/v1/me`返回 `200`。
- **回滚双路径实测**：升级后副本分别构造「两列全为默认值/NULL」与「已有组织 `autoLinkPreview=true`、已有帖子 `Post.note`非空」两种状态，用 `658818611`旧镜像 schema再执行 `prisma db push`，记录真实退出码、警告与入口是否拒绝启动；结论写入 `deployment.md`的 Case2。定死「**不删列、不 `--accept-data-loss`、优先前向修复；必要时按实测采用仅跳过 `prisma-db-push`的临时容器 `command` override**」，绝不假设旧镜像可无操作回退。
- **部署前硬前置**：整库备份/快照先于任何部署动作；在目标库副本先跑 `k8s/social-comment-preflight.sql`与 `prisma migrate diff`比对（`docs/social-comment-deployment-and-recovery.md`既有流程），确认表 owner角色后再执行标准发布命令；**不新增手工 DDL、不新增回填**（`autoLinkPreview`/`Post.note`不回溯填充）。
- **`deployment.md`交付与定论写法**：`deployment.md` **无论演练结果如何都在 coding收尾时交付**（`handoff.md`链接的独立部署文档，正文独立成文、面向部署者逐步可执行，不留「见代码」式指针）。演练成功 →开头写「`./k8s/publish-and-deploy.sh --deploy`足够，无额外手工数据库操作」并列强制前置（备份/快照、表 owner角色、preflight与 diff比对、不手工回填）；演练失败 →开头改列**经演练验证**的补救命令、顺序、预期输出、停止条件与回滚双路径，禁止写未经验证的方案；演练不通过且无已验证补救路径时，候选不交付。
- **`deployment.md`必备章节**：开头 `db push`定论；环境变量逐项（本轮生产维持未配置：`DISALLOW_PLUS`、`DISALLOW_DISPOSABLE_EMAILS`、`X_OAUTH_VERSION`、`MAIN_URL`、`STRIPE_*`保持未配；仅 `.env.example`/compose管道记录；`fbr-env-project`现行 dev ConfigMap只读核对无新增键——实施会话不得 apply，真实注入由用户部署时自行操作；若未来开启 Stripe，登记 MCP keyed端点402与 AI/AutoPost套餐门禁的运维后果）；部署顺序与预期日志；部署后验证命令与预期结果（`prisma db push`同步日志、三进程 online、`GET /api/`、`/api/public/v1/me`、`information_schema`两列与存量行默认值、`frame-ancestors`响应头、商户 SSO登录与父应用内嵌冒烟、历史 API key接口）；失败定位顺序与停止条件；三回滚情形（未推库前纯代码回退；已推库后不得删列、按实测双路径处理、优先前向修复；部署后验证失败先按定位顺序处置并登记受影响区间）；回滚点 = `refs/heads/main@658818611` +最终候选/落地 SHA。

###6. Temporal回放范围与定向测试（Q4）

- **既有16份原始历史 +5份 fork回执夹具不重录、不手改**：`tests/replay/fixtures/provenance.json`的 `tooling.node: "v22.23.4"`是历史录制记录，保留原值（票09 Q7定稿）；回放校验不比对它。在 Node `22.24.0`下以最终候选 SHA跑 `pnpm test:replay`（源码 bundle）与 `node tests/replay/run.mjs replay --dist`（编译产物）均须 **16/16 +5/5全绿**，并跑 `node tests/replay/run.mjs check-detection`证实 `DeterminismViolationError`可检出。
- **新增定向测试纳入门禁（不新增/覆盖旧事件历史夹具）**：
 - `postWorkflowV113`：新 `pendingData`形状（Facebook视频 AI/共同作者/地点、LinkedIn `article`）与无字段旧形状兼容；`setPostNote`、首次邮件/后续站内信通知、无 `postId`跳过跟评、重复帖 `startChild(postWorkflowV113)`；保留并扩展既有 `rehearsals/12/fb-pending-replay.spec.ts`对 `V112`在途的覆盖（新/旧 `FacebookVideoPendingData`行为）。
 - `browserPostWorkflow`与 `V101`/`V102`/`V112`：由既有5份回执与16份历史直接覆盖，冻结不动。
 - `clippingWorkflow`（v1）：保留导出、只读存量收尾与回放的定向测试；`clippingWorkflowV2`：首次真实 worker的确定性/轮询路径测试（上游无既有历史，不伪造历史夹具）。
- **外部实测归属**：RunPod `postiz-uploader`实桶（`via:'direct'`签名 URL、`ALLOWED_SOURCE_HOSTS`、Deepgram/OpenAI/RunPod密钥）、1h TTL实桶轮询属条件性外部项（第7节），不替代 Gate5。

###7.外部验证文档标准（Q5、Q10）

`external-verification.md`（独立文档，由 `handoff.md`链接）分三栏，**全部只入文档、不阻断本机代码交付与落 `landing/postiz-v2.31.0`**；仅对外宣称「安全已解决」以第二栏全部关闭为前提：

1. **部署前外部核对（阻断上线，不阻断本地代码交付）**：① ACR构建任务 `nodeVersion`入参必须为 `22.24.0`（只读核对 `fbr-env-project`调用方，不得以 Dockerfile默认值冒充）；② `publish-task-gateway-web-api`契约核对：`redirectUrl`不带 `#`且为允许的 `http(s)`（或精确 `postiz://integrations`）、不依赖 `PUT /webhooks/`隐式新建、不调用 `POST /media/save-media`（后两项已有只读核实，仍须登记确认）；③ TikTok Business App的 `user.insights`权限获批核对（未获批将阻断新连接、存量渠道出现「重新授权」提示，由用户决定是否带此后果上线）；④ `fbr-env-project`现有 ConfigMap只读核对（本轮不新增/修改键；`DISALLOW_*`/`X_OAUTH_VERSION`/`MAIN_URL`/`STRIPE_*`保持未配）。
2. **部署后外部待验（只阻断「安全已解决」宣称，责任人为用户，部署后执行）**：⑤ `S-F-5`裁剪外部腿——当前 dev为 Azure、裁剪503，按条件性不适用登记并写明启用 RunPod/Cloudflare裁剪时的重开要求（实桶验签、`ALLOWED_SOURCE_HOSTS`）；⑥ `S-28-6`真机商户 iframe渠道连接冒烟为**可选**（本地零 cookie测试已必测）；⑦ `S-M5` Azure实桶腿（上轮外部项 `#7`）；⑧ `S-H1`部署环境父应用 `merchant.connexup-dev.net` iframe嵌入（上轮外部项 `#8`）；⑨上一轮 `external-verification.md`的8项外部待验清单原样引用、状态不变（不重开不关闭）。每项沿用上轮固定格式：事项与对应 S-ID/票号、所需真实账号与环境、操作步骤、预期观察（通过标准）、需留存的脱敏证据格式与位置、关闭登记行（验收人、时间、结论）。
3. **非门禁补充实测附录（记录建议与责任，不构成交付/宣称门禁）**：真实外站链接预览抓取与分享页卡片视觉回归、真实渠道发布观察（LinkedIn文章卡、FB链接卡、Reddit无协议 URL）、生产库 `autoLinkPreview`列与 Redis `link-preview:*`跨实例一致性、真实 R2/Azure桶全链路冒烟、`local-ui-mock`浏览器演练与分享页多帖视觉回归。

###8.交付文档形态与 `C16`收口（Q7、Q8）

- **目录**：`.scratch/postiz-v2.31.0-implementation/`，至少含 `spec.md`（自包含：合并方法、逐项裁决索引、六道门禁清单、交付物清单，实施会话无需回读本图即可执行）、`issues/`、`evidence/`、`rehearsals/`、`security-acceptance-matrix.md`、`disposition-ledger.md`、`deployment.md`、`external-verification.md`、`handoff.md`。
- **语言口径**：面向部署/交接的五份文档（`security-acceptance-matrix.md`、`disposition-ledger.md`、`deployment.md`、`external-verification.md`、`handoff.md`）用英文，术语保留中文括注（与 v2.26.4一致）；票与评论用中文。
- **`handoff.md`首段两层状态声明**：Local gate layer（本地门禁层）vs External claim boundary（安全宣称边界），并含候选 SHA与双亲/树、落地压平对应关系、各门禁汇总、DB演练结论、外部验证指针、同名分支归档记录、ACR `nodeVersion`外部核对指针、Stripe未来启用后的运维后果备忘、已知未决冲突指针（预期0）、回滚点与三情形。
- **残余 `C16`收口**：集合中无上游重叠的纯定制文件（`tiktok-instagram-settings.tsx`、`rednote-browser.settings.tsx`、`media.settings.section.tsx`、`date.picker.tsx`、`checkbox.tsx`、`new-layout/logo.tsx`等）**保留定制、不经合并改写**，由 `browser-tiktok-instagram-editor.test.tsx`、`publish-options-preview.test.tsx`、`theme-brand.test.tsx`等既有测试在最终候选全绿守卫；不另开 HITL票。`C14`/`D16`分别由票08 Q6/Q7与票06 Q5定稿收口。
- **术语**：本票沿用既有术语（`GLOSSARY.md`与跨仓库 `/Users/chancetio/Desktop/Web/social-media-home/GLOSSARY.md`），未新增或改写词条；`domain-modeling`核对「重新授权」「浏览器发布渠道」「私信会话」「社交评论」「讨论」「评论者」「提及」口径与票05/07一致，无需改 `GLOSSARY.md`。

###9.对实施阶段的交接清单

-实施阶段读取本票 Answer +票04–09 Answer + `03-security-fix-ledger.md`即可执行，无需回读本图。
-实施前动作：本机切至 Node `22.24.0`；将 `refs/heads/v2.31.0`改名归档为 `archive/v2.31.0-frozen-baseline`；确认目标仓库干净（当前仅 `?? .scratch/postiz-v2.31.0-wayfinder/`未跟踪）。
-每产生新候选 SHA：重跑 Gate3安全矩阵全量；按受影响面重跑 Gate1/2/4/5/6；旧 SHA日志作废，不混用。
-交付即 coding收尾：`deployment.md`（含 `db push`定论）、`external-verification.md`、`security-acceptance-matrix.md`、`disposition-ledger.md`、`handoff.md`与证据资产全部落盘；生成的回放结果不入版本控制；不执行 `git push`。
