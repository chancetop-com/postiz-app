# v2.26.1 九项公告的定制流程覆盖

取定制基线 `8ee3daf4ae7fb671e371169478bb6ecde8410889` 和官方标签 `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137`。下列每个提交链接都固定到官方主线实际合入该保护的完整 SHA。公告顺序来自[官方发布说明](https://github.com/gitroomhq/postiz-app/releases/tag/v2.26.1)。最终合并提交尚未产生，逐项结果留在[最终提交的验收表](../issues/07-security-fixes.md#最终合并提交的安全验收)。

## 渠道与组织

| 公告及上游提交 | 定制版从哪里经过保护 | 候选提交要留下的证据 |
| --- | --- | --- |
| **PSA-2026-AD91TP · WordPress 发布**。[合入 12e34e52](https://github.com/gitroomhq/postiz-app/commit/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137) | 已连接 WordPress 的排期从 `PostActivity.postSocialPending` 进入 `WordpressProvider.post`。沿用官方 `WordpressDto.type` 校验及 `postTypes(accessToken)` 对已连接站点当前类型的核对，这项检查在封面处理和提交文章之前。定制媒体仍需保留正文内图及特色图片。 | 用模拟站点声明的文章类型发布一篇带 Azure 图片的历史草稿，核对实际文章类型、正文与封面 ID；另一篇草稿中旧类型已被站点移除时，报告不可用，模拟站点收到零次封面上传及文章写入。现有 WordPress 测试已覆盖封面，需给模拟站点补类型列表。 |
| **PSA-2026-2EAZAA · Telegram 绑定**。[合入 186dd81c](https://github.com/gitroomhq/postiz-app/commit/186dd81cceb32b9900184b4ddac8bf771cc97f3d) | `IntegrationsController` 把发起组织和校验值与 state 关联，Web3 组件展示服务端给出的配对词。`TelegramProvider.getBotId` 接收机器人更新，`NoAuthIntegrationsController.finishOAuth` 将同次校验值交给 `TelegramProvider.authenticate` 查已配对聊天。定制新增渠道菜单未展示 Telegram，公开 Connect Link 也不开放 Telegram；既有绑定和后端绑定流程仍需覆盖。 | 在隔离环境把实际 Web3 组件、绑定接口及回调接到模拟机器人。A、B 两个组织各完成自己的配对，按各自 state 落库，核对组织、聊天及投递目标。配对自然过期时没有新渠道。已有 Telegram 渠道另跑带附件的回复。现有 Telegram 媒体用例只覆盖投递，配对链要补。 |
| **PSA-2026-XG31KA · Discord 发帖与回复**。[合入 b0a24988](https://github.com/gitroomhq/postiz-app/commit/b0a24988c1ae316fff487e6cdcc866596bacbe37) | Worker 把已连接渠道的 `internalId` 交给 `DiscordProvider.post/comment`，官方两处都用 `assertChannelInGuild` 核对发布设置的频道。定制 `sendMessageWithMedia` 读取并流式发送附件。后续回复按原消息 ID 回到同一讨论串。 | 模拟已连接服务器列出一个工作频道，走主帖、首条回复和后续回复，核对讨论串、附件字节与发布收据。在频道从该服务器列表移除后重开历史排期，主帖、回复均在发送前终止。现有附件用例记录三次目标，需补服务器列表、退役频道及零次发送的断言。[已定的讨论串和附件行为](../../azure-blob-storage/issues/17-discord-mastodon-vk-dribbble.md) |
| **PSA-2026-6DAJ4T · 工作区标签**。[合入 015a24c4](https://github.com/gitroomhq/postiz-app/commit/015a24c41ba41fd57d9ceb68751e11622ce94297) | 标签编辑 `PUT /posts/tags/:id` 从已认证请求获取组织，经 `PostsService.editTag` 到 `PostsRepository.editTag`，更新条件须同时含标签 ID、当前组织 ID。定制共享账户的不同标签页可选择不同组织。 | 给同一商户的 A、B 工作区各建一枚标签，分别从相应标签页改名、改色并复读。保留打开的 A 编辑表单，切至 B 后保存，核对请求失败且两个组织的持久值正确。现有组织切换用例只证明请求组织的选择，需补标签仓储真实更新及复读。 |

以上发布用例可用升级前已有的连接和草稿。仪表盘新增渠道只列出约定标识（v2.26.1 合并时为七个；2026-12-11 起隐藏 YouTube 与 LinkedIn，为五个），渠道提供商和既有记录仍存在。菜单可见性不能代替后端回归。[定制菜单约定](../../../apps/frontend/src/components/launches/allowed.channels.ts) · [公开链接的平台资格测试](../../../tests/channel-public-connect-link.test.ts) · [定制版 Worker](../../../apps/orchestrator/src/activities/post.activity.ts)

## 登录与预览

| 公告及上游提交 | 定制版从哪里经过保护 | 候选提交要留下的证据 |
| --- | --- | --- |
| **PSA-2026-X4710P · 登录与注册错误**。[合入 45f47570](https://github.com/gitroomhq/postiz-app/commit/45f4757071afc38f497dbf271c56d54f580dc07b) | 普通 `AuthController.login/register` 的错误分支在 HTTP 层设置 `text/plain`。上游还限制这两个 DTO 的提供商枚举。定制保留密码错误的 400、公开自注册关闭的 403 以及成功时的标签页会话头。 | 通过 HTTP 提交普通错误密码和一次合法格式但已关闭的注册，保存状态码、Content-Type、显示文字及没有会话头的证据。表单显示替身返回的普通文本，保留其中的尖括号文字。DTO 校验若在控制器之前返回结构化错误，单独检查该响应。商户 SSO 另有自己的 `/auth/sso` 错误分支，补一例父应用兑换失败的响应类型、显示文字及原会话。 |
| **PSA-2026-6B4FK5 · 第三方 Postiz 登录**。[合入 2cabb495](https://github.com/gitroomhq/postiz-app/commit/2cabb49512d66eed631b3d37d0b7bfaa75b203f8) | 官方 `AuthService` 在需要交接时把提供商凭据留在 Redis，只交给客户端一个按提供商存放、一小时有效的引用；`loginOrRegisterProvider` 查回凭据后再查用户。定制已注册用户在 `oauthExists` 校验发起标签页的 state 证明并完成登录；公开自注册关闭；父应用 `ssoLogin` 从兑换结果确定商户共享账户。 | 用模拟登录提供商和隔离 Redis 核对已有用户完成回调、待交接引用有效期内可解析、到期或另一提供商的引用不产生会话。通过服务层受控夹具检查引用机制，同时通过生产配置检查新用户按定制规定被拒。独立运行父应用 SSO 首次/重复兑换和渠道绑定回调；核对会话头与渠道行各自的归属。现有往返测试覆盖标签页证明，服务端引用断言待补。[登录与渠道的既有对照](identity-channels.md) |
| **PSA-2026-5N2BTF · 匿名公开预览**。[合入 11c32504](https://github.com/gitroomhq/postiz-app/commit/11c325045ae55cbb0573c106bd6def217cd633a3) | 定制 `/p/[id]` 通过 `loadPublicPreview` 取帖子，把 `sanitizePostContent(p.content)` 交给 `PostContentClient`。最终官方实现关闭任意 `data-*` 属性，并显式保存两种 mention 数据属性。 | 匿名打开旧草稿的分享链接，正文使用正常段落、HTTPS 链接、mention 及一个无业务含义的 `data-editor-note`。核对后者被移除，mention 的 ID/标签、正文排版、媒体及批注锚点仍在。现有公开路由测试含通用清洗断言，需补这组属性的实际 DOM 断言。[定制公开预览入口](../../../apps/frontend/src/app/%28app%29/%28preview%29/p/%5Bid%5D/page.tsx) |
| **PSA-2026-W6DCQ0 · 编辑器预览**。[合入 76de5c23](https://github.com/gitroomhq/postiz-app/commit/76de5c23c8390f7687235970cf4492ba781d26a8) | 共用 `withProvider` 优先挂载渠道专用预览，再回退 `GeneralPreviewComponent`。官方修复通用及 Facebook、Instagram、LinkedIn、Pinterest、TikTok、YouTube 六种专用渲染的文本转义，同时加固 Reddit 文件。Instagram 两种连接、两种 TikTok、LinkedIn 个人与主页分别共用各自组件；定制浏览器渠道和当前注册的 Reddit 都走通用组件。 | 用保存的草稿和模拟导入内容分别打开编辑器，以书名中的字面尖括号、与号、正常 mention 和跨截断位置的文字，检查文本节点、换行和标记。逐个挂载通用与六个专用渲染，另选一个实际浏览器渠道确认它走通用分支。现有浏览器渠道编辑用例覆盖选择及草稿收集，需补真实预览 DOM。平台设置 WebView 的用例只挂设置表单。[渠道注册](../../../apps/frontend/src/components/new-launch/providers/show.all.providers.tsx) · [预览分派](../../../apps/frontend/src/components/new-launch/providers/high.order.provider.tsx) |

## AI 图片额度

**PSA-2026-AE19ST** 的官方事务先锁定组织、汇总账期内同类额度，再登记预留。获得预留后才调用图片生成，生成调用失败由服务层退回该条额度。定制仪表盘的普通与带提示图片入口、MCP 的 `GenerateImageTool` 最终都到 `MediaService.generateImage → SubscriptionService.useCredit → SubscriptionRepository.reserveCredit` 这处候选保护；带提示入口和 MCP 还会将图片记入当前组织的媒体库。[合入 1ccafca6](https://github.com/gitroomhq/postiz-app/commit/1ccafca62418aada2d3e86fa14fce49dc5f1a616) · [定制媒体入口](../../../apps/backend/src/api/routes/media.controller.ts) · [定制 MCP 工具](../../../libraries/nestjs-libraries/src/chat/tools/generate.image.tool.ts)

在启用计费的隔离配置中，用真实 PostgreSQL 事务准备当期只剩一张额度的 A 组织，让仪表盘和 MCP 同时发起正常绘图。核对只启动一次模拟生成、只消费一张、成品属于 A，另一端按自己的协议提示额度不足。再用一次模拟生成失败核对退款及之后可重试，另一个组织的额度保持独立。已有 Azure 回归覆盖 HTTP/MCP 的媒体归属，未覆盖这笔事务；关闭计费时的自托管行为另作兼容检查。

帖子生成器的可选配图与 RSS 自动排期配图有各自的生成节点。两条固定基线都没有在这两个节点调用上述额度服务。若验收涉及这些操作，分别记录候选版本启用条件、调用和额度账本；只有具备对应证据的入口才能写入覆盖范围。[帖子生成器配图](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/agent/agent.graph.service.ts#L314-L352) · [RSS 配图](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/database/prisma/autopost/autopost.service.ts#L281-L305)

## 外部媒体读取

v2.26.1 另有出站请求保护改动。定制 WordPress 从已连接站点读取类型，从媒体 URL 读取封面，Discord 的流式附件走 `mediaSize/mediaStream`，URL 导入走 `MediaService.fetchImportSource` 逐跳校验。用模拟 HTTPS 图片服务检查合法 Azure 来源和允许的跳转可读、媒体只登记在发起组织；在模拟目标策略返回拒绝时，核对没有读取该目标或登记失败媒体。分别记录目标校验与渠道归属的证据。九项公告计数以官方发布说明为准。[官方出站保护改动](https://github.com/gitroomhq/postiz-app/commit/ad57f595fec77b7921d08f396a30c4347af5bf4a) · [官方后续改动](https://github.com/gitroomhq/postiz-app/commit/59e9af4c9bb4d615433f1284bf056dfc62ca8bf7) · [定制媒体读取](../../../libraries/nestjs-libraries/src/integrations/social.abstract.ts) · [定制 URL 导入](../../../libraries/nestjs-libraries/src/database/prisma/media/media.service.ts)

## 已运行的定制基线

从固定 main 导出源码，以 pnpm 和 Vitest 4.1.12 运行仓库现有具名用例。下表共 **12 项通过，0 项失败**。两组各选中了 7 项和 5 项，分别有 85 与 40 项因标题筛选未运行。第二组需在本机回环端口运行模拟服务。记录的是定制正常行为，九条公告在最终合并提交上的运行结果均为待验。

| 测试文件 | 通过数 | 实际观察点 |
| --- | ---: | --- |
| [标准登录](../../../tests/auth-standard-routes.test.ts) | 2 | 密码错误时不发会话、公开本地注册关闭 |
| [OAuth 标签页往返](../../../tests/oauth-session-roundtrip.test.ts) | 1 | 原标签页保存并在正常回调消费登录证明 |
| [商户 SSO](../../../tests/merchant-sso-routes.test.ts) | 1 | 重复登录时复用商户共享账户及首个组织 |
| [公开预览](../../../tests/public-preview-route.test.tsx) | 1 | 依序渲染返回的帖子 |
| [浏览器渠道编辑器](../../../tests/browser-publishing-editor.test.tsx) | 1 | 与官方渠道一起选择浏览器账户并收集草稿 |
| [组织切换](../../../tests/session-org-flow.test.ts) | 1 | 请求使用手动选定的组织 |
| [WordPress 图文](../../../tests/azure-article-email-text.test.ts) | 1 | 已有渠道排期保留正文内图及特色图片 |
| [Discord 附件](../../../tests/azure-channel-attachments.test.ts) | 1 | 主帖与两次回复的附件，后续回复仍在原讨论串 |
| [Telegram 附件](../../../tests/azure-message-media.test.ts) | 1 | 回复相册保留 Blob URL 与父消息 |
| [生成媒体归属](../../../tests/azure-generated-media.test.ts) | 2 | HTTP 生成图片的组织、MCP 生成与导入所用的组织 |

在同一修订的仓库根目录运行以下命令可复核上述结果。

```sh
pnpm exec vitest run tests/auth-standard-routes.test.ts tests/oauth-session-roundtrip.test.ts tests/public-preview-route.test.tsx tests/azure-article-email-text.test.ts tests/browser-publishing-editor.test.tsx tests/session-org-flow.test.ts -t 'rejects a wrong password without a session|refuses public LOCAL registration|stores the server proof in the tab|renders the posts returned for the requested preview in order|publishes a WordPress article with a Blob image|selects the browser-labelled account|honours a manual switch'
pnpm exec vitest run tests/azure-channel-attachments.test.ts tests/azure-message-media.test.ts tests/azure-generated-media.test.ts tests/merchant-sso-routes.test.ts -t 'streams both Discord attachments|sends a Telegram reply album|saves the generated image under the requesting organization|uses the MCP authentication context for generated and imported media|reuses the existing merchant account and its first organisation'
```
