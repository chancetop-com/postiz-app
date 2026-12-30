# Postiz Web 的 DEV 和 UAT 发布

一个镜像包含 Next.js 前端、NestJS 后端和 Temporal 编排器。Web 与网关各用独立的 Jenkins 任务。发布 Web 不会升级网关、登记桌面版本或发送帖子。任务登记见 FBR 的 `azure/dev/build/postiz-jobs.md`。上线前由发布人核实两套 Jenkins 的网络、凭据和权限。

| 目标 | DEV | UAT |
| --- | --- | --- |
| Web 任务 | `postiz-dev` | `postiz-uat` |
| 网关任务 | `postiz-publish-task-gateway-web-api-dev` | `postiz-publish-task-gateway-web-api-uat` |
| Web 流水线 | `azure/dev/build/job-templates/postiz.groovy` | `azure/uat/build/job-templates/postiz.groovy` |
| 应用源码分支 | `main` | `master` |
| 上下文和命名空间 | `FBRDevAKSCluster`、`dev` | `FBRDevAKSCluster`、`uat` |
| 镜像仓库 | `fbrdevacr.azurecr.io/app/postiz` | `fbrdevacr.azurecr.io/uat/app/postiz` |
| 服务地址 | `https://postiz.connexup-dev.net` | `https://postiz.connexup-uat.net` |

## 日常发布

先核对本环境的备份、当前在服版本、配置以及数据库、队列和任务协议的兼容性。在对应 Web 任务选择无参数 **Build Now**。同一任务串行执行，保留 10 次记录。流水线用 `build-env` 读取 FBR 的 `main`，用 `build-postiz` 通过 SSH 检出应用分支。UAT 首发前须准备好 `master`，分支缺失时检出失败。

1. Jenkins 清空 `source` 和 `image`，从本次应用检出的 `scmVars.GIT_COMMIT` 解析 `git rev-parse --short=7` 短标签。执行节点须与镜像的 Linux 架构、glibc、OpenSSL 3 兼容，可获取依赖和 Prisma 引擎。
2. 在 `source` 执行 [build.sh](jenkins/build.sh)。复用工作区内源码之外的工具和 pnpm store，以 Node 22.24.0 和 pnpm 10.6.1 冻结安装。根 `postinstall` 用 Prisma 6.5.0 生成客户端。每次都串行构建普通 Next.js、后端和编排器。
3. [prepare-image.sh](jenkins/prepare-image.sh) 通过本地 store 离线裁剪开发依赖，保留 Prisma 客户端和引擎，将生产依赖、编译结果、公开资源以及[固定 Dockerfile](jenkins/Dockerfile)放入独立的 `$WORKSPACE/image`。Jenkins 用此目录调用 `az acr build`，由 Azure 容器注册表（ACR）按 Dockerfile 组装运行镜像并推送短标签和 `latest`。静态资源随镜像交付，CDN 保持不变。
4. 仅在 `db-migration` 将本环境的 Secret Text `postiz-database-url` 绑定为 `DATABASE_URL`。把 `$WORKSPACE/postiz-tools/node_modules/.bin` 放到 PATH 首位，在同一源码目录直接执行 `pnpm run prisma-db-push`。两边都支持已建空库，保留 Prisma 数据丢失保护。失败即停止，不换镜像。不要输出连接值、重置数据库或自动接受数据丢失。
5. Jenkins 用现有服务账号执行 `kubectl set image`，只把本命名空间已有 `deployment/postiz` 的 `postiz` 容器改为短标签。无需额外 kubeconfig。任务按命令退出码结束，成功只说明更新已提交。滚动期间下一次任务仍可运行，必须通过自己的数据库阶段。记录实际检出的提交、标签和配置，另按下文核对实际运行摘要与接流量情况。

镜像首次启动和重启均只准备 GTM、像素脚本，启动 nginx 和 PM2，不同步数据库。本地 `Dockerfile.dev` 仍使用独立开发命令 `pnpm run pm2` 同步开发库。

## DEV 首次切换

