# 私信管理权限申请与提审手册

应用负责人按实际开放的登录方式准备材料。下列英文 Notes 供按实况修改，只有录屏已展示、获准测试且本次确实使用的项目才能提交。2026-12-16 仅完成本地模拟验证。没有登录门户、申请权限、改变平台配置或录制真人旅程。TikTok 当前申请状态和拟覆盖市场均未核实。

[部署手册](deployment.md) · [本地演练](../direct-message-management-implementation/rehearsals/26/README.md) · [真实平台手动验证](manual-verification.md) · [TikTok 申请状态核对指南](tiktok-application-status-check-guide.md)

## 0. 先核对增量

下表以已有发布授权为基线。Meta 三组消息权限已在可选权限集中，评论触发自动化可能已申请其中一部分。按登录方式核对实际已获批范围和商户同意记录，缺哪项才补哪项。不要为展示菜单、标签、原生欢迎语、未来功能或其他登录方式预申请权限。

| 登录 | 私信增量 | 另查的依赖或前提 |
| --- | --- | --- |
| Facebook Page · `facebook` | `pages_messaging`、`pages_manage_metadata` | `pages_show_list`、`pages_read_engagement`、`business_management` 与目标 Page 任务 |
| Instagram 经 Facebook Login · `instagram` | `instagram_manage_messages`、`pages_manage_metadata` | `instagram_basic`、`pages_read_engagement`、`pages_show_list`、关联 Page 和 Connected Tools |
| Instagram 经 Instagram Login · `instagram-standalone` | 仅 `instagram_business_manage_messages` | `instagram_business_basic`、专业账号与角色。无 Facebook Page 授权 |
| TikTok Business · `tiktok-business` | `message.list.read`、`user.account.type`、`message.list.send`、`message.list.manage` | 完整模式自动申请。账号沿用原渠道，实际能力按第 7.4 节核对 |

**每种 Meta 登录分别核对**应用所属 Business 的 Business Verification、各项权限的 Advanced Access 与依赖审批、角色、应用可达性、隐私政策、HTTPS 数据删除与取消授权回调、Data Handling 问卷和年度 Data Use Checkup。门户仍显示额外验证时按实际要求处理。[Meta 研究记录](research/02-meta-messaging-app-review.md)用于追溯，当前门户状态由负责人复核。BAUPA 和 Human Agent 分开申请、分开演示，缺任一项仍可在常规窗口内使用基本收件箱。

## 1. 录屏与权限恢复

### 1.1 演示环境

- 负责人准备与申请相同的应用、HTTPS 登录地址、可独立登录的 Postiz 测试工作区、平台角色及一名独立测试对话人。只在审核门户的受控渠道交付所需的产品测试访问方式。不交付个人社交账号密码、密钥、授权码或生产数据。
- 按[部署手册](deployment.md)先验证仅收。在独立的授权审核环境设置 `DIRECT_MESSAGES_ENABLED=1` 和 `DIRECT_MESSAGES_WEBHOOKS_ONLY=false` 并重启。核对 `directMessages` 与 `directMessagesAutomations` 都为 true。完整模式下连接 Meta 渠道会请求对应登录方式的私信权限，商户环境升档前须核实平台审批。评论侧开关独立。
- 逐个确认 Dashboard 对象、字段、账号读回和实际消息权限。冻结一组测试问答，Notes、英文字幕与原生客户端逐字一致。推荐英文 UI、1080p 以上、无音轨，不录凭据和客户数据。每种登录一支完整录像，按每项权限给出可复现步骤及实际时间点。同一旅程支持多项权限时分别点明用途。

### 1.2 核心录像一镜到底

依次完成下列八镜，不剪接，不用收件截图代替发送过程。第 2 至 4 节列出各登录的选项、字幕与英文说明。

