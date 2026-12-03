# 商户菜单、评论自动化与可选服务的三版对照

下文的 B 为官方 v2.26.0（`132859f3`），M 为选定 main（`8ee3daf4`），U 为官方 v2.26.1（`12e34e52`）。每个路径和行号指该版本的 Git 对象，可在仓库根目录用 `git show '版本:路径' | nl -ba` 复核。表中结果来自源码和下述隔离求值，最终候选的界面、请求和工作流仍待实测。

## 三种运行配置

B 和 M 均有日历、分析以及组织对外发送的 `/webhooks`；两者均无评论自动化页面、Meta 回调控制器和对应的两个工作流。U 的 `.env.example:140–149` 将两个变量示范为空。下表以已进入组织的商户、能够返回合法签名事件的受控 Meta 服务为例。

| U 的环境 | 菜单、直达、发帖编辑器 | Meta 入站及实际动作 | 新连接与重连 |
| --- | --- | --- | --- |
| 无 `AUTOMATIONS_VERIFY_TOKEN`，不论另一变量 | 无自动化菜单；直达 `/automations` 跳 `/launches`；渠道设置无自动化选择器 | 回调 GET 403、POST 404；创建、开启规则返回 403 | 只申请渠道基础权限 |
| 有 token，`AUTOMATIONS_WEBHOOKS_ONLY=true` | 同上 | 正确 challenge 原样返回 200，合法签名且内容有效可返回 200；普通评论不排队、不占额度，私信 `STOP` 仍持久化退订 | 只申请渠道基础权限 |
| 有 token，第二变量为空、`false` 或 `0` | 菜单出现；页面按套餐和已连接平台展示；该平台的普通发帖编辑器出现规则选择器 | 接收签名事件；匹配已启用的贴文规则或渠道规则才会检查额度、排队并执行；账号和回复／私信所需权限仍分别检查 | 基础权限加该登录方式的可选权限 |

在 Node 的隔离上下文中直接执行 U 的 `libraries/helpers/src/utils/automations.enabled.ts:3–22`，仅去除 `export`，给它传入合成环境。无 token 配空字符串或 `true` 均关闭；有 token 配 `true` 或 ` Typo ` 均仅接收；有 token 配 `0`、` FALSE ` 或空字符串均完全启用。只有第二个变量会去空白并转小写。前端服务在动态 app layout 计算布尔值传进 VariableContext，动态页面也在服务器判定；部署时要使前端服务、后端和 worker 的环境一致。浏览器只需要该布尔值。见 U `apps/frontend/src/app/(app)/layout.tsx:3,85`、`apps/frontend/src/app/(app)/(site)/automations/page.tsx:1–17`、`apps/frontend/src/components/automations/use.automations.ts:64–75`、`apps/frontend/src/components/new-launch/providers/high.order.provider.tsx:175–179,355–356`。

回调在 U `apps/backend/src/api/routes/public.controller.ts:57–111`，原始请求体解析在 `apps/backend/src/main.ts:74–85`；应用校验见 `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:1420–1447`。Facebook Page 用 `/public/automations/facebook`；两种 Instagram 登录共用 `/public/automations/instagram`，按来源分别使用 Facebook 或 Instagram 应用密钥。模式开启后仍需匹配来源的密钥才能通过 POST 校验。STOP 先于普通评论的开关判定，见 U `libraries/nestjs-libraries/src/database/prisma/automations/automation.service.ts:561–589,680–689,753–792`。组织设置中的出站 Webhook 沿用独立的 `apps/backend/src/api/routes/webhooks.controller.ts`。

## OAuth、商户权限与 Temporal

| U 渠道 | 新申请的可选权限 | 公开回复所需 | 私信所需 |
| --- | --- | --- | --- |
| Facebook Page | `pages_manage_metadata`、`pages_messaging` | `pages_manage_engagement` + `pages_manage_metadata` | `pages_messaging` + `pages_manage_metadata` |
| Instagram，经 Facebook Business | `pages_manage_metadata`、`instagram_manage_messages` | `instagram_manage_comments` + `pages_manage_metadata` | `instagram_manage_messages` + `pages_manage_metadata` |
| Instagram Standalone | `instagram_business_manage_messages` | 基础权限 `instagram_business_manage_comments` | `instagram_business_manage_messages` |

