# 裁决数据库升级、Node 22.24.0 依赖与构建运行环境

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: wayfinder-09
Blocked by: 01, 02, 03

## Question

逐项裁决数据库 Schema、依赖锁文件、Node `22.24.0` 运行时与后端启动入口的冲突与兼容（含 [建立 v2.27.0–v2.31.0 上游安全修复账本](03-security-fix-ledger.md) 中归属本票的全部安全条目；冲突基线见 [试算完整合并并盘点冲突](01-trial-merge-inventory.md) 与 [盘点冻结基线定制功能与代码落点](02-custom-feature-inventory.md)），涉及：`libraries/nestjs-libraries/src/database/prisma/schema.prisma`（叠加 `Organization.autoLinkPreview Boolean @default(false)` 与 `Post.note String?` 到含私信/评论新表的存量库）、`package.json`、`pnpm-lock.yaml`（含 `disposable-email-domains-js`、`fakefilter` 及离线镜像缓存影响）、`Dockerfile.dev`、`docker-compose.yaml`、`.env.example`、`k8s/Dockerfile`、`k8s/tests/*`、`tests/replay/fixtures/provenance.json`、`apps/backend/src/main.ts`（`+35/-35` 对照 SAU 回调、非阻断 MCP 启动、私信/评论启动钩子等）。

重点核对：`v2.30.0` Node `22.24.0` 安全版本如何同步到定制构建链路（`k8s/Dockerfile`、`k8s/tests/*`、ACR 缓存键及本地测试基线）、存量库（含私信/评论模型）执行 `prisma db push` 的两列叠加默认值与回滚行为、新增可选环境变量（`X_OAUTH_VERSION`、`DISALLOW_PLUS`、`DISALLOW_DISPOSABLE_EMAILS` 等）在生产/测试的默认取值与 `fbr-env-project` 只读核对、`docker-compose.yaml` 变更与 `S-V8` 端口绑定断言等。

**HITL 规则**：使用 `grilling` + `domain-modeling`；每处行为/安全/隐性合并冲突必须以「**现在的行为 / 上游的行为 / 推荐方案与理由**」呈现由用户决定，不得静默拍板。

## Comments

- `wayfinder-09` 认领（前沿首位：07/08 已被其他会话认领，10 仍被阻塞）。已按冻结基线 `658818611` refresh 事实：`k8s/Dockerfile:3` 等 9 处 `22.23.4` 锚点仍在、`schema.prisma` 两列尚缺、入口脚本每次启动自动 `prisma db push`、`build-app.yaml` 的 `nodeVersion` 由 ACR 调用方以 `.Values.nodeVersion` 注入（`fbr-env-project` 仓内无该字面量）。Q1–Q8 已呈报用户待裁，裁决后回填 `## Answer`。
- Round 1 裁决：Q1/Q3/Q4/Q5/Q6/Q8 按推荐；Q2/Q7 用户追问后以新证据复核中（见下两条核实，随_round 2 确认后一并回填 `## Answer`）。
  - Q2 核实：上游 `refs/tags/v2.31.0` 全树无任何 `migration` 路径、无 `prisma/migrations` 目录；上游 `package.json` 本身即以 `prisma-db-push`（`prisma@6.5.0 db push`）为版本演进方式，与定制入口脚本一致——`db push` 是上游原生机制，非 fork 简化。
  - Q7 核实：`provenance.json` 无 Deno 字段；`tooling.node` 由生成器在录制时写入当时的 `process.version`（`tests/replay/lib/paths.mjs:38`），回放校验（`replay.mjs:84-149`）从不比对该字段与当前 Node 版本。手改该字符串会与同文件 `generatedAt`/`candidate.commit`/`lockfileSha256` 自相矛盾；正确升级路径是在 `22.24.0` 下重跑生成器整份重录。

## Answer

本票经三轮 HITL裁决达成一致（Round1：Q1/Q3/Q4/Q5/Q6/Q8按推荐；Round2：Q2经「上游有无 migration体系」追问核实后按推荐；Round3：Q7经「provenance.json还有用吗 /上游没有这些吧」追问核实后定为保留历史记录不手改、门禁要求在 Node22.24.0下16/16 +5/5全绿）。主归本票安全条目 `S-30-1`（Node `22.24.0`）、`S-30-5`（两依赖与锁文件），并承接票 04 的 `cors.config.ts` 单一真源在 `main.ts` 的落地、票 05 的 `connect-browser-token` 头、票 06 的 `X_OAUTH_VERSION` 默认关口径。逐项裁决如下：