1. 从已登出页面登录 Postiz，进入演示商户工作区。
2. 发起目标渠道连接，展示本次登录方式。
3. 完整展示权限同意页，选择正确资产并确认。按平台实际顺序录制。
4. 回到 Postiz，展示同一渠道及 Direct Messages 入口。用字幕指出已核实的订阅。
5. 选择该渠道并保持收件箱打开。切换到另一测试账号的原生客户端发送 `Can I collect my order today?`。
6. 切回 Postiz，展示消息自动出现。打开抽屉，核对对话人、内容、时间和可回复窗口。没有头像时保留默认标识。
7. 真人输入 `Yes, you can collect it before 5 pm.` 并点击发送。展示发出过程。平台受理不等于对方已读。
8. 切换到对话人的原生客户端，展示同一会话收到同一条回复，**在此结束录像**。

拒绝授权、窗口关闭、删除、按钮、头像和超窗客服均另做补充演示。不要把这些镜头接在核心录像末尾。无真实演示素材时如实记录未验证。

### 1.3 权限变更与重授权处置

- 在连接、重新授权与凭据轮换后检查当前渠道的探测结果。按已批准且用户同意的子集开放功能。刷新令牌不能替代新增授权，缺少私信权限时保留已有发布能力。
- `missing_consent` 由商户在完整模式对**原渠道**重新授权，按原登录选择原资产。`unverified` 或 `unavailable` 先核对凭据版本、订阅读回、服务可用性和账号资格。`ineligible` 先排除账号不符合条件的情形。
- 验证原 Integration、会话、标签和模板仍在，订阅已续、回补已排队。禁止把解绑当作补权手段。改用其他资产或重新绑定会触发新代次，无法找回旧本地状态。
- 独立使用自然超窗且无广告与客服延长的会话，展示无法发送、原因可见且未新增失败行。平台明确拒绝的人工消息可在恢复资格后按原消息重试。确认中不得另发，等待可信回执或关联回显。评论触发的一次性私信不提供此重试。

## 2. Facebook Page

选有消息管理权限的测试 Page，确认管理员可授权及其 `MESSAGING` 任务。Business Verification 和两项 Advanced Access 分别留证。以 Page token 读回应用和主页两级 `messages`、`messaging_postbacks`，保留已有 `feed`。第 5、8 镜均用 Messenger。

**Reviewer notes · pages_messaging**

> Sign in to Postiz, connect the test Facebook Page and grant messaging access. Open Direct Messages and select the Page. From a second account in Messenger send “Can I collect my order today?” Open the new conversation in Postiz, type “Yes, you can collect it before 5 pm.” and send it within the standard 24-hour window. Return to Messenger to see that reply. We use the Conversations API and the Page messages endpoint for customer-initiated support. The merchant writes the reply.

**Reviewer notes · pages_manage_metadata**

> Select the Page during Facebook Login. We use this permission to check and merge webhook subscriptions for messages and messaging_postbacks while preserving existing fields such as feed. The recording identifies the Page and subscription, then shows an incoming question and the human reply received in Messenger. We leave greetings, Get Started and the persistent menu under the merchant’s control in Meta.

补充镜头可使用已有「开始使用」或手动发送经典模板的回传按钮。对话人点击后仅展示实际送达的一次回传。普通链接不制造点击，只有合格动作更新时限。Postiz 不自动答复回传。评论触发自动化如需演示另行录制，STOP 阻止自动私信，仍允许合格人工答复。

## 3. Instagram 经 Facebook Login

确认测试专业账号已关联目标 Page，Connected Tools 的 Allow Access to Messages 已开启。核查 Business Verification 与两项 Advanced Access。在第 3 镜选关联 Page，第 4 镜标明 instagram 应用字段与 Page 安装，保留其他订阅。第 5、8 镜使用 Instagram。此路径不为私信额外索取 `pages_messaging`。

**Reviewer notes · instagram_manage_messages**

> Sign in to Postiz and use Facebook Login to select the Page linked to the Instagram professional account. Allow message access in Connected Tools. We use the linked Page token to read conversations for that Instagram account and send replies to the Instagram correspondent. Open Direct Messages, select the Instagram channel and send “Can I collect my order today?” from another Instagram account. Reply manually in Postiz with “Yes, you can collect it before 5 pm.” within 24 hours. See the same reply in the sender’s Instagram inbox.

