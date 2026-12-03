# v2.26.1 商户登录、组织选择与渠道归属对照

比较商户实际使用的定制版 `8ee3daf4` 与官方 `12e34e52`。身份、邀请和回调都可能经过同一浏览器，但最终组织由三个不同的时点确定：登录后每次请求解析成员关系，仪表盘发起渠道授权时记录组织，公开 Connect Link 签发时确定组织。

## 同一个商户的两个标签页

两版使用相同的合成数据。共享账户有两个有效组织，查询依次返回 A、B，只有 B 有订阅。下表埋点在鉴权中间件调用下一个处理器处；403 表示该处理器没有运行。身份验证结果和成员仓储由替身提供，执行的是两个修订各自的组织选择代码。[定制版中间件](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/services/auth/auth.middleware.ts) · [官方中间件](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/services/auth/auth.middleware.ts)

| 同一次渠道列表请求的输入 | 定制版 | 官方 v2.26.1 |
| --- | --- | --- |
| 标签页选择 B，没有组织 cookie | B | B |
| 一个标签页选择 B，浏览器还保有 A 的旧 cookie | B | A |
| 没有组织选择 | A，即本次查询的首个有效成员组织 | B，即有订阅的有效组织 |
| 标签页显式选择已失去成员资格的 C，没有组织 cookie | 在 A 继续处理 | 403，过期选择 cookie，要求重新加载 |
| 全局管理员原来代入的成员记录已移除，没有组织选择 | 以管理员身份在 A 继续处理 | 403，清除代入 cookie，要求重新加载 |