两个应用都使用本命名空间的 FBR 业务 Redis DB 0。Web 为 `REDIS_URL=redis://redis:6379/0`，网关为 `GATEWAY_REDIS_URL=redis://redis:6379/0`。键和频道只加一次 `postiz:`。先确认 `redis.dev.svc.cluster.local` 可用，核对备份、原数据库和卷，再冻结写入、排空旧消费者并按原 `workflowId` 核对回执。

1. 两个旧应用都缩至零副本，确认全部退出且不会被自动拉起。禁止跨 Redis 实例滚动，即使旧应用已经接入 Jenkins 也要停机。
2. 保持零副本，更新 FBR `azure/dev/kube/resource/app/postiz/` 下 `04` 与 `05` 的完整应用模板，确认两者都指向本环境 FBR Redis。
3. 依次在网关任务和 Web 任务选择 **Build Now**。两项成功后才各恢复 1 副本。核验真实连接、Temporal、工作区、草稿、排程、媒体、任务回执及无发帖自检，分批恢复写入。
4. 旧 Redis 保留至观察结束。禁止搬键、清库、双写或自动清理。后续回收由发布人另行确认和执行。

## UAT 首次创建

先准备本命名空间的依赖、凭据和配置，核对独立的 `redis.uat.svc.cluster.local`、`postiz` 和 `gateway` 两库及归属。已有卷或初始化中断时先核对现场，缺库、角色或权限时停止并保留卷。

按 FBR `azure/uat/kube/resource/app/postiz/` 的 `04` 与 `05` 应用清单以 `latest` 各创建 1 副本。这时可能短暂拉取镜像失败或 Pod 异常。先在网关任务选择 **Build Now**，成功后运行 Web 任务，再核验就绪、私网访问和业务。首装失败没有上一版可退，保留已初始化的数据和脱敏证据，核实完成进度后再修复。

## 发布后核验

使用对应环境已核实的操作人上下文。DEV 先设 `namespace=dev`，UAT 先设 `namespace=uat`。下面的只读检查由发布人单独执行，不阻塞下一次部署。

```sh
case "${namespace:?}" in dev|uat) ;; *) exit 2 ;; esac
kubectl --context FBRDevAKSCluster -n "$namespace" get deployment postiz \
  -o jsonpath='{.spec.template.spec.containers[?(@.name=="postiz")].image}{"\n"}'
kubectl --context FBRDevAKSCluster -n "$namespace" get pods -l app.kubernetes.io/name=postiz \
  -o custom-columns='NAME:.metadata.name,READY:.status.containerStatuses[*].ready,IMAGE:.status.containerStatuses[*].image,ID:.status.containerStatuses[*].imageID,EXIT:.metadata.deletionTimestamp'
kubectl --context FBRDevAKSCluster -n "$namespace" get endpointslices -l kubernetes.io/service-name=postiz
```