**Reviewer notes · pages_manage_metadata**

> We use this permission to check and merge the linked Page’s webhook subscriptions. The recording identifies the selected Page and its Instagram account, shows the question arriving without a refresh and ends with the customer receiving the reply in Instagram. We use instagram_manage_messages for message content.

## 4. Instagram 经 Instagram Login

核实测试角色对应用和专业账号均有权限、Business Verification 和 `instagram_business_manage_messages` 的 Advanced Access。第 2 至 4 镜直接从 Instagram 授权，用 IG 账号凭据读回 `comments`、`messages`、`messaging_postbacks`。没有 Page 选择或安装，不索取 `pages_manage_metadata`、`pages_messaging` 或 `instagram_manage_messages`。

**Reviewer notes · instagram_business_manage_messages**

> Sign in to Postiz, choose Instagram Login and authorize the professional account directly. No Facebook Page selection is involved. Our app uses the Instagram account token on graph.instagram.com to read conversations and send replies. Select this account in Direct Messages. From a different Instagram account send “Can I collect my order today?” In Postiz open the new conversation and manually send “Yes, you can collect it before 5 pm.” during the standard window. Finish in the original sender’s Instagram inbox showing the reply.

## 5. BAUPA 单独演示

Business Asset User Profile Access 是可选功能。负责人核对 Business Verification、功能审批或合同要求、自有和客户 Page 的覆盖边界及 Page token 适用性。在授权测试环境中确认覆盖后才将 `DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED` 设为字面量 `true`。只适用于完整模式下有 `pages_messaging` 的 Messenger 渠道。IG 或 TikTok 不走此路径。

单独录制登录、选择 Page、对话人主动发信、消息入库、显示匹配姓名和头像。展示未获准或读取失败时仍可阅读消息并回退到已有标识。单纯回传、外发回显或未收到用户消息都不应触发资料读取。仅检查 `name` 和 `profile_pic`，不申请地区、时区、性别。

**Reviewer notes · Business Asset User Profile Access**

> After the customer sends a message to an eligible Facebook Page, we request name and profile_pic for that opted-in Page-scoped sender. This helps the merchant distinguish conversations. The recording shows the incoming message and matching profile. If the lookup is unavailable the inbox remains usable. We request no locale, time zone or gender fields and do not use profile data for advertising.

## 6. Human Agent 单独演示

负责人按登录方式核实 Business Verification 与 Human Agent 功能审批。默认关闭。获准后按[部署手册](deployment.md)设置 `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED=true` 并重启（无需逐渠道改库）。正常答复以最近合格动作起 24 小时为准。明确广告来源且有首条消息时可能延至首条消息起七天，点击本身不延长。仅在常规资格已失效、距最近合格动作未满七天时，允许客服手动回复与原咨询相关的非推广内容。

单独连续录制登录、打开自然超过 24 小时且无广告延长的未解决咨询、展示时间和输入框上方的人工客服提示、人工输入处理结果并点 Send、在对方原生客户端展示收到的答复。编辑或重试无需勾选确认框。不要改时钟或伪造历史。另示未开通或满七天时的只读提示。

服务端决定 `HUMAN_AGENT`，客户端不能指定标签。Page token 两条路径模拟为 `messaging_type=MESSAGE_TAG` 加标签，直接 IG 模拟仅传标签。实际支持、错误子码和门户提审范围待验证。平台拒绝功能时该条消息记录 `human_agent_rejected` 并打告警日志，不锁定渠道；需停用时关闭环境变量开关即可。自动化和反应不能使用此扩展。其他 Message Tags 本期不申请。

**Reviewer notes · Human Agent**

> A customer’s support issue sometimes requires investigation beyond 24 hours. A human agent opens that unresolved inquiry, reads the manual-only notice, types a relevant, non-promotional answer and clicks Send. The server checks approval and the seven-day deadline and applies HUMAN_AGENT only to eligible manual replies. Automated actions cannot use this feature. The separate recording ends with the answer in the customer’s native inbox.

## 7. TikTok Business Messaging

