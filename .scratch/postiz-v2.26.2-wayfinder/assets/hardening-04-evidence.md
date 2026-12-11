#04四处加固在合并树上的取证记录

在隔离克隆 `/tmp/postiz-wf01`的投影基上新增 worktree `/tmp/postiz-wf04`（`trial/projection`，未写 `main`），对第二父 `4a398a46`（v2.26.2提交）执行 `git merge --no-ff --no-commit`：26条冲突与 `01`一致。本票四项的合并落点如下。

##一、`/public/stream`（`apps/backend/src/api/routes/public.controller.ts`）

**合并结果：无冲突，Git自动合并**。上游的类型固定 hunk落在定制 `if (!r.ok)`之后，定制保留了自己的扩展名白名单、`Range`转发与416分支。

|部位 |合并树 |归属 |
| --- | --- | --- |
|扩展名白名单 | `['mp4','mov','m4v','webm']`（`:246`） |定制（`8ee3daf4a`） |
| `Range`转发、416分支、`206`状态 |保留（`:262`、`:302-306`、`:325`） |定制 |
|响应类型 | `Content-Type: video/mp4` + `nosniff` + `CSP: default-src 'none'; sandbox`（`:313-315`） |上游 |
| `Accept-Ranges` |仅在上游有该头时转发（定制形态），非上游的 `?? 'bytes'` |定制 |

**浏览器实测**（Chrome158.0.8127.108 headless，CDP；测试页 `<video preload=metadata>`；服务端按合并树 `:313-325`逐字节复刻响应头）：

|输入 |实际服务类型 |结果 |
| --- | --- | --- |
| H.264 `.mp4` | `video/mp4` | `loadedmetadata duration=2.00` |
| H.264 `.mov` | `video/mp4` | `loadedmetadata duration=2.00` |
| VP9 `.webm` | `video/mp4` | `loadedmetadata duration=2.00` |

**攻击面**（HTML内容、文件名以 `.mp4`结尾）：

|响应形态 |顶层导航结果 |
| --- | --- |
|修复前（反射 `text/html`） | `document.title = ATTACKER-RAN`，正文渲染 →脚本在该源执行 |
|合并后（`video/mp4`+`nosniff`+CSP） | `document.title = ""`，正文为空 →未执行 |

**Range**：`Range: bytes=0-1023` → `206 Partial Content`，`Content-Range: bytes0-1023/11401`，`Content-Length:1024`。

**未覆盖**：Safari／Firefox未测（本机只有 Chrome）；`.m4v`未单独测（与 mp4同容器）；`video/quicktime`标签在合并后不再出现，Safari对 `.mov`的播放依赖容器嗅探而非 MIME。

##二、`/copilot/*`非 JSON拒绝（`apps/backend/src/main.ts`）

**合并结果：无冲突，上游中间件自动插入**，位于 `app.useGlobalPipes`之后、`json({limit:'50mb'})`之前（合并树 `:45-54`）。Express实测版本5.2.1，`{*splat}`通配符语法可用。

|请求 |状态码 |
| --- | --- |
| `POST /copilot/x`，`Content-Type: text/plain;application/json` | **415** |
| `POST /copilot/x`，`Content-Type: application/json` | **200** |

**未覆盖**：真实 CopilotKit客户端的全部请求形态（`/copilot/chat`、`/copilot/agent`的浏览器调用均为 JSON，但未连真实前端跑一遍）；MCP端点不在 `/copilot`前缀下，不受影响。

##三、Sentry环境

-合并树里**两处文本冲突**：`apps/frontend/src/sentry.server.config.ts`、`sentry.edge.config.ts`。冲突两侧分别是定制的三参调用与上游的两参调用。
-合并后的助手 `libraries/react-shared-libraries/src/sentry/initialize.sentry.server.ts`是**定制三参签名**（上游该文件未改，无冲突）。上游两参调用能编过是因为少传参，但会丢掉 `releaseVersion`。
-后端 `libraries/nestjs-libraries/src/sentry/initialize.sentry.ts:195`已自动并入上游 `SENTRY_ENVIRONMENT || NODE_ENV || 'development'`。
-纯机械解法：第一个实参改为 `process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV`，第三个实参保留 `NEXT_PUBLIC_APP_VERSION`。

##四、Facebook像素加载回退

**合并结果**：`facebook.component.tsx`无冲突——定制的 `useVariables().facebookPixel`与 `/f.js`保留，上游的 `t.onerror`回退自动并入（合并树 `:17`）。同时：

|项 |合并树 |
| --- | --- |
| `apps/frontend/public/f.js`（定制已tracked的523KB副本） | **删除**（`D`，上游删除） |
| `apps/frontend/scripts/fetch-pixels.mjs` |新增 |
| `apps/frontend/package.json` | `postinstall`/`prebuild`执行 `fetch-gtm.mjs && fetch-pixels.mjs` |

**`/f.js`在部署镜像里是否存在**：
- `fetch-pixels.mjs`只在 `NEXT_PUBLIC_FACEBOOK_PIXEL`有值时下载；无值时打印 skip。
- `Dockerfile.dev`只传 `NEXT_PUBLIC_VERSION`一个 ARG；`**/.env`被 `Dockerfile.dev.dockerignore`排除，脚本读不到根 `.env`。
- `k8s/build-local.sh`注释明确「No NEXT_PUBLIC_* value is baked into any image: the runtime reads the deployment's ConfigMap/Secret」；`k8s/BUILD_PROVENANCE.json`的 `publicBuildConfig.NEXT_PUBLIC_FACEBOOK_PIXEL`为空串。

→按现仓库的构建设定，镜像内**不会有** `/f.js`；`page.tsx`/layout读的是服务端 `process.env`，像素可在运行时由 ConfigMap打开。

**回退行为实测**（同一 headless Chrome；本地复刻合并后的 `t.onerror`片段，把回退地址换成本地可观测脚本）：`/f.js`返回404时 `onerror`触发、追加脚本并执行（`title=FALLBACK-LOADED`）。即：运行时打开像素但镜像无 `f.js`时，会回退到 `connect.facebook.net`——可加载时像素正常，被广告拦截器拦时像素静默丢失（`fbq`队列不再刷新）。

**未覆盖**：真实 `connect.facebook.net`可达性与拦截器行为（属实施验收）。

##五、本票没有做的

-合并树**没有**跑 typecheck／单测（该 worktree无 `node_modules`；全树依赖在 `01`的试算环境里）。四项涉及的代码改动本身无类型契约变化，但 sentry冲突未解前会直接编译失败——这是「必须解」而非「可选」的证据。
-未启动完整 Nest应用：第一、二项的 HTTP行为是在复刻合并代码路径的 harness上测的（头与中间件逐字一致），不是完整 AppModule。