对照任务记录、实际运行摘要和受控配置版本。仅配置 HTTP 就绪探针 `GET :5000/health-check`，初始延迟、超时和周期各 10 秒。前端、后端 `/api/` 和编排器对 Temporal 命名空间的检查必须全部通过。确认新 Pod 连续就绪 10 秒、旧 Pod 退出和服务端点变化。另用无发帖工作流验证队列消费，按[滚动升级时核对已打开的页面](#滚动升级时核对已打开的页面)检查懒加载、接口及已保存的草稿。不给滚动或端点另设等待时限。仅记录脱敏结果，未测项目单列。

`WORKER_CONCURRENCY_DIVIDER` 默认为 1，`EXCLUDE_QUEUE` 默认不排除队列。滚动时新旧 Worker 可同时消费，X 和 Reddit 总并发上限可能分别从 10、1 升至 20、2，需留意平台限流。运行时可设置除数或为不同 Worker 组指定逗号分隔的排除队列，确保每条必需队列仍有消费者。详见[就绪检查、Temporal 队列交接与排障](./temporal-rolling.md)。

## 异常与人工恢复

- 数据库连接、权限、同步失败或结果不明时，不更新镜像。保留已提交的数据，检查实际差异与当前版本兼容性，查明原因前不要重试。
- 数据库成功而换镜像失败时，先核对 Kubernetes 的实际镜像、服务版本能否继续读写新结构及接续任务，再决定修复或重新执行正常发布。
- 启动、就绪、队列消费、回执或其他业务检查异常时，暂停受影响的升级，只保留连接同一业务 Redis 且兼容的在服 Pod，排查事件、脱敏日志及在途工作。遇到跨环境、工作区错配或误发立即停止相关操作。发帖结果不明时按原 `workflowId` 对账，保留待核对状态，禁止重发。
- 人工回退只选该环境**实际验证过**的镜像和兼容配置。确认其启动不会同步旧 schema，能处理当前表结构、Redis 键、协议和工作流。兼容性未知或缺少证据时停止，先制定修复方案。禁止推送旧 schema、自动降库、清空共享数据或恢复已过期的临时状态。

对照实际运行过的镜像摘要，核实本环境仓库的应用短提交号标签仍指向已验证版本。标签被覆盖或无法核实时停止恢复，禁止使用 `latest`。先恢复兼容配置，保持本命名空间的业务 Redis，DEV 不得回连旧专用实例。在新 Bash 中将 `namespace` 设为已核实的 `dev` 或 `uat`，将 `previous_tag` 设为该短提交号。

```bash
set -euo pipefail
case "${namespace:?}" in
  dev) repo=app ;;
  uat) repo=uat/app ;;
  *) exit 2 ;;
esac
[[ "${previous_tag:?}" =~ ^[0-9a-f]{7,40}$ ]] || exit 2
kubectl --context FBRDevAKSCluster --namespace "$namespace" set image deployment/postiz \
  "postiz=fbrdevacr.azurecr.io/$repo/postiz:$previous_tag"
```

恢复后复核实际版本、就绪、队列、回执和桌面连接，单独记下结果。

## 本地 Docker 验证

在仓库根目录运行 [`./k8s/build-local.sh`](build-local.sh)，只在本机生成候选镜像和构建记录 `k8s/BUILD_PROVENANCE.json`。DEV 和 UAT 统一通过对应 Jenkins 任务的 **Build Now** 发布。任务从应用分支重新检出并编译，不读取本地镜像或构建记录。

- 默认要求工作树干净，镜像名为 `postiz-candidate:<提交号前 12 位>`。`--tag NAME` 可指定本地镜像名。
- `--allow-dirty` 将未提交的改动及未被忽略的新文件纳入快照，默认标签加 `-dirty`，构建记录包含工作树摘要。
- `--rebuild-cache` 重建三个缓存层并刷新 Node 基础镜像。可用 `DOCKER_DEFAULT_PLATFORM` 指定平台。

本地构建只获取一次源码快照，以仓库根目录为上下文，按 [.dockerignore](../.dockerignore) 过滤文件。开发镜像的过滤规则见 [Dockerfile.dev.dockerignore](../Dockerfile.dev.dockerignore)。历史方案见 [ADR-0001](../docs/adr/0001-acr-layered-build-cache.md)。

## Ingress client addresses

The bundled nginx appends its TCP peer to `X-Forwarded-For`. The API trusts the
local nginx hop. When an ingress or load balancer fronts nginx, set
`POSTIZ_TRUSTED_PROXIES` to a comma-separated list of the proxy IPs or CIDRs
the pod actually sees. Each trusted proxy must append the peer it observed or
overwrite the header with that peer. Express walks the chain from the socket to
the first untrusted address for public request quotas. Use ranges dedicated to
trusted proxies so other workloads cannot supply the client address.

## Local Docker cache

The [local Dockerfile](Dockerfile) supports three reusable stages.
The `deps` stage installs frozen workspace dependencies and generates Prisma.
Both the compiler and the production dependency prune use that install. The
`runtime-deps` stage checks the pruned Prisma client, CLI and engines on the
slim OS base. The final stage adds the compiled applications and runtime files.

Local builds select the `base`, `deps` and `runtime-deps` targets of the
same Dockerfile. Local cache tags include the build inputs and target platform.
The recipe hash stops at the target stage. Changes to application packaging keep
the cached dependency targets reusable. The runtime-deps tag includes its own
recipe and resolved parent IDs so an interrupted
refresh can resume with matching parents. Set `DOCKER_DEFAULT_PLATFORM` to
override the Docker daemon's native architecture.

The local GTM asset `apps/frontend/public/g.js` is excluded from both image
contexts. When `NEXT_PUBLIC_GTM_ID` is configured for a deployment, its
entrypoint fetches the matching script before Next starts. A failed download
leaves analytics disabled for that start and allows the application to run.

## Runtime Contracts & Compilation Behavior

- **Frontend**: uses plain Next.js output (no `output: 'standalone'`), started
  with `next start -p 4200` from `/app/apps/frontend` via the hoisted binary
  `/app/node_modules/next/dist/bin/next`. For local Docker builds, set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` for a build
  with Sentry sourcemap uploads. Classic Docker compiles the frontend once
  with sourcemaps. A separate container uploads the matching files for the
  source commit, then classic packages those compiled bundles and removes the
  private maps from the runtime image. Only the upload container receives the
  token. A Sentry service error logs a warning and the image build continues.
  Without a token, the standard build skips production browser
  sourcemaps. Development retains the Next.js default sourcemaps.
- **Backend & Orchestrator**: `tsconfig.build.json` disables unused `.d.ts`
  declaration emission while retaining `.js.map` sourcemaps for runtime stack
  traces. Workspace builds remain serial (`--workspace-concurrency=1`) to stay
  within 2 vCPU / 4 GB heap limits.
- **Three processes & healthcheck**: `nginx` listens on port `5000` (proxying
  `/api/` to `backend` on `3000`, serving `/uploads/`, and proxying `/` to
  `frontend` on `4200`) alongside `pm2-runtime ecosystem.config.cjs` running
  `backend`, `frontend`, and `orchestrator`. `HEALTHCHECK` probes
  `http://127.0.0.1:5000/health-check` for Next, the backend and the Temporal worker.
- **Startup** prepares runtime assets and launches the application. Jenkins
  handles schema synchronization before deployment.

### Runtime Configuration (Zero `NEXT_PUBLIC_*` Build Args)

No `NEXT_PUBLIC_*` value is baked into any image. Server components in
`apps/frontend/src/app/*/layout.tsx` read `process.env` at request time and
deliver public values to client modules through `VariableContext`. Changing a
ConfigMap or Secret changes take effect when pods restart. The local build
reads its toolchain pins from the source snapshot.

### Local Provenance (`k8s/BUILD_PROVENANCE.json`)

Every `build-local.sh` run writes gitignored `k8s/BUILD_PROVENANCE.json`
(schema v2) recording `imageTag`, local `imageId`, `published: false`,
`registryDigest: null`, target OS/architecture, source commit/ref/worktree state
and digest, resolved `cacheLayers` (`baseTag`, `depsHash`, image IDs, and
`hit`/`built`/`rebuilt` status), SHA-256 digests of repository-root build
inputs and pinned toolchain versions (`node`, `pnpm`, `prisma`). The recorded
Node base references have null upstream digests and IDs. The observed image
IDs belong to the Postiz cache layers. GTM is acquired at startup, so the
candidate records an empty `generatedAssets` list.

## Verification

Offline contract and CLI orchestration suites (fast; require no Docker, ACR, or
Kubernetes access):

```bash
pnpm exec vitest run tests/startup-sync.test.ts tests/web-readiness.test.ts
./k8s/tests/jenkins-build.test.sh
./k8s/tests/cache-layers.test.sh       # cache keys, required inputs and worktree validation
./k8s/tests/build-pipeline.test.sh     # local Docker build with CLI stubs
./k8s/tests/runtime-contract.test.sh   # toolchain pins, no NEXT_PUBLIC_* build args, plain Next, PM2, healthcheck
```

With a local Docker daemon, cached `postgres:17-alpine` and the pinned
Postiz dependencies, run `./k8s/tests/jenkins-postgres.test.sh` for PostgreSQL
initialization, repeat synchronization and data-loss protection. The fixture
uses private copies of Prisma and generates the client on successful pushes.

With a local Docker daemon, run `./k8s/tests/docker-context.test.sh` to check
which files Docker includes for local and development builds. It exports
two scratch images from synthetic files to a temporary directory.

To verify cache reuse on a local Docker daemon, run `./k8s/build-local.sh`
twice from a clean checkout. Compare the cache layer IDs and hit status
in `k8s/BUILD_PROVENANCE.json` after each build.

## Not a Verification Shortcut

- Static checks and local container builds do not replace full end-to-end
  runtime verification (three-process startup, `/health-check` readiness, database
  schema sync, media persistence across restarts, and Temporal workflow
  compatibility).

## 滚动升级时核对已打开的页面

这是 DEV、UAT 各自的业务验收。只在已有兼容版本的日常滚动升级时执行，结果单独记录，不给 Jenkins 增加等待、超时或人工确认步骤。

1. **升级前**记录当前版本 A 和候选版本 B 的提交、镜像摘要、配置版本及实际 Pod。打开隔离商户的日历，在浏览器网络面板保留请求记录并禁用缓存。保存一份有辨识标记、不含自动化规则的测试草稿，确认保存成功。留出两个会请求不同脚本、样式的功能，暂时都不要打开。
2. **两版并存时**在原标签页打开第一个功能。检查本次确实首次请求了相应的 JS 和 CSS，响应成功且类型正确、样式生效，接口返回该工作区的预期数据。确认页面可见、操作有效、重新读取的草稿内容一致。记录实际接流量的版本。若错过重叠期或只看到缓存命中，注明未验证。
3. **确认旧 Pod 退出后**在同一页面打开第二个尚未加载的功能。再次检查新请求的脚本、样式、字体、图片和接口。不能出现资源 404、脚本错误、白屏、自动重载或已保存内容丢失。修改标记，再次保存，另开新版页面重新打开同一草稿并核对新标记和草稿状态。全程不要发布。
4. **记录与处理**只记录两版身份、操作、状态码、资源类型和结果，不记录敏感请求信息或业务正文。缺失资源、接口不兼容或内容有误时暂停受影响的升级，保留可服务的旧 Pod，核对对应构建文件、环境前缀、存储权限和实际运行版本。仅在确认兼容时按本指南恢复已验证的镜像和配置。

### 资源保留范围

镜像仍带完整的 Next.js 产物，CDN 保持原状。Next 在启动时使用[本环境的 Azure 配置](../docs/azure-media.md)，仅保留 `.next/static` 中的公开脚本、按构建号区分的浏览器清单、CSS、PNG 及 WOFF、WOFF2、TTF 字体。不要保留源码映射、原始 TypeScript 或服务端文件。DEV 使用 `postiz/dev/.postiz-next/static/`，UAT 使用 `postiz/uat/.postiz-next/static/`。此目录与工作区及私信目录分开，禁止写入商户数据。浏览器继续请求同源的 `/_next/static/`。容器有文件时直接返回，缺失时才由服务端读取本环境的保留文件。

同一路径只允许创建或复用字节相同的文件。应用需要对应目录的创建和读取权限。持完整 Blob 地址的人可以匿名读取这些公开文件。存储不可用、路径配置错误或同名内容冲突时，新前端无法正常启动，先核对故障并保留原文件。上线、重启和回退都不清理保留目录，也不要给它设置按天数或版本数自动删除的规则。仍有旧页面或可能回退时都需要这些资源。保留了资源也仍要检查接口兼容性。

只有启用了资源保留的版本才会写入自己的文件。全新首装没有旧页面可验，首次 DEV 切换按维护窗口完成，切换前从未写入的文件无法补读。首次切换后重新打开页面，后续升级再做上述两阶段检查。

### 本地复现

在仓库根目录使用已安装的项目依赖和本机测试用 Chromium，可通过 `CHROMIUM_PATH` 指定浏览器可执行文件。

```sh
pnpm exec node k8s/tests/open-page.test.mjs
```

测试在仓库临时目录中为完整的 Postiz 前端添加隔离的草稿页和本地接口，再用默认 Turbopack 串行构建两版。每版通过制品校验后以 `next start` 启动。测试复用实际的请求、草稿转换和预览代码，使用本机 Blob 替身。检查输出中的两份 `BUILD_ID`、两版交替响应和退出后的请求。正常流程不得有资源 404。负对照中，移除旧脚本会使另一个旧标签页收到 404，跨环境读取和非公开文件也应被拒绝。同名内容冲突时，前端就绪探测应失败。此项不验证线上入口、云端存储策略或真实商户数据。