**申请状态、拟覆盖市场、既往问卷和美国资格均未核实。** 第一步请门户持有人只读填写[申请状态核对指南](tiktok-application-status-check-guide.md)，由应用负责人决定首次申请、补件、增补市场或请求权限。下列步骤基于[准入调研](research/01-tiktok-business-messaging-access.md)，执行前按最新门户与通知复核。未查到记录不能推出未申请。无需为核对状态新建应用、重新提交或触发额外表单。

### 7.1 共同前置

核对同一 TikTok Business 应用的审批、logo、HTTPS 回跳地址和已有权限，尤其核实 `FRONTEND_URL` 加 `/integrations/social/tiktok-business/` 的末尾斜杠。沿用现有账号持有人授权与 `tt_user` 流程，`open_id` 直接用作 business ID。存量渠道不重复绑定。Shop Messaging、TikTok Developer 及浏览器上传渠道不在此范围。

先确定测试市场和预期覆盖范围。账号主至少 18 岁，本批次排除 EEA、瑞士、英国注册账号。美国注册账号另走第 7.3 节。注册地区、年龄由负责人和商户核实，不能从资料推测。商户先在客户端允许所有人发送私信，确认账号具 Advanced Access 或符合要求的企业资格。

### 7.2 非美国市场的 DSPR 主线

1. 负责人核对历史 intake、DDQ 和待补材料。仅在确认需要时，通过 Business Messaging Access 页面指引申请。在受控渠道准备主体、联系人、总部及系统所在地、分包商、最终受益人及持股结构。现有申请先处理补件。
2. 整理 DSPR 所需真实证据，包括适用的独立审计或认证、漏洞及渗透测试报告、隐私通知、最小化和数据主体权利流程、撤权删除和保留策略、加密、网络与端点保护、管理员 MFA、最小权限、访问记录与年审、事件响应和演练。按实际情况说明缺口，不在仓库保存敏感材料。
3. 跟踪联系人收到的 DDQ 和补件期限。调研中的 2–4 周仅为排期参考，依实际往来核对结果。审批通过后才推进权限流程。非美范围仍须满足账号、授权和地区限制。

### 7.3 美国注册账号的附加步骤

- **申请人资格先审。** 由合规负责人按届时规则核实开发主体所在地和受管辖情况、最终受益人（UBO）、受限辖区及相关聚合持股是否超过 25%。只记录自评结论。未确认或不满足资格时不开放美国账号。
- 拟覆盖美国时在相应 intake 声明或增补市场。除 DSPR 外还需单独处理 USDSR、USDS VAQ 和补件。调研中的 7–10 个工作日仅作参考。另核对 USDS Addendum 是否签妥。各项完成前保持美国路径关闭，不把 DSPR、美国审核、协议或应用权限中的任一项当作其他项的证明。

### 7.4 两轨共用的权限、授权与回调