U `libraries/nestjs-libraries/src/integrations/automation.decorator.ts:18–26` 拼接 scope。上表三个 provider 的实际动作分别在 `social/facebook.provider.ts:1663–1701`、`social/instagram.provider.ts:1831–1869`、`social/instagram.standalone.provider.ts:366–392`（相对同一 integrations 目录）。Facebook 及经 Facebook 的 Instagram 授权 URL 即使在关闭模式也添加 `auth_type=rerequest`；其申请的权限集合仍按表中开关。未授予可选项时按具体动作降级。旧行 `scopes` 的回填、每日节流和无记录时的基础权限回退已有[旧库与渠道权限的调查](../issues/02-upgrade-state.md#answer)。

U `apps/backend/src/api/api.module.ts:61–75,135–141` 将自动化管理放入组织登录中间件；`apps/backend/src/api/routes/automations.controller.ts:22–81` 按当前组织传入服务。创建、编辑、启用按组织套餐和实例开关检查；关闭实例后仍可通过组织 API 查看历史、停用和删除规则。没有 Stripe publishable key 时无需付费套餐，月运行额度为无限。配置计费时免费版额度为 0，Standard、Team、Pro、Ultimate 依次为 1,000、3,000、10,000、30,000。无可用平台的组织在页面看到去日历绑定的提示。见 U `libraries/nestjs-libraries/src/database/prisma/automations/automation.service.ts:96–119,141–182,194–211,327–376,397–435`、`database/prisma/subscriptions/pricing.ts:25–123`（同一库）、`apps/frontend/src/components/automations/automations.tsx:649–719`。

U 在 `apps/orchestrator/src/workflows/index.ts:23–24` 导出两个工作流，`apps/orchestrator/src/app.module.ts:15–32` 将 AutomationActivity 传给 worker。合格的评论通过 `signalWithStart` 在 `main` 队列唤醒 `automation_<integrationId>`，具体动作用 `facebook` 或 `instagram` 队列执行。每渠道串行处理，发送前再看开关、规则、渠道、单项 scope、退订和额度。每当 `RUN_CRON` 为非空字符串时，初始化还会尝试在 `main` 启动 `automation-cleanup-workflow`，不依赖自动化开关；它每天清理历史，重新订阅渠道的活动会自行检查开关。见 U `libraries/nestjs-libraries/src/database/prisma/automations/automation.service.ts:618–674,790–879,912–940,1011–1150,1262–1265`、`libraries/nestjs-libraries/src/temporal/infinite.workflow.register.ts:8–26` 和 `apps/orchestrator/src/workflows/automation{,.cleanup}.workflow.ts`。

## 菜单、分析与翻译

- M 与 B 都有独立 `/analytics`。M 的桌面和移动导航隐藏 Agent 和 Settings，主布局采用 32×32 的 `/logo-postiz.png`；其余品牌范围沿用先前约定。U 的菜单将“自动化”放在“分析”和“媒体”之间，仅按实例开关过滤该项；主菜单仍有组织等共用显示条件。新页面浏览器标题依 `IS_GENERAL` 为 `Postiz Automations` 或 `Gitroom Automations`，空态简中使用“Postiz 在评论下方回复”。这些文本可与主布局定制并存。见 M `apps/frontend/src/components/new-layout/logo.tsx:3–10`、`components/layout/top.menu.tsx:46–47,191–192`（相对同一 frontend/src）；U `apps/frontend/src/components/layout/top.menu.tsx:82–105,255–275` 和自动化 page 的 metadata。[既有界面与可选服务约定](../../postiz-stable-merge/issues/05-ui-optional-services.md#answer)
- U 以 `/integrations/list` 当前组织已绑定渠道的 `analyticsDays` 来列出渠道和时间范围。没有可展示渠道时，另读 `/integrations` 的 provider 目录说明支持范围。它与日历新增渠道的六项白名单用途不同；既有 X 的展示在服务端受 `DISABLE_X_ANALYTICS` 控制。新分析页显示渠道指标、分项和热门帖子，热门列表按组织和渠道先筛可取数据的已发布帖子（期间内最近 10 条），再取各自指标。有数据的原有渠道仍需实测，跨组织的数据归属也要随当前组织切换。见 U `apps/frontend/src/components/platform-analytics/platform.analytics.tsx:23–96`、`render.analytics.tsx:151–199,257`（同目录）、`apps/backend/src/api/routes/analytics.controller.ts:16–44`、`libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts:423–456`、`libraries/nestjs-libraries/src/integrations/social/x.provider.ts:1547–1557`。
- 新分析图表在没有 `mode` cookie 时以深色绘制 tooltip；M 明确定为浅色。保留既定默认值的验收要渲染真正挂载的 `AnalyticsChart`，并检查手动深色。M 的旧测试直接导入已被 U 删除的 ChartSocial。[合并试算的主题结果](merge-basis.md)
- 实际解析三个 Git 对象的 `libraries/react-shared-libraries/src/translation/locales/zh/translation.json` 后，同一键在 M、U 各自相对 B 改动且最终取值不同的数量为 0。M 新增 `browser_publishing` 为“浏览器发布”；U 新增 `automations` 为“自动化”、`analytics_top_posts` 为“热门帖子”。合并后分别在入口验收；provider 返回的指标 label 由组件直接显示，不能仅凭语言包断言全部指标已中文化。见 U `apps/frontend/src/components/platform-analytics/analytics.metric.tsx:159–163`。
- U 新自动化页的缺权横幅取回 OAuth URL 后直接写 `window.location.href`；M 仪表盘 `openChannelOAuth` 在 iframe 使用当前商户会话打开 relay，独立窗口才在本窗跳转。候选须在第三方 Cookie 不可用的 iframe 中从**新横幅**重连历史渠道，检查原组织和渠道 ID。分析空态的同窗导航在 B、M、U 已存在。U 新自动化页的低套餐空态直接给出前往 `/billing` 的 Upgrade 按钮；候选应以普通成员和管理员分别观察，而 M 既有 402 对普通成员提示联系管理员。见 U `apps/frontend/src/components/automations/automations.tsx:423–441,685–698`、M `apps/frontend/src/components/launches/channel.popup.ts:86–104`、`apps/frontend/src/components/layout/layout.context.tsx:135–155`。[既有弹窗验收](../../postiz-v2.26.0-implementation/issues/05-dashboard-channel-binding.md#answer)

## 缺少可选服务时的排程和构建

U 普通帖子不带 `automationId`，保存时跳过规则检查和订阅，继续创建原发帖 workflow。指定规则失效时清空该字段；即使订阅失败，订阅也在后台处理。候选应使用满足原有必需条件的数据库、Redis、Temporal、渠道及存储，移除 Meta 自动化 token、OpenAI、RunPod、Deepgram 和计费配置，复验商户 SSO → 上传原支持格式 → 排程 → 受控渠道发布 → 分析。上轮仅对旧版做过这些运行验证。见 U `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts:1228–1240,1279–1315`。[缺少可选服务时的旧版运行记录](../../postiz-v2.26.0-implementation/issues/09-custom-content-flows.md#answer)

M 对缺少 OpenAI key 的已鉴权且有权限的 chat/agent 返回 503；MCP 启动异常单独记录，主 API 继续监听。U 为可选 Agent 增加渠道／帖子分析工具，普通分析页直接访问分析 API。M 的 TypeScript 构建排除 chat/agent 的规则不能单独证明工具未被传递导入。保留 M 的普通镜像构建、按条件包装 Sentry 的策略，把 U 删除的 `crypto-hash` 引用与实际构建一起核对。M 的 Dockerfile 将浏览器环境值交给服务端 VariableContext，不加入 `NEXT_PUBLIC_*` 构建参数；U 的自动化开关也走服务端，没有新公开构建变量。见 M `apps/backend/src/api/routes/copilot.controller.ts:50–55,77–82`、`apps/backend/src/main.ts` 的 `startMcp(app).catch`、`apps/backend/tsconfig.build.json`、`apps/frontend/next.config.js:140–146`、`k8s/Dockerfile:116–133`；U `libraries/nestjs-libraries/src/chat/tools/tool.list.ts:19–40`。最终候选需要实际编译、启动和跑流程。

以下三种配置在源码里对应不同的商户行为，现网采用情况未知；分别由已建产品票记录选择。

- **编辑器导入视频**。从 B/M/U 的 `apps/frontend/src/components/media/new.uploader.tsx` 直接提取 `allowedTypes.flatMap(...)` 用 Node 求值。Cloudflare、旧 Transloadit 配置齐全、关闭 RunPod，编辑器接收 `image/*,video/mp4` 时，B/M 都放行 QuickTime、MPEG 和 MP4；U 只放行 MP4。M 会将通过检查的文件交旧转码插件；U 的 MOV 在预处理即被移除。这仅覆盖新导入和当前输入格式。见 M 同文件 89–117、204–217、289–319；U 81–99、114–125 及 B/M/U 编辑器的 `allowedFileTypes`。[决定旧转码配置下编辑器如何接收 MOV 素材](../issues/17-editor-video-import.md)
- **Azure 旁白幻灯片**。U 的 `libraries/nestjs-libraries/src/videos/images-slides/images.slides.ts:64–76` 将 ElevenLabs、OpenAI、FAL 与 `UploadFactory.processorEnabled()` 同时作为门槛，后者要求 Cloudflare 和 RunPod。既有 Azure 渲染配置、已生成媒体及在途任务由已有票承接。[决定 Azure 商户升级后如何生成旁白幻灯片](../issues/11-azure-narrated-slides.md)
- **首次付费归因**。B/M 的旧 LeadJourney postback 只上报注册。U 复用已有 URL/secret，从符合条件的 Stripe 首次正金额订阅账单取交易额，发结账账户邮箱与金额。M 商户 SSO 邮箱为 `<merchantId>@sso.merchant`，也符合 U `toLead` 的邮箱判断。读取三版 provider 后，只有 U 有 `purchase` 方法和 Stripe 调用；隔离执行 U 方法并以本地记录器替换 `postback`，合成输入得到 `{"type":"WonClient","email":"demo@sso.merchant","revenue":12.34}`。没有发起付款或联网。见 M `apps/backend/src/services/auth/auth.service.ts:495–512`；U `libraries/nestjs-libraries/src/services/stripe.service.ts:1562–1615,1664–1682`、`services/attribution/providers/leadjourney.provider.ts:22–26,49–59`（同库 src）。[决定既有归因配置是否同时上报首次付费](../issues/18-attribution-first-payment.md)