定制版的标签页请求头优先和无选择时的回退已有用户决议。合并时还要区分「从未选择」与「选择已经失效」。仅过期 cookie 不能移除定制版 sessionStorage 中的值。若采用拒绝后恢复的交互，验收要跟到该标签页下一次请求，并检查另一标签页的选择。[既有身份契约](../../postiz-stable-merge/issues/03-sso-auth-contract.md#answer) · [定制版会话响应处理](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/frontend/src/components/layout/layout.context.tsx)

## 从登录或邀请进入工作区

| 商户操作 | 定制版 | 官方 v2.26.1 与合并检查点 |
| --- | --- | --- |
| 父应用打开 `/sso` | 兑换成功后按商户 ID 查共享账户。首次创建账户与组织；已有账户返回成员查询的首个组织；没有组织时仅返回登录身份。请求中间件另行过滤已禁用成员。兑换失败保留当前标签页会话。 | 官方没有父应用兑换入口。保留独立 SSO 和同商户复用；首个成员已禁用时尤其要核对首次响应与后续请求的差别。 |
| 已有账户用邮箱或标准 OAuth 登录 | 邮箱登录返回会话头；浏览器 OAuth 在发起标签页验证提供商、state 和有期限的证明。无邀请时在后续请求选组织。公开自注册的总开关固定关闭，首次 SSO 开户独立运行。 | 官方主要用 cookie，公开开户取决于配置、提供商及实例是否为空；普通 OAuth 新用户的注册交接使用按提供商存放在 Redis、有效一小时的引用。合并核对已注册用户登录、新用户被拒，以及服务端验证 OAuth 交接凭据这三条路径。 |
| 已有会话、密码登录或 OAuth 登录时接受邀请 | 签名邀请可由当前标签页传入，验证收件邮箱、时效和成员关系；新成员按邀请角色加入，接受的标签页收到目标组织。重复邀请不重复建成员；激活后凭已接受的邀请可恢复目标，缺少目标的历史账户可选择有效成员组织。 | 官方登录与代理主要从共享 cookie 传递邀请和选择；激活发放会话。候选版需用两页分别检查最终成员记录、角色与实际请求组织，并核对原会话与升级前已发的邀请。 |
| 已有本地账户从邮件重置密码 | 新链接使用密码重置专用签发与校验，期限 20 分钟；仍在有效期内的兼容旧链接可改密。 | 官方邮件也标注 20 分钟，使用通用签发和校验路径。沿用定制版用途隔离，在最终候选上分别验正常会话、旧邮件和新邮件。 |

[定制版登录服务](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/services/auth/auth.service.ts) · [注册开关](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/libraries/helpers/src/auth/self.registration.ts) · [定制版邀请与激活](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/api/routes/auth.controller.ts) · [官方登录服务](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/services/auth/auth.service.ts) · [已定邀请契约](../../postiz-v2.26.0-wayfinder/issues/04-flow-acceptance.md#answer) · [密码重置既有约定](../../password-reset-token-fix/review.md)

**第三方应用请求访问 Postiz。** 在 `/oauth/authorize` 同意页，定制版按批准请求当时的组织签发。官方版先加载并显示组织，批准时携带展示的组织 ID；与服务端当前组织不一致时返回 409。候选版应在定制的标签页会话中验证显示和授权归属一致，包括浏览器刷新和重新选择后的批准。[定制同意页](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/frontend/src/components/oauth/authorize.component.tsx) · [官方同意页](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/frontend/src/components/oauth/authorize.component.tsx) · [官方批准处理](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/api/routes/oauth.controller.ts)

**品牌回调。** 以 HTTPS 品牌站点为例，Google 登录与 YouTube 绑定共用 `FRONTEND_URL/integrations/social/youtube`，GitHub 与通用 OAuth 登录使用 `FRONTEND_URL/settings`。定制版按登录 state 将登录回调交回发起标签页的 `/auth`；普通渠道授权进入渠道回调。普通登录提供商目录在两修订间没有文件差异。Apple 的默认网页回调从 `NEXT_PUBLIC_BACKEND_URL` 生成；移动端回跳读取 `MOBILE_APP_SCHEME`。公开链接同意页来自签发实例的 `FRONTEND_URL`，完成后的业务返回地址取自签发链接，已有查询参数须保留。真实品牌域名的注册白名单和 Safari 回跳仍需在部署环境核对。[登录提供商](https://github.com/chancetop-com/postiz-app/tree/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/services/auth/providers) · [定制回调分流](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/frontend/src/proxy.ts) · [移动回跳](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/api/routes/auth.controller.ts) · [公开授权返回](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/frontend/src/components/launches/continue.integration.tsx)

## 从授权到保存和重连

| 入口与时点 | 定制版 | 官方 v2.26.1 |
| --- | --- | --- |
| A 的标签页在仪表盘添加或重连，等待期间切到 B | 生成平台授权 URL 时将 A 与 state 关联；在 iframe 中由 relay 弹窗携带发起页会话。回调从 state 取 A。多步保存成功后通知原窗口刷新。 | 回调也从服务端 state 取 A；官方页面根据登录状态跳转或显示结果。合并时保留 iframe 成功回传和保存失败时的重试。 |
| A 签发公开链接，收件人匿名或已在 B 登录 | 打开同意页只读；继续时检查 A 的套餐。单步回调写 A。多步回调暂存候选主页，收件人确认后才写 A；放弃不留下渠道。B 的旧标签页继续使用 B。 | 开始时也以签发组织 A 生成 state。多步回调成功列出主页后先写 A 的待选行，再让收件人选择；已登录收件人先走会话保存，找不到目标行时按 state 保存。 |
| 套餐启用，发起授权后最后一个名额已被用掉 | 公开链接在最终写入时按组织锁串行复核，计入新占用及恢复的渠道。普通仪表盘生成 URL 时有策略检查，其普通回调未传公开绑定的事务配额参数。 | 回调完成平台认证后，若当前组织没有该平台账号 ID 对应的绑定，再检查套餐；已有绑定可继续。这个检查与最终写入分开。候选验收分别记录新增、已有渠道重连和两次保存竞争时的最终占用。 |
| 同一个已绑定主页由可管理它的账号重新授权 | 回调使用现有目标 ID 核对主页，保存这次授权的刷新凭据和期限；定制的 LinkedIn 轮换限制在同组织的同登录来源，个人和主页可共用轮换。 | 重连记录本次平台登录的根 ID、获授权限；刷新写入前再核对根 ID 仍匹配。一次性凭据的兄弟行按同提供商、同根、未删除筛选，筛选范围与定制版的组织及 LinkedIn 个人／主页组合不同。候选按组织、平台和根核对旧行，另测重连与旧刷新交错。 |

[定制回调](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/api/routes/no.auth.integrations.controller.ts) · [官方回调](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/api/routes/no.auth.integrations.controller.ts) · [定制选页与公开绑定](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts) · [定制配额及凭证写入](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/libraries/nestjs-libraries/src/database/prisma/integrations/integration.repository.ts) · [官方凭证写入](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/database/prisma/integrations/integration.repository.ts) · [旧渠道凭证契约用例](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/channel-credentials.test.ts)

**何时刷新、何时补录权限。** 两版回调保存后都请求启动该渠道支持的定时刷新。定制版仪表盘调用提供商方法遇到刷新信号会尝试续期；官方额外对需选主页且令牌已到期的记录在调用前刷新。已完成的主页继续走正常路径。官方回调对提供商返回的 scopes 尝试随连接或重连落库。升级前的空值由完整启用自动化后的组织列表请求触发异步补录，适用于 Facebook Page 和经 Facebook 登录的 Instagram；独立 Instagram 登录需走连接或重连。首次列表、再次加载和重新授权是三个不同观察点。[官方仪表盘与渠道列表](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/api/routes/integrations.controller.ts) · [权限补录的触发条件及平台范围](../issues/02-upgrade-state.md#answer)

## 待选主页的同输入对照

以下四行在隔离环境中调用两个固定修订的方法体。渠道列表使用相同记录和各版本的提供商标志。YouTube 回调使用平台替身返回成功的空列表，记录仓储写入调用；没有联网或操作真实账号。

| 输入 | 定制版 | 官方 v2.26.1 |
| --- | --- | --- |
| 仪表盘新连 YouTube，Google 返回零个频道 | 写一条待选记录，返回空选项 | 返回账户没有 YouTube 频道的提示，零次渠道写入 |
| 重新打开渠道列表，已有 YouTube 记录仍标为待选 | 列表返回待选，日历有继续选择入口 | 列表返回非待选，日历没有该入口。首次授权回调仍能显示选择器 |
| 旧 Facebook 记录标为已完成，但仍存登录账号 ID，且与根 ID 相同 | 列表返回非待选 | 列表推断仍需选择主页 |
| 已选好的 Facebook 主页，主页 ID 和根账号不同，待选标记为假 | 列表返回非待选 | 列表返回非待选 |

列表结果描述的是页面可见状态。真实渠道能否发帖、旧库中每种行有多少，须在候选版本另取证。若公开链接收件人放弃选择，沿用已定的签发组织契约；不要据此假设仪表盘旧行也能丢弃。[定制列表](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/backend/src/api/routes/integrations.controller.ts) · [官方列表判定](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts) · [定制 YouTube](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts) · [官方 YouTube](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts) · [日历的继续选择入口](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/apps/frontend/src/components/launches/launches.component.tsx)

## 已运行的基线回归

从固定 main 导出源码，在隔离目录用 `pnpm exec vitest run` 运行仓库现有的具名用例。结果为 **19 项通过，0 项失败**。以下数字是实际执行数，同文件内其余用例未被本次筛选选中。

| 测试文件 | 通过数 | 本次覆盖 |
| --- | ---: | --- |
| [merchant-sso-routes](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/merchant-sso-routes.test.ts) | 3 | 首次开户、复用组织、已有商户没有组织 |
| [session-org-invite](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/session-org-invite.test.tsx) | 3 | 接受标签页切组织、历史激活选择、无邀请密码登录 |
| [channel-public-connect-link](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/channel-public-connect-link.test.ts) | 4 | 签发、每次 state 的归属、签发组织写入、放弃后重试选页 |
| [channel-credentials](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/channel-credentials.test.ts) | 2 | 重连凭证和到期时间、旧 Instagram 单令牌读取 |
| [auth-standard-routes](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/auth-standard-routes.test.ts) | 3 | 密码登录加入邀请角色、重复接受、历史成员选择 |
| [oauth-session-roundtrip](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/oauth-session-roundtrip.test.ts) | 1 | 普通 OAuth 登录证明在发起标签页往返 |
| [password-reset-token](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/tests/password-reset-token.test.ts) | 3 | 专用 20 分钟重置令牌、新旧邮件改密后登录 |

候选提交验收还需用代表性旧库核对成员、邀请和渠道行，实跑配额并发、真实父应用双标签页、品牌回调及第三方授权。最终合并提交的九项安全验收另有逐项记录。[候选放行条件](../issues/08-acceptance.md)