Postiz 使用 [TikTok 官方令牌响应示例](https://business-api.tiktok.com/portal/docs/authenticate-tiktok-social-mcp-server-requests-with-an-api-access-token-in-a-custom-agent/v1.3) 中的四个权限名。代码内置这些名称，无需手填。示例只能确认名称，应用的准入状态仍须在平台核实。

| 权限 | Postiz 的判断 |
| --- | --- |
| `message.list.read` | 读取会话和消息。收件还要求账号类型权限、账号资格及有效订阅 |
| `user.account.type` | 读取账号类型，核对下述资格信号 |
| `message.list.send` | 在可读渠道上单独判断发送、输入提示和已读标记权限。实际回复还受窗口、额度和平台拒绝记录限制 |
| `message.list.manage` | 独立记录管理权限。没有管理权限仍可收件和回复，管理权限不能替代发送权限 |

1. 负责人在 My Apps 的 Scope of permission 核对 TikTok Accounts、Business Messaging 和适用的审批范围。按实际提示完成 Accounts API Access Application Form。**完整模式会请求表中全部四项**。应用尚未获准时，先保持关闭或只收。详见[部署手册第 3 节](deployment.md)。
2. 在获准环境连接 TikTok Business 或重新授权原渠道。Postiz 在生成 OAuth 链接时自动追加四项权限，关闭或只收模式保留原发布权限请求。连接和刷新时，Postiz 取最近一次用户授权记录与 `/tt_user/token_info/get/` 返回权限的交集。仅在两者中同时存在的权限才生效。缺读取或账号类型权限时提示 `missing_consent`。有读取资格但缺发送权限时可查看会话，完整模式下提示重新授权。核对结果时仅记录权限名和状态，不保存令牌。
3. 复核 `/business/get/` 的 `has_advanced_access`、`is_business_account`。任一明确为真才通过本地资格判断，两者均假为不合格，信息不足保持未核实。授权、刷新或资格异常时保留发布权限，按第 1.3 节恢复。负责人批准后商户重授权原渠道，`disable_auto_auth=1` 要求重新确认。刷新不能扩权。
4. 核对应用级 `DIRECT_MESSAGE` 订阅、HTTPS challenge、签名与实际收件，不把注册成功当送达。授权测试中从独立账号发起消息，检查会话列表和详情，在 Postiz 手动回复一次，最后在 TikTok 原生客户端核对回复。本地实现仅在有发送权限时尝试 `MARK_READ`。须在获准环境核实平台对该操作的授权要求和原生已读状态，未验证前不以已读动作为由申请管理权限。此路径为审核核对步骤，不要求制作 Meta 式录像。
5. 文字和图片分开发送。图片只支持 JPG/PNG，最多 3 MiB，逐会话核对 `IMAGE_SEND`。分享本账号帖子另走 `SHARE_POST` 和所有权检查。入站图像与视频须尽快换址转存，目标为 24 小时内。产品采用保守配额，每条新的不同入站消息启动 48 小时、10 条额度，过期后在下一条入站前最多再发 3 条，继续等待不刷新额度。

**Reviewer notes · TikTok Business**（按本次核准操作删减）

> A merchant authorizes their existing TikTok Business account. We check account eligibility, read the conversations and messages that customers initiate, and let the merchant reply manually in Postiz. With send permission, Postiz attempts to mark the conversation as read once the merchant has viewed all incoming messages. A test customer sends a question and receives the merchant’s reply in the TikTok inbox. We do not initiate contact with strangers.

## 8. Data Handling、数据删除与年度复核

负责人按实际部署核实控制者法人及国家、各处理者和子处理者、用途、处理地点、跨境流转、访问与保护措施、留存时间、过去十二个月公权力请求和合法性审查流程。逐项核对托管、数据库、对象存储及真实接触平台数据的服务。每年 Data Use Checkup 复盘用途、权限、处理者、删除记录和隐私政策，撤掉无实际用途的授权。

- 说明收集的会话、消息、平台及对话人作用域标识、时间、反应、回执、回传文字和 payload、模板、标签及授权信息。头像仅限已批准路径。日志不得含原始回调、正文、令牌或临时地址。
- 会话附件不进入发布媒体库。Postiz 在预览、分段读取和下载时校验会话访问权限。提审时按[实际存储配置](deployment.md#4-发布前的依赖与顺序)说明对象访问方式。Azure 若允许匿名读取，持有完整 Blob 地址的人可绕过 Postiz 直接读取文件。应用内撤权或附件到期后，这些地址在对象删除前仍可用。
- 文本保留到明确删除。`DIRECT_MESSAGES_MEDIA_RETENTION_DAYS` 默认为 0，不自动清理。设置为正整数时，从收到或原始上传时起按天计算。到期后 Postiz 附件接口立即拒绝读取，后台任务随后删除文件，保留文本。过期来源和保留期限届满分别显示。IG 快拍只存上下文 ID 与 URL，媒体不下载归档。
- 公开隐私政策写明用户请求入口，登记[删除与撤权回调](deployment.md)。负责人仅在可删除的测试数据上演示签名请求、受理、确认码和状态。Meta 数据删除回执带 HTTPS 状态地址。无可靠映射时保留 `unresolved`，升级核查，不凭姓名或应用级 ID 猜测。
- 先阻止通过 Postiz 访问，再删除存储对象。确认对象已删除后清理记录与关联，最后按范围匿名化残留。个人删除清匹配会话及其退订、匿名化相关评论日志，保留其他人和渠道配置。解绑或经核实的渠道撤权清该渠道含模板、同步与标签关联，保留工作区标签定义、共享退订与评论历史。工作区关闭清整个工作区私信及标签定义，沿用共享退订政策。重新绑定仅能从平台有限回补。不要承诺收件箱有逐条删除按钮。

## 9. 本地模拟走查

2026-12-16 在候选代码 `558668f95` 上复核四条路径。按[演练记录](../direct-message-management-implementation/rehearsals/26/README.md)准备隔离 PostgreSQL、Redis、工作树本地 Prisma 客户端和环境变量，使用合成工作区、受控时钟、模拟 OAuth、平台请求与响应。在根目录用 Bash 执行下列聚焦用例。共 13 个文件、192 项通过，无跳过。各段通过公开 HTTP 与渲染组件分段验证，未录制连续真人旅程。原生收件、审批、部署与平台实况均未验证。

```sh
DIRECT_MESSAGES_TEST_DATABASE_URL="$db" DIRECT_MESSAGES_TEST_REDIS_URL="$redis" REDIS_URL="$redis" \
  pnpm exec vitest run tests/direct-message-{facebook,instagram,tiktok,reply,tiktok-replies,rich,privacy,access,interactions}.test.ts \
  tests/direct-message-{workspace,composer,live}.test.tsx tests/meta-automation.test.ts \
  --maxWorkers=1 --testTimeout=30000 --hookTimeout=60000 --reporter=verbose
```

| 路径 | 已观察的模拟结果 |
| --- | --- |
| Facebook Page | `direct-message-facebook.test.ts` 验证选 Page、权限与订阅读回、保留原渠道。`direct-message-reply.test.ts` 用签名入站和人工操作验证 Page token 路径、一次 RESPONSE、受理气泡与超时拦截 |
| IG 经 Facebook | `direct-message-instagram.test.ts` 验证关联 Page、Connected Tools 和授权恢复。上述回复套件核对已收消息、Page token、`graph.facebook.com` 的 `/me/messages` 与正确收件人 |
| IG 直接登录 | 同两套用例验证独立授权、账号订阅、原渠道历史和共享回调分流。回复送往 `graph.instagram.com` 的账号 messages 端点，仅使用 IG 凭据 |
| TikTok Business | `direct-message-tiktok.test.ts` 验证测试 scope、账号资格、共享订阅与签名入站。`direct-message-tiktok-replies.test.ts` 验证已绑定会话只发一次，模拟受理后剩 9 条，重复请求不再扣减 |
| 可选能力及恢复 | rich 核对 BAUPA 同意、匹配和拒绝。reply 与 composer 验证三条 Meta 路径的人工回复提示、发送与重试、窗口到期和平台拒绝处理。workspace、live 核对可见状态与断网补拉，privacy、access、interactions、meta-automation 核对删除、隔离、STOP 与独立评论行为 |

## 10. 未核实事项

门户状态、依赖权限、TikTok 市场及测试账号实授权限由负责人核实。实际订阅字段、资料可得性、回执、平台删除载荷、媒体限制和原生客户端表现逐项填入[真实验证表](manual-verification.md)。不把测试模拟值写入商户配置。缺少授权、角色或可用资产时保留未验证。

## 11. 负责人提交前复核

- [ ] 逐登录核准实际增量、资产、依赖、Business Verification 和 Advanced Access。可选功能单独决定。
- [ ] 审核员能从登出页独立访问演示工作区。每项权限有独立说明、准确字幕与时间点，核心视频最终显示真人回复送达。
- [ ] 真实处理者、保留与删除政策已核实。用可清除测试数据验证回调与结果，安排年度复核。
- [ ] TikTok 仅按已核实的市场、资格与最新申请进度行动。商户启用前用获准测试账号核对实授权限、订阅和真实收发。