### 逐项裁决（Q1–Q8）

1. **Q1 — Node `22.24.0` 全链路同步（`S-30-1`）**：仓库内 9 处锚点全量升至 `22.24.0`——`package.json:10` `engines.node` 与 `Dockerfile.dev:1`（随上游）、定制独有 `package.json:297` `volta.node`、`k8s/Dockerfile:3` `ARG NODE_VERSION`、`k8s/tests/acr-task.test.rb:20,36`、`k8s/tests/build-pipeline.test.sh:97` toolchain 断言与 `:660` 负例样本（改 `node:022.24.0` 保非法语义）、`k8s/tests/lib/fixture.sh:68`；`k8s/tests/cache-layers.test.sh:66` 变异样本改为 `22.24.0→22.24.1`（保留「改版本必变 base-tag」意图）、`:181` override 串同步为 `node22.24.0-pnpm10.6.1-…`；`runtime-contract.test.sh` 动态读取 `EXPECTED_NODE` 无字面量改动但必须绿。`docs/social-comment-deployment-and-recovery.md:9` 同步，历史验收文档不回改。**ACR 外部核对**：`k8s/build-app.yaml` 以 `.Values.nodeVersion` 注入，`fbr-env-project` 仓内无该字面量，调用方入参必须跟随 `22.24.0`——登记为实施阶段外部核对项（交票 10 交接），不得以 Dockerfile 默认值变更冒充 ACR 已升级。验收：运行配置/构建脚本内 `22.23.4` 零残留（历史夹具 `provenance.json`保留原值、不在扫描内，见 Q7）、`k8s/tests/*` 全绿、候选镜像 `node -v` 输出 `v22.24.0`。
2. **Q2 — Schema 两列与 `prisma db push`（含回滚）**：经追问核实，上游 `refs/tags/v2.31.0` 全树无 `migration` 路径、无 `prisma/migrations`，上游 `package.json` 本身即用 `prisma-db-push`，故沿用仓内既有 `db push` 演进（入口脚本每次启动自动 push），不引入 migration 体系。`Organization.autoLinkPreview Boolean @default(false)` 与 `Post.note String?` 原样接纳：唯一文本冲突 hunk 手工解决（保留定制列对齐与 `browser*`/`directMessageLabels` 关联，插入新列），`Post.note` 与定制 `Post.browser*` 干净交织；`BrowserPostOccurrence.note`（`schema.prisma:622`）为不同表，不动。`false` 默认保证存量与新建组织均默认关（启用语义归票 07，仅定列与默认值）。**回滚定死**：两列仅加列、前向 push 无数据丢失；但旧镜像入口会对旧 schema 再 push，存在删新列风险——部署前整库备份/快照为强制前置，且「加列→回滚」双路径先在副本库（含私信/评论新表）实测，回滚以实测为准（交票 10 双路径演练）；部分变更残留与启动中止行为沿用 `docs/social-comment-deployment-and-recovery.md` 既有恢复流程。
3. **Q3 — 新增依赖与离线镜像（`S-30-5`）**：`disposable-email-domains-js@^2.9.0`、`fakefilter@^1.1.1759` 按上游自动合并结果原样接纳（锁文件 +16/−0、零传递依赖），不额外钉版；供票 04 的 `isDisposableEmail`（含不含 `@` 返回 `false` 的边界）使用。实施验收：`pnpm install --frozen-lockfile` 通过、两包可导入、离线/ACR 镜像缓存包含两包（锁文件变化刷新 deps 层属预期）。
4. **Q4 — `main.ts` 落地形态**：定制结构与顺序原样保留（`getCorsOptions()`、`configureTrustedProxies`、MCP 非阻断 `.catch`、`/copilot` 415 守卫、`json({limit:'50mb'})`、raw-body 双路径 `/public/automations` 与 `/public/direct-messages/tiktok-business`、Swagger `publicPostSchemas()`、SAU 浏览器发布回调、`unhandledRejection`），只做两处嫁接：(a) `cors.config.ts` 保持单一真源并升级为按路径委托——`MAIN_URL` 仅放行 `/public/t`（票 04 定稿，含尾斜杠归一化、不加 `FRAME_ANCESTORS_EXTRA`），`allowedHeaders`/`exposedHeaders` 补票 05 的 `connect-browser-token`，`FRONTEND_URL` 与 `CANVA_APP_ORIGIN` 语义不变；(b) Copilot 数组项上限守卫（`S-31-1`）紧跟现有 `json 50mb` 中间件之后、仅作用于 `/copilot/{*splat}`（阈值 10,000 与 413 语义归票 08，落位顺序在本票定死），raw-body 两路径不受影响。
5. **Q5 — 环境变量生产默认**：合并只落管道（`.env.example` 新增注释 `#DISALLOW_PLUS=true`、`#DISALLOW_DISPOSABLE_EMAILS=true` 与空值 `X_OAUTH_VERSION/X_CLIENT_ID/X_CLIENT_SECRET`，与定制变量取并集），生产保持未配置 = 全部默认关（`DISALLOW_*` 行为口径归票 04：`=== 'true'`、注册分支、默认关；`X_OAUTH_VERSION` 未设即 OAuth 1.0a，归票 06），不借合并改 `fbr-env-project` ConfigMap（现行 dev 已核对未配置 `DISALLOW_*`/`X_OAUTH_VERSION`/`MAIN_URL`/`STRIPE_*`）；启用任一开关须另行登记协同变更。`MAIN_URL` 生产未配、仅本地 compose 保留 `localhost:4007`（开发专用）。
6. **Q6 — `docker-compose.yaml` 与 `S-V8`**：接纳上游三行透传（`X_OAUTH_VERSION/X_CLIENT_ID/X_CLIENT_SECRET: ''`），实施时断言端口绑定段与现行逐字一致（含 `127.0.0.1` 绑定），`S-V8` 不回归。
7. **Q7 — `provenance.json`的 `tooling.node`是历史录制记录，保留原值不手改**：经核实，`refs/tags/v2.31.0`无任何 `tests/`或回放夹具，整个 `tests/replay/`（55文件）与240个定制测试均为 fork自建；`tooling.node`仅由生成器写入录制时的 `process.version`（`tests/replay/lib/paths.mjs:38`），回放断言（`replay.mjs:84-149`）不比对它与当前 Node版本，事件历史与 Node版本无关。手动改成 `v22.24.0`会与同文件 `generatedAt`/`candidate.commit`/`lockfileSha256`自相矛盾，等于伪造溯源。**裁决**：保留原值不手改；Node `22.24.0`的硬要求改为「`pnpm test:replay`在 Node `22.24.0`下跑出16/16原始历史 +5/5定制回执全绿」（`docs/preservation-contract.md` guarded门禁），Q1的「`22.23.4`零残留」扫描口径限于运行配置与构建脚本、不含历史夹具；是否在 `22.24.0`下整份重录夹具（`node tests/replay/run.mjs generate`，连带刷新 `tooling.node`）并入票10对新工作流 `postWorkflowV113`/`clipping.workflow.v2`的 Temporal回放评估一并决定。`provenance.json`本身仍被 `pnpm test:replay`依赖、不可删。
8. **Q8 — 机械项打包**：`Dockerfile.dev:1` 随上游升版、`.env.example` 上游 hunks（clipping 注释更新 + 新增变量行）与定制并集干净合入、部署文档版本字符串同步、历史文档与 `.scratch/` 不回改。

### 路径归属核对（供实施阶段与票 10 对账）

- **本票主归**：`schema.prisma`（两列落地与 `db push` 演进；`autoLinkPreview` 启用语义归票 07、`Post.note` 写入/清空语义归票 06）、`package.json`/`pnpm-lock.yaml`（Node 锚点、两依赖）、`Dockerfile.dev`、`k8s/Dockerfile`、`k8s/tests/*`（9 锚点中除 `package.json`/`Dockerfile.dev` 外的定制侧）、`docker-compose.yaml`（X 透传三行）、`.env.example`（新增变量与 clipping 注释 hunk）、`tests/replay/fixtures/provenance.json`（保留原值不手改；`pnpm test:replay`须在 Node22.24.0下16/16 +5/5全绿；是否重录由票10定）、`docs/social-comment-deployment-and-recovery.md:9`（版本字符串）。
- **连带落地**：`apps/backend/src/main.ts`（Q4 两处嫁接的落位，语义分属票 04/05/08）、`apps/backend/src/cors.config.ts`（单一真源按路径委托，票 04 定稿、本票落地形态）。
- **回归保护**：`S-V8` 端口绑定（Q6 断言）；`S-30-1`/`S-30-5` 验收口径见 Q1/Q3。`fbr-env-project` 只读边界：ACR `nodeVersion` 入参为实施阶段外部核对项，环境开关启用须另行协同。
