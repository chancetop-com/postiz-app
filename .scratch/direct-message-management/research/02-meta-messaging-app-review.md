# 02 Meta 消息权限提审要求与演示标准（官方文档调研）

> 决策票：`.scratch/direct-message-management/issues/02-meta-messaging-app-review.md`
> 调研日期：2026-12-15。现行要求以 developers.facebook.com 官方文档为准；`social-media-home/.scratch/postiz-meta-app-review/permissions-and-screencasts.zh-CN.md`（12-07 手册）只引用其被驳回原因一节作历史线索。代码现状已在 postiz 仓核对（见 §6 引用的文件:行）。
> 结构：结论 → 分渠道权限表 → 前置条件 → 演示与文案要求 → 数据合规义务 → coding 验收前提 → 官方来源清单。

## 1. 结论

**一句话：三列消息功能确实落在三条不同的消息权限上，且现有代码的 `optionalScopes` 分列与官方完全对齐；提审成败不在权限选型，而在能否用一镜到底的真人旅程把「授权 → 连接/订阅 → 外部用户发起私信 → 收件箱实时出现 → 窗口内回复送达（原生客户端收到）」录完整——这正是上一轮被驳的主因（用途通过、演示不合格）。**

逐项定论：

1. **权限归属（见 §2 表）**
   - Facebook Page（Messenger）：`pages_messaging` 必需；`pages_manage_metadata` 必需（依赖 + webhook 订阅 + Conversations 端点三重叠加）；`pages_show_list` / `pages_read_engagement` / `business_management` 为官方列明的 Messenger 前置集，本仓已在基础 `scopes` 中。
   - Instagram(Facebook Login)：`instagram_manage_messages` 必需（不是 `pages_messaging`）；仍需 `pages_manage_metadata`（IG Messaging webhook 与 Conversations 端点均列且依赖链含它）；`instagram_basic` + `pages_show_list` + `pages_read_engagement` 为依赖，本仓已在基础 `scopes`。
   - Instagram(Instagram Login)：只需 `instagram_business_manage_messages`（依赖仅 `instagram_business_basic`，同样在基础 `scopes`）；**不需要、也不应申请** `pages_manage_metadata` / `pages_messaging` / `instagram_manage_messages`——该列没有 Facebook Page 对象，官方 IG Login 权限集里没有它们。
2. **发信人资料展示与 BAUPA**：分场景。在 Messenger 用 User Profile API（`GET /{PSID}?fields=name,profile_pic`）读姓名/头像，**必须**另行申请 **Business Asset User Profile Access** 功能的 Advanced Access（功能而非权限，用户点 consent 不能授予它），且资料须经用户 opt-in 入口才可读；但会话/消息端点本身已回传参与者标识（IG 的 `username`、Messenger 仅 Page messaging 的 `name`）与发信人 scoped ID，仅展示 ID/用户名不必然要 BAUPA。详见 §2.3。
3. **前置条件（见 §3）**：对外服务（非 App 角色用户点 Connect）⇒ 每条消息权限都要 **Advanced Access（逐条 App Review）**，且 App 必须连到已完成 **Business Verification** 的 Business；缺验证时「其他 Business 的用户无法授予权限、功能全部 inactive」。仅 App 角色自测时只需 Standard Access。上一轮手册里的 Access Verification（Tech Provider）官方已于 2026 年宣布退役，以 Dashboard 现状为准复核。
4. **演示与文案（见 §4）**：每条权限都要独立可验证；官方对三条消息权限的 Screencast Requirements 高度一致——录「App 发出消息 → 原生 inbox 客户端收到显示」的一镜到底过程并生成 cURL，明确禁止用收信截图代替发送录制。自动化额外要求：录建立自动化体验/自定义收件箱、发起会话、自动回复在 **30 秒内**响应、unsent 消息处理与人工处理路径。
5. **数据合规（见 §5）**：Advanced Access 触发 Data Handling 问卷（处理器清单、数据控制者、公权力请求应对）且每年 Data Use Checkup；隐私政策必须写明删除请求方式，Data Deletion Callback 必须 HTTPS、回调后启动删除并返回 `{url, confirmation_code}`。Human Agent 是独立可选功能：仅人工客服在 24 小时窗口外、7 天内以 `human_agent` tag 补发，**自动化流程禁用该 tag 是红线**；本仓代码目前没有任何 `HUMAN_AGENT` 用法（已核），收件箱 coding 时须在人工发送路径上做代码级强制（见 §5.4、§6）。
6. **授权验收前提（见 §6）**。验证回调时，设置共享的 `META_WEBHOOK_VERIFY_TOKEN` 和 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY=true`，私信关闭或只收。评论自动化或私信任一进入完整模式时，Meta 登录都会申请对应的消息权限。
7. **仍存疑（见文末清单）**：BAUPA 对客户 Page（非自有 portfolio）与 IG Login 发信人头像的覆盖范围；`pages_messaging` 在官方权限表中的 Use Case 描述疑似文案误植（写成广告）；Access Verification 退役在 Dashboard 的实际呈现；Data Deletion 回调的 app-scoped ID 与 DM 发信人 PSID/IGSID 的删除映射。

## 2. 分渠道权限表

### 2.0 通则

- 「在用某个端点访问 app user 数据之前，用户必须授予该端点要求的全部权限」；「选择不需要的权限是 App Review 被拒的常见原因」。
  - https://developers.facebook.com/documentation/development/permissions — “Before your app can use an API endpoint to access your app user's data, your app user must grant your app all permissions required by that endpoint.” / “Selecting unneeded permissions is a common reason for rejection during app review.”
- 官方总表 Requirements 四件套：App Review（访问非自有数据）、Business Verification（所有 Advanced Access 申请）、Data Handling 问卷、年度 Data Use Checkup（可能要求）。
  - 同上 — “Business Verification – is required for all apps making requests for Advanced Access”。

### 2.1 三列消息权限对照表

| 渠道（本仓 provider） | 收件箱/回复私信必需的消息权限 | 官方依赖（须一并申请） | `pages_manage_metadata`？ | 官方依据（端点口径） |
| --- | --- | --- | --- | --- |
| Facebook Page（Messenger）`facebook.provider.ts` | `pages_messaging` | `pages_manage_metadata`、`pages_show_list`（权限表 Dependencies）；官方 Messenger 清单另列 `pages_read_engagement`、`business_management` | **必需** | Messenger Overview 权限清单；Conversations API 端点清单（见下引文） |
| Instagram (Facebook Login) `instagram.provider.ts` | `instagram_manage_messages` | `instagram_basic`、`pages_read_engagement`、`pages_show_list`（权限表 Dependencies）；端点另要求 `pages_manage_metadata` | **必需** | IG Messaging webhook 需求清单；Conversations API（IG）端点清单 |
| Instagram (Instagram Login) `instagram.standalone.provider.ts` | `instagram_business_manage_messages` | `instagram_business_basic` | **不需要**（无 Page 对象） | IG Login Send Messages / Get Conversations 的 Permissions 清单 |

代码侧现状与上表逐项对齐（核对日 2026-12-15）：

- `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:180-189`：基础 `scopes` 含 `pages_show_list, business_management, pages_manage_posts, pages_manage_engagement, pages_read_engagement, read_insights`；`optionalScopes = ['pages_manage_metadata', 'pages_messaging']`。
- `instagram.provider.ts:95-105`：基础含 `instagram_basic, pages_show_list, pages_read_engagement, business_management, …`；`optionalScopes = ['pages_manage_metadata', 'instagram_manage_messages']`。
- `instagram.standalone.provider.ts:47-54`：基础含 `instagram_business_basic, …`；`optionalScopes = ['instagram_business_manage_messages']`（仅一条）。

官方原文锚点：

- **Messenger 权限集与依赖**：https://developers.facebook.com/docs/messenger-platform/overview
  - “Request the following permissions through Facebook Login for Business for Messenger conversations: `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement`, `business_management`. For Instagram Messaging, also request: `instagram_basic`, `instagram_manage_messages`.”
  - “The `business_management` permission is a dependency for `pages_messaging`, `pages_show_list`, and `instagram_manage_messages`. Call this out in your App Review submission.”
  - “The app user requesting the Page access token must be able to perform the `MESSAGING` and `MODERATE` Page tasks.”
- **IG(Facebook Login) 端点口径（不需要 `pages_messaging`）**：https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations
  - Instagram 会话：“The `instagram_basic`, `instagram_manage_messages`, and `pages_manage_metadata` permissions” 且 “Your app must be owned by a verified business.”（Messenger 会话端点则要 `pages_manage_metadata`, `pages_read_engagement`, `pages_messaging`。）
- **权限表依赖行**：https://developers.facebook.com/documentation/development/permissions
  - `pages_messaging` — Dependencies: `pages_manage_metadata`, `pages_show_list`；allowed usage 含 “Send customer support messages.”
  - `instagram_manage_messages` — Dependencies: `instagram_basic`, `pages_read_engagement`, `pages_show_list`；“allows business users to read and respond to Instagram Direct messages.”
  - `instagram_business_manage_messages` — Dependencies: `instagram_business_basic`；“allows an app to access messages on an Instagram professional account.”
  - `pages_manage_metadata` — Dependencies: `pages_show_list`；“allows your app to subscribe and receive webhooks about activity on the Page, and to update settings on the Page.”

### 2.2 `pages_manage_metadata` 在三列中的裁定

结论：**FB Page 与 IG(Facebook Login) 必需，IG(Instagram Login) 不需要且不应申请。**

- 必需的三重理由（前两列）：
  1. 依赖关系：`pages_messaging` 与 IG Messaging 的端点清单都把它列为硬依赖（见 §2.1 引文）。
  2. Webhook 订阅：Page 的 `feed` webhook 要求 `pages_manage_metadata` + `pages_show_list`，`messages` webhook 在此之上还要 `pages_messaging`，且 messages 字段须由能执行 `MESSAGING` task 的人签发 Page token。
     - https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/ — “The `pages_manage_metadata` and `pages_show_list` permissions are required for the `feed` webhooks” / “The `pages_messaging` is also required for the `messages`”
  3. IG Messaging webhook 接收条件同样三件套并列。
     - https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks — “The `instagram_basic`, `instagram_manage_messages`, and `pages_manage_metadata` permissions”
- 不需要（第三列）：IG Login 的 Send Messages 与 Get Conversations 都只列 `instagram_business_basic` + `instagram_business_manage_messages`，host 为 `graph.instagram.com`，无 Page token / Page webhook 对象。
  - https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api — Permissions: “`instagram_business_basic`”, “`instagram_business_manage_messages`”
- 代码现状一致：FB 与 IG(FB) 的自动化动作都把 `pages_manage_metadata` 写进动作 `scopes`（公开回复与私信回复各一），Standalone 两条动作都不含它——`facebook.provider.ts:2773,2807`、`instagram.provider.ts:2094,2128`、`instagram.standalone.provider.ts:390,411`。

### 2.3 展示发信人资料与 Business Asset User Profile Access（BAUPA）

**裁定：BAUPA 不是消息权限的附带项，而是单独申请的功能（feature）；只在「调用 User Profile API 读 PSID 的 name/profile_pic 等 User 字段」时必需。仅靠会话/消息端点回传的标识展示，不必为此单独提审——但要清楚边界。**

- 功能定义：https://developers.facebook.com/docs/features-reference/business-asset-user-profile-access/
  - “allows your app to read the User Fields for users engaging with your business assets such as id, ids_for_business, name, and picture.”
  - “This permission or feature requires successful completion of the App Review process before your app can access live data.” / “only available with business verification. You may also need to sign additional contracts…”
- Messenger User Profile API 的硬条件：https://developers.facebook.com/documentation/business-messaging/messenger-platform/identity/user-profile
  - “To retrieve a user's profile information, you need to have Advanced Access for the Business Asset User Profile Access feature.”
  - 字段表：`name` / `first_name` / `last_name` / `profile_pic` 所需功能均为 BAUPA（`locale/timezone/gender` 则另需 `pages_user_*` 权限，本仓不应申请）。
  - opt-in 门槛：“The person starts the conversation by sending a message.” 等入口授权 bot 访问资料；另注 Business apps 还须 BAUPA 功能经 App Review。
  - 调用形态：`GET /<PSID>?fields=first_name,last_name,profile_pic`。
- 不需要 BAUPA 的展示面（端点自带参与者信息）：
  - https://developers.facebook.com/docs/graph-api/reference/conversation/ — `participants` 字段：“`name` Page messaging only”, “`username` Instagram Messaging only”，同格含 scoped ID。
  - https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations — 消息详情示例中 IG 发信人为 `from: {username, id(IGSID)}`。
  - 即收件箱列表展示「IG 用户名 / Messenger 姓名 + scoped ID」可由 Conversations/Message 端点与 webhook（sender.id）满足；**头像 `profile_pic` 与用 PSID 反查 FB 资料则触发 BAUPA**。
- 与消息权限的关系：BAUPA 与三条消息权限**正交**——获批消息权限不自动获得读 User 字段的能力，反之亦然；两者同属「逐条 Advanced Access、需 Business Verification」的功能/权限体系（见 §3）。若收件箱 v1 只显示用户名/姓名+ID、不读头像，可不提 BAUPA；一旦 product 决定显示头像，第一版提审必须把它算进功能清单并单独录演示（录屏须能看到 ID 与 Name 被读出并在产品内呈现——社区驳回先例[二手，仅作线索]亦指向这一点，本调研不以二手定论）。

存疑：IG Login 侧发信人头像是否有官方支持路径（会话/消息示例只回 `username+id`），以及 BAUPA 对「客户自有 Page（非本方 portfolio 认领）」的覆盖与所需 token 类型，官方文档未正面回答，见文末。

### 2.4 自动化动作绑定（现有代码与官方口径的对应）

| 动作 | FB Page | IG (Facebook Login) | IG (Instagram Login) | 说明 |
| --- | --- | --- | --- | --- |
| 公开回复评论 `reply` | `pages_manage_engagement` + `pages_manage_metadata` | `instagram_manage_comments` + `pages_manage_metadata` | `instagram_business_manage_comments` | 触发靠 feed/comments webhook，故前两列带 metadata |
| 评论后私信 `dm`（Private Reply） | `pages_messaging` + `pages_manage_metadata` | `instagram_manage_messages` + `pages_manage_metadata` | `instagram_business_manage_messages` | 一次性、须在评论后窗口内（FB 官方：7 天内一条） |

- 代码位置：`facebook.provider.ts:2769-2810`、`instagram.provider.ts:2090-2131`、`instagram.standalone.provider.ts:386-414`（注释注明 one per comment, within 7 days）。
- 官方私信回复口径：https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages — “The private reply can only be a single message … and must be sent within seven days of the person publishing the post or comment.”（同页另注：IG 未绑定 Page 时用 IG Login 的 private replies 能力。）
- **勿混淆**：评论触发的私信（private reply，recipient=comment_id）与收件箱里对会话的回复（recipient=PSID/IGSID、标准窗口 RESPONSE）是两种发送形态，提审录屏须分别覆盖（见 §4.3）。

## 3. 前置条件

### 3.1 Advanced Access + App Review（对外服务时逐条必备）

- https://developers.facebook.com/documentation/development/graph-api/overview/access-levels
  - “If your app will be used by people who do not have a role on it, the permissions and features that your app requires will need Advanced Access.”
  - “Advanced Access, however, must be approved on an individual permission and feature basis through the App Review process.”
  - Standard Access 反面：“can only be requested from app users who have a role on the requesting app”；且 Standard  intended for development/testing。
- https://developers.facebook.com/documentation/instagram-platform/app-review （IG 侧同理明文）
  - “Your app must complete App Review before it can request permissions with Advanced Access from any app user…”
  - 场景表：Tech Provider 服务多商家（Instagram Login 或 Facebook Login）⇒ Advanced Access ⇒ App Review **Required**；仅自有业务 ⇒ Standard、不要求。
  - 迁移提示：FB Login→IG Login 的对应权限（`instagram_manage_messages`→`instagram_business_manage_messages`）可能被自动授予 Advanced Access、免审；未自动授予则须提交。本仓两套 App 并存，两边都要按各自清单提审（以 Dashboard 显示为准复核）。

### 3.2 Business Verification（Advanced Access 的硬门）

- https://developers.facebook.com/documentation/development/release/business-verification
  - “**Advanced Access now requires Business Verification.**”
  - “Apps that request advanced access … must be connected to a Business that has completed Business Verification. Until then, app users from other Businesses will be unable to grant these apps permissions and all features will be inactive.”
  - 例外：“If your app will only be used by app users who have a role on the app itself you do not need to complete verification…”
- IG Messaging 端点亦单列：https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations — “Your app must be owned by a verified business.”（IG 会话）

### 3.3 App 角色账号、测试资产与「标准窗口由真人发起」

- **录制/自测账号须有 App 角色**（Standard Access 只对角色用户生效）；IG Login 明文：测试者须三齐——
  - https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api — “Your app testers must have a role on your app, grant your app access to all the required permissions, and have a role on the Instagram professional account that owns the app.”
- **演示 Page/专业账号口径**：
  - FB Page：授权人须能执行相应 Page task——发消息要 `MESSAGING`（会话读取含 `MESSAGING` 或 `MODERATE`），订阅 feed 要 `CREATE_CONTENT/MANAGE/MODERATE` 其一（见 §2.1/§2.2 引文 URL）。演示 Page 须已把 App 装上（`POST /{page-id}/subscribed_apps`），否则收不到 webhook。
  - IG(Facebook Login)：专业账号须绑定该 Page，且账号侧须打开消息控制开关——
    - https://developers.facebook.com/documentation/business-messaging/instagram-messaging/get-started — “Instagram Settings > Messages and story replies > Message controls > Connected Tools > toggle Allow Access to Messages.”
  - IG(Instagram Login)：专业账号（不需绑 Page），token 为 Instagram User token，host `graph.instagram.com`（同 §2.2 的 Send Messages 页）。
- **会话须由对方发起、窗口有限**（演示设计前提）：
  - https://developers.facebook.com/docs/messenger-platform/overview — “A person must initiate the conversation.”；标准窗口多数情形 24 小时，Click-to-… 广告首条可达 7 天。
  - IG Login 同页：“Only after an Instagram user has sent your app user's Instagram professional account a message can your app send a message to the Instagram user.”
  - 含义：录屏不能由商家先发，必须外部真人账号先发消息打开窗口（见 §4.3 分镜）；自动欢迎语只能在对方首条之后触发，不能主动破冰。
- **App 模式表述的更新**：Business 类 App 已由「Development/Live 切换」改为 Standard/Advanced Access 模型（Access Levels 页：取消开关、改以 access level 区分）；Webhook 侧仍要求 App 已发布——
  - https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks — “Your app must be published, regardless of app review status, to receive webhooks.” 且未获批时 webhook 只发给有角色的人。
  - 12-07 手册 §6 的「Development 模式录屏账号必须是 App 角色、Inspector 邀请须桌面浏览器接受」属本仓实测经验（非官方明文），仍应保留为录制 checklist，但对外口径以 access level 表述为准。

### 3.4 Access Verification（Tech Provider）——官方已退役，须复核

- https://developers.facebook.com/docs/development/release/access-verification — 页首警告：“**Access Verification is no longer required.**” 并链 2026-10-09 退役公告；legacy 清单含 `business_management`、`instagram_basic`、`pages_show_list` 等本仓依赖项，**不含**三条消息权限本身。
- 处理：12-07 手册 §3.3「若被要求 Access Verification」的追加文案已过时；提审前以 App Dashboard 的 Verifications 面板实际状态为准，若仍显示要求则按面板提示完成（Business Verification 为其前置），不要按已退役流程预先准备材料。列为存疑跟踪项。

### 3.5 与本仓 12-07 手册现状的衔接

- 更新后的权限申请条件见[部署手册](../deployment.md)。评论自动化与私信各自控制权限申请，共享验证令牌。
- 上一轮驳回主因（手册头部与 §8）：审核员明言用途允许（“your apps' use case is allowed”），三条皆因演示不合格驳回——`instagram_business_content_publish` 缺平台侧验证、`pages_show_list` 没录出选 Page、`instagram_business_manage_comments` 被按 moderation 闭环要求。结论：本轮消息权限的胜负手同样在录屏脚本的完整性（§4），文案只决定「审什么」，录屏决定「过不过」。

## 4. 演示与文案要求

### 4.1 通则（每条权限都要过的四关）

出自官方 Screen Recordings 与 Common Mistakes（现行 URL 见来源清单）：

- 每条权限/功能须有录屏演示其真实使用；审核员无法从录屏核实需要该权限 ⇒ 该权限不予批准。
  - https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings — “If our reviewers are unable to verify that your app needs a specific permission or feature based on what you've shown in your recordings, you will not be approved…”
- 完整登录流：录制前登出测试账号，从 logged-out 到 logged-in 全程（含不用 Meta Login 登录的自有注册流亦要录）。
  - 同上 — “Capture the entire login flow, from logged-out to logged-in.”
- 授权授予：用业务登录按钮，展示用户授予权限、选 Page/账号的完整授权流，再展示使用该权限的功能。
  - 同上 — “show how your app user will use a business login button … and the app user granting your app the permission … Capture the complete authorization flow.”
- 数据使用闭环：展示用户访问数据并看到产品如何处置它（官方例：选 Page→建帖→发布→回 Page 看帖）。
  - 同上 — “show an app user accessing data that requires the permission or feature and show what your app does with that data.”
- 呈现规范：英文 UI、字幕/tooltips、解释按钮含义、1080p+、建议注解与放大、**省略音轨**（审核员不听音频）。
  - 同上 — “Use English as the app UI language” / “Omit audio; our reviewers will not listen to it.”
- 提交纪律（Common Mistakes）：应用不可访问/登录找不到/FB Login 定位不到 ⇒ 整单拒；假账号 ⇒ 整单拒；**为将来预申请权限 ⇒ 拒**（须等功能完成再单独提审）。
  - https://developers.facebook.com/docs/app-review/submission-guide/common-mistakes — “Only request permissions and features that your app currently needs.”

### 4.2 每条消息权限的 Notes 写法（接口 → 不做什么 → 视频看什么）

沿用手册 §3 的三句式（与官方「描述该权限如何使用 + 端到端录屏」的要求一致），逐条要点：

| 权限 | Notes 必含（接口与边界） | 官方 Screencast 明文要点 |
| --- | --- | --- |
| `pages_messaging` | 调 `POST /{PAGE_ID}/messages` 与 Conversations 端点读会话；由用户发起的会话、24h 标准窗口（广告首条 7d）内回复 + 收件箱浏览；**不做**主动群发、不做窗口外营销、不碰 IG 账号 | Demo app 给 Messenger 用户发消息且 Messenger inbox（web/手机）收到显示；生成 cURL（Dashboard Messenger 的 API Integration Helper）；录发送过程本身，勿用收信截图（权限表 P 节原文） |
| `instagram_manage_messages` | 用 Page token 调 IG Messaging 端点读 thread/回复 Direct；前置 `instagram_basic`+`pages_manage_metadata`，账号须开 Connected Tools 开关；**不做**绕过对方首条消息的主动私信 | Demo app 发消息给 IG 用户且 IG inbox 客户端收到；生成 cURL（Dashboard Instagram）；录发送而非收信截图（同上 I 节） |
| `instagram_business_manage_messages` | `graph.instagram.com` + IG User token，`POST /<IG_ID>/messages`（recipient=IGSID）；依赖 `instagram_business_basic`；**不含**任何 Facebook Page 步骤 | 同上：发送录制 + 原生 IG inbox 收到显示 + cURL（Dashboard Instagram 的 Helper） |
| `pages_manage_metadata` | 连接/启用自动化时 `POST /{page-id}/subscribed_apps?subscribed_fields=feed,messages` 安装 App 并订阅 webhook（本仓 `subscribeToAutomations`）；仅订阅收件箱/评论事件、更新订阅设置；**不用于**读消息正文内容本身（正文归消息权限） | 演示用户在产品内订阅 webhook 事件或更新 Page 设置（权限表 P 节：Demonstrate how your app user subscribes to webhook events or updates the settings…） |
| BAUPA（功能，如提审） | 仅调 User Profile API 读 opt-in 用户的 `name/profile_pic` 展示在收件箱头像位；**不读** locale/timezone/gender、不做广告定向 | 录屏须看到资料被读出并在产品中呈现（功能页允许用途：business app experience 内读 User 字段） |

官方原文锚（权限表）：https://developers.facebook.com/documentation/development/permissions

- `pages_messaging` Screencast：“Demonstrate your app sending a message to a Messenger user, and demonstrate the Messenger inbox client (either web or mobile app) receiving and displaying the sent message.” + “Make sure it is a recording of the message being sent from the app to the user, instead of sharing screenshots…”
- `instagram_manage_messages` Screencast：“Demonstrate your app sending a message to an Instagram user, and demonstrate the Instagram inbox client … receiving and displaying the sent message” + cURL via “Meta App Dashboard > Instagram”。
- `instagram_business_manage_messages` Screencast 同上结构（Dashboard > Instagram 的 Helper 生成 cURL）。
- `pages_manage_metadata` Use Case：“Provide specific examples of why your app needs to manage accounts, settings, or webhooks for a page on behalf of other users…”

**文案风险**：权限表中 `pages_messaging` 的 Use Case Description 行写的是“why your app requires creating and managing ads…”（与消息用途无关，疑似官方误植），填写时勿照抄该句；以 allowed usage 与 Messaging 官方清单（customer support / user-initiated interactive experiences）为准撰写具体例子。列入存疑。

### 4.3 录屏脚本要点（真实用户旅程 + 自动化）

以 IG 官方「Apps for Other Businesses」为骨架（Messenger 旅程同构，授权按钮换 Facebook Login for Business），官方要求录屏覆盖：

- https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses
  - 设置面：“How to log into your app” / “How to grant your app appropriate permissions with Facebook Login for Business” / “set up an automated experience or custom inbox solution…”
  - 测试面：“How to initiate a conversation with the experience or solution we create” / “how to send messages to it, and how to reply to and delete those messages”（自定义收件箱）
  - 自动化面：“Show a user sending a message to the Instagram business account.” / “Show how the automated experience responds to the user message within 30 seconds.”
  - unsent 面：“How to test unsent message processing…”（须在说明里写清如何测试未送达/失败消息的处理）
  - 审核约束：“Make sure that the app you are recording is the same app that you are submitting for review, otherwise your submission will be rejected.”

据此，每列收件箱 + 自动化的必录分镜（字幕逐镜点名权限与接口）：

1. **登录与授权（每支视频开头，0 跳剪）**：App 登出态 → 登录 → 点连接（FB Login for Business / Business Login for Instagram）→ consent 弹窗停留看清权限列表 → Edit settings 选目标 Page / IG 账号 → Continue 回跳。Standalone 段字幕须点明 “Instagram Login — no facebook.com step”（手册 §4.2 的教训：无字幕会被误认素材复用）。
2. **连接落点**：回 App 看到频道卡片/收件箱入口；字幕标注订阅动作（`subscribed_fields=feed,messages`）——这是 `pages_manage_metadata` 唯一可视证据（现行代码在连接时自动订阅，见 §6；若产品无显式按钮，须靠字幕+连接流程呈现，风险见存疑）。
3. **外部真人发起**：切换到第二个真实账号（非商家号、非 App 角色的纯外部用户），在 facebook.com/instagram.com（或原生 App，地址栏/域名入镜）向演示 Page/IG 发私信（含关键词时触发欢迎语的那条），字幕点名“外部用户发起，会话窗口由此打开”。
4. **收件箱实时出现**：回 App 收件箱，消息不刷新（或仅等待 webhook 到达）即出现；点开见正文、发信人标识（IG 用户名 / Messenger 姓名+头像位若含 BAUPA）与时间；字幕标注 webhook `messages` 事件到端到端时延。
5. **窗口内人工回复送达**：在收件箱内由人工输入并发送回复 → 一镜到底切到原生客户端看见同一条回复（web 记域名、手机记界面）→ 切回 App 见已发送态。截图拼接代替此镜必驳（§4.1 引文）。
6. **自动化欢迎/关键词**（与人工回复分开录）：产品内创建规则（欢迎语：对方首条任意消息；关键词：文本匹配）并启用 → 外部重来一条匹配消息 → 自动回复在可计时画面内出现（官方 IG 口径 30 秒内）→ 原生客户端见自动回复正文一字不差；再录评论触发的公开回复 + 私信回复（recipient=comment）各一条，与会话回复以字幕区分。
7. **管理面**（收件箱提审含）：删除一条消息/会话的操作录一遍（官方测试面含 delete；IG Login 的 conversations 端点无删除消息能力时，须在说明中写清产品内删除的实际语义——仅本地隐藏还是平台删除——并实际演示）。
8. **失败/未送达**（unsent）：官方要求说明如何测试——建议录一条窗口外或被拦截的发送尝试，展示产品内失败态与不重复发送的处理；至少在 step-by-step 文档里写明复现步骤（官方 Verification 要求详尽分步，见来源清单的 App Review 内容页）。

字幕与冻结：英文 UI + 英文字幕烧录；消息正文/关键词/冻结文案在 Notes、字幕、平台侧三处逐字一致（手册 §4.0/§4.2 的冻结纪律）；模块提示：Messenger/IG 原生客户端保留地址栏更能自证非拼接（手册 §4.0.1），但官方仅要求 either web or mobile app（权限表原文），手机录屏亦可。

### 4.4 提交说明（Verification details）的官方骨架

- https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses
  - 逐步说明须含：“How to log into your website/service” / “How to grant your app appropriate permissions with Facebook Login” / “set up an automated experience or custom inbox solution…”
  - 凭证口径：“Do not include personal Facebook or Instagram account details or Facebook or Instagram test user credentials. We will use our own Facebook accounts to test your service (our reviewers do not need to be granted any roles on your app).”——即审核员用自有账号测试产品，产品侧须自助可达；演示账号密码过期/频道失效属「应用不可访问」整单拒风险（Common Mistakes，见 §4.1）。
- `business_management` 须在提交中三连声明：作为 `pages_messaging`、`pages_show_list` 的依赖；IG 侧作为 `instagram_manage_messages` 的依赖；录屏清楚展示 Page 管理员在登录流中选资产并授予权限，并告知管理员须显式授予业务资产管理权（同页 `business_management` 节原文）。

## 5. 数据合规义务

### 5.1 Data Handling 问卷：私信数据须声明什么

- 触发与周期：https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/data-handling-questions — “Completing our data handling questions is a requirement for: Apps that require access to use cases, permissions or features (…advanced access)”；已上线/有 Advanced 的 App 须在年度 Data Use Checkup 中年年重答；问卷目的在验证个人数据「processed and transferred securely」并合规于 Platform Terms 与 Developer Policies。
- 问卷实质内容（预览页）：https://developers.facebook.com/docs/development/release/data-handling-questions/questions-preview
  - 数据处理者/服务商清单（含自有公司）：哪些法律主体会接触 Platform Data、服务类别（7 选）、处理国家；“Platform Data is any data you receive from Meta (e.g., Meta user ID, email address, profile picture, Meta API user access token, and app secret).”
  - 数据控制者：谁决定目的与手段（法人名 + 所在国）。
  - 公权力请求：过去 12 个月是否提供过用户个人数据、有哪些合法性审查/挑战/最小化/留档流程。
- 对私信功能的落点（按实际数据流盘点，不按架构想当然）：
  - Platform Data 最小集：会话/消息正文与附件 URL、发信人 scoped ID（PSID/IGSID）与用户名/姓名、头像 URL（若读）、消息/会话 ID、自动化命中记录里的发送方 ID 与关键词、Page/IG token。
  - 媒体：官方明言分享媒体只回 URL——“Only the URL for the shared media or post is included in the webhooks notification when a customer sends a message with a share.”（IG Login Send Messages Limitations；Conversations API 同）；而 CDN URL「内容删除/过期后即停止返回」——https://developers.facebook.com/docs/messenger-platform/overview（CDN URLs 行）。若产品把附件转存自有对象存储，则自有副本从删除/保留义务中出来（见 §5.2）。
  - 处理者盘点须按部署事实：数据库/云托管、对象存储、邮件通知（正文若含消息摘要）、错误监控上下文若含正文等都会构成接触面；12-07 手册姊妹篇 `data-handling.zh-CN.md` §2.2 已有实际流向取证表（本调研引用为线索，提审前以现网配置复核：开了哪家云、是否开 AI/邮件/监控）。
  - 附件规格亦属需声明处理的类型：IG Login 消息支持图/音/视频/PDF 等（大小上限见 Send Messages 页 Media 表），收件箱若落库保存附件 URL/二进制须在保留策略里言明。

### 5.2 数据删除义务与回调

- https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback
  - “all apps must inform users in their privacy policy how to request deletion of their data.”
  - 回调触发：用户在 FB 设置移除 App 并点 Send Request 后，Meta 以 signed_request POST 到回调，内含 app-scoped user ID。
  - 回调硬要求：“must use the secure HTTPS protocol and must be listed in the Data Deletion Request URL field”；须 “Initiate the deletion of any data your app has from Facebook about the user.” 并返回 `{url, confirmation_code}` 供用户查状态（含拒绝理由说明）。
  - 后果：“Failure to comply … may result in your callback being removed or your app being disabled.”
  - FAQ 要点：每 21 天有待删 ID 清单通知、可在 Dashboard 高级设置下载（保留 60 天）；须 promptly 删除；无需提交删除证明；也可在 Basic Settings 只填「删除说明 URL」二选一满足形式。
- 对私信的工程含义（coding 验收，见 §6）：删除执行面须覆盖收件箱消息表、会话参与者 scoped ID、媒体副本/缓存、自动化运行记录中的发送方标识；回调的 app-scoped ID 对应的是授权人（商家管理员），DM 发信人是另一批 PSID/IGSID——产品须在隐私政策与 Disconnect 删除路径中言明「断开频道即删该频道全部会话数据」，否则「发信人要求删除」在回调链路内无映射（此映射缺口官方未给方案，列存疑但须在产品侧闭合）。

### 5.3 年度复核

- https://developers.facebook.com/documentation/development/graph-api/overview/access-levels — “Apps that have Advanced Access … must complete Data Use Checkup, which is an annual process…”。
- 后果面：Advanced 权限长期不用 90 天须由用户重新授予（权限表 Ways to ask 节：“If your app does not use a permission for 90 days … your app user must regrant”）；收件箱长期无消息的频道重连时须容忍权限子集授予。

### 5.4 Human Agent 功能与「禁自动化」红线

官方定义（三处一致）：

- https://developers.facebook.com/documentation/development/features-reference/human-agent — “Brands and human agent platform providers can use the `human_agent` tag to respond … manually outside the 24-hour standard messaging window. This tag extends … to 7 days…”；Allowed usage 仅 “Provide human agent support in cases where a user's issue cannot be resolved in the standard messaging window.”；且须 App Review 成功 + Business Verification。
- https://developers.facebook.com/documentation/development/features-reference （Human Agent 节 Screencast）：“Demonstrate that the human agent replies … outside the 24-hour standard messaging window (within 7 days …). Show the reply composed and sent manually by the human agent … in one continuous take — screenshots … are not sufficient.”
- https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages （Message tags）：“For messaging flows that require an escalation path, the Human Agent tag allows a business representative to manually respond to a person's messages within a 7-day period.” 同页另禁：“Message Tags may not be used to send promotional content…”
- IG 提审页的人工客服口径：https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses — “This feature is optional. Only request this feature if you have a custom inbox solution to process human agent escalations and your agents need up to 7 days to respond…” 描述须解释「为何需要超过 24 小时最长 7 天」；且自定义收件箱的定义是人工读/回/删自动化无法处理的剩余消息。

**红线裁定**：`human_agent` tag 只能由真人客服在收件箱手动发送时使用；欢迎语/关键词等任何自动化路径**禁止**携带该 tag、禁止以 TAGGED 形式借道窗口外发送。自动化发送只能走标准窗口内 RESPONSE（会话）或评论后 7 天内的一次性 private reply（广告点击首条窗口除外）。

代码强制点（本仓现状 + 收件箱 coding 须落）：

- 现状已核：`libraries/` 全域搜索 `HUMAN_AGENT|human_agent` **零命中**；现有发送路径——评论私信 `automationDm`（FB `facebook.provider.ts:2811+`、IG 共用 `instagram.provider.ts:2132+`）只发 `{recipient:{comment_id}, message:{text}}`，无 tag 参数，属「禁用 by construction」。收件箱新发送服务必须保持这条隔离，新增测试断言自动化调用方永不产生 tag（见 §6）。
- 收件箱人工发送服务：仅当 (a) 调用主体为已登录的人工用户（非 Temporal/activity/自动化引擎的系统调用）、(b) Human Agent 功能的 Advanced Access 已获批、(c) 距用户最后一条消息/in-thread 动作 ≤7 天、(d) 内容非推广性质，四者齐备才允许附 `tag: HUMAN_AGENT`（`messaging_type: TAGGED`）；任一不满足，窗口内走 RESPONSE、窗口外拒绝发送并在 UI 提示。24h 内的回复不得滥用 tag（官方要求录屏演示的是窗口外场景，tag 不是常规回复通道）。
- IG Login 侧注意：IG Login 的 Send Messages 页只讲标准窗口与自动化升级路径，Features Reference 亦将 Human Agent 列为 IG Login 可申请功能（App Review for Instagram API 的 IG Login 清单含 Human Agent）；是否在 IG Login 传输中同样以 tag 形式发出、两列是否同批提审，须以提交时 Dashboard 的功能清单复核（存疑）。

另附自动化披露义务（coding 相关）：官方要求适用法律下自动体验在对话开头/长时间中断后/人机交接时披露机器人身份（加州/德国市场尤其）——https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages（Informing Users 节示例语“I'm the [Page Name] bot”）。欢迎语模板须可承载披露句，提审录屏里出现披露句更稳妥。

## 6. coding 验收前提

> 本节为「提审交付标准」票的验收清单来源；代码锚点为 2026-12-15 复核现状，官方依据在各条标注。

### 6.1 提审环境切换

1. 验证回调时，设置 `META_WEBHOOK_VERIFY_TOKEN` 和 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY=true`。开启私信时同时设置 `DIRECT_MESSAGES_WEBHOOKS_ONLY=true`。此时连接仅请求基础权限。
2. 录制私信演示时，在独立审核环境设置 `DIRECT_MESSAGES_ENABLED=true` 和 `DIRECT_MESSAGES_WEBHOOKS_ONLY=false`。保持评论只收即可。三个 Meta 登录方式都通过 `requestedScopes()` 合并基础权限与该登录方式的可选权限。已有渠道需要重新授权才可增加权限。
3. 录制评论自动化演示时，保留验证令牌并关闭评论只收。向商户开放前按登录方式核实平台审批和渠道实授权限。

### 6.2 按已授 scope 门控（收件箱须复用）

- 现有门控在 `AutomationService.channelActions()`（`automation.service.ts:104-120`）：取频道已存/平台实授 scopes（`getGrantedScopes`），动作 `scopes` 全含才放行；`getAutomationTypes()` 在 `!automationsEnabled()` 返回空（同文件:96-100），各写路径均有段控守卫（该文件多处 `if (!automationsEnabled())`）。
- 平台实授读取：FB 与 IG(FB) 的 `grantedScopes()` 走 `metaGrantedScopes(token)`（`facebook.provider.ts:2692`、`instagram.provider.ts:2005-2008`）；IG Login 无此读取，注释表明沿用连接时权限（`instagram.provider.ts:2003-2004`）。收件箱权限判定须走同一来源，禁止前端自报。
- 验收：未授消息权限的频道，收件箱入口/消息动作不可见或禁用并提示重连；历史频道（段二前连接）不自动获得收件箱能力（代码注释已言明须重连，`automation.service.ts:102-103`）。

### 6.3 Webhook 订阅与消息事件落点

- 订阅：`subscribeToAutomations`——FB 试 `['feed','messages']`，仅当平台拒订本身时降级为 `['feed']`（`facebook.provider.ts:2747-2753`）；IG(FB) 默认字段 `['feed']` 由上层注入、`metaSubscribe` 合并读取既有订阅只扩展不覆盖（同文件:2064-2072 与 `metaSubscribe` 的 merge 说明:2586-2589）；Standalone 传 `['comments','messages']` 到 `graph.instagram.com`（`instagram.standalone.provider.ts:366-373`）。
- 事件解析现状：`metaMessageEvents()` 只收文本、非 echo、ID 合法校验（`facebook.provider.ts:2564-2584`），并入 `automationEvents`（:2734）供触发器使用。**收件箱 coding 前置缺口**：附件/分享/贴纸/已删除标记、`mid`/时间戳、echo（自方发送回声）同步、IG Login 的完整 `messaging_*` 字段（`messaging_seen/postbacks/referrals` 等）均须先补解析与落库设计（字段口径见 IG Messaging Webhooks 页，来源清单），否则录屏中「实时出现、发送回声、附件」三镜无法成立。
- 官方前提对应：字段须在 App 级（Dashboard）与 Page 级（subscribed_apps）双双订阅才会送达（Pages subscribed_apps 参考页口径；IG 字段在 Dashboard 订阅，见 Webhooks for Instagram 页）——coding 验收须包含「双级订阅状态可自检」（读回 subscribed_fields）的运维检查，Dashboard 未勾字段而代码已订阅属于静默不达。

### 6.4 发送窗口与 tag 的代码红线

- 标准窗口内普通回复走 RESPONSE；评论私信走 recipient=comment_id 的一次性 private reply——现状即如此（§5.4 代码证据），验收须以测试锁死：自动化路径的请求体不得出现 `tag`/`messaging_type=TAGGED` 字段（建议在两列 `automationDm` 与共享 IG 发送函数加断言测试）。
- 收件箱人工发送（新增）须实现 §5.4 的四条件门：人工主体校验、Human Agent Advanced 获批的独立开关（不得借 `automationsEnabled()` 充当，两个功能分开提审分开开）、距末条用户消息 ≤7d、非推广内容提示；窗口外且不满足条件时拒绝发送而非静默降级。
- 频控与窗口时长注意官方口径：标准窗口多为 24h、广告首条 7d（§3.3）；产品内「窗口倒计时/已过期」文案须与此一致，不得向商家承诺窗口外可达。

### 6.5 提审环境与录制前自检（交付标准票直接引用）

- [ ] 演示环境两段切换到位（§6.1 段二），`FRONTEND_URL` 公网 HTTPS，三列回调已在 Dashboard 登记（消息 webhook 字段：Page 的 `feed/messages`；IG 的 `messages/messaging_*`）。
- [ ] 演示资产三齐：FB 演示 Page 归属 Business portfolio、授权人具 `MESSAGING`（+`MODERATE`）task、Page 已装 App（subscribed_apps 可读回）；IG(FB) 绑 Page 且打开 Connected Tools 的 Allow Access to Messages；IG(Standalone) 专业号、测试账号具 App 角色 + IG 账号角色（官方三齐要求，§3.3）。
- [ ] 审核员账号（产品自有登录）可独立登录、密码未过期；按官方口径不交付个人 FB/IG 密码（§4.4），如需 App 角色向导须在说明中同步（录屏前以非管理员 Tester 账号完整跑通一条旅程并确认不抛 NotEnoughScopes）。
- [ ] Business Verification 已完成并连到 App；三条消息权限 + 依赖项在 Dashboard 为 Advanced Access 申请态；BAUPA 如含则单列功能申请（§2.3）；Access Verification 面板状态已复核（§3.4）。
- [ ] Data Handling 问卷答案与现网部署一致（处理器/控制者/国家），隐私政策含删除请求方式，Data Deletion Callback（HTTPS）可用并已用删 App 流程自测（§5.1-5.2）。
- [ ] 冻结文案三处一致（Notes/录屏字幕/平台侧原文）、英文 UI、1080p+、带字幕注解、无音轨（§4.1、§4.3）。

## 7. 仍存疑项

1. **BAUPA 的覆盖边界**：User Profile API 读 `name/profile_pic` 的 Advanced Access 是否覆盖「以 Page token 读客户自有 Page 的发信人 PSID」（非本方 portfolio 认领的 Page）、是否须商家 Page 已被其 Business Manager 认领、获批后既有以 FLB 签发的 Page token 是否可直接调用——官方仅给定义与 opt-in 条件，社区提问无官方答复（developers.facebook.com/community 线程 38192721047008288，仅线索）。对策：收件箱 v1 若不读头像则不提审 BAUPA；要头像须先以自有测试 Page 实测再决定清单。
2. **IG Login 发信人头像**：IG Login 的 Conversations/Message 示例只回 `username+id`，官方未给 IG 发信人 `profile_picture` 的读取路径；收件箱 IG 列头像位应按「无头像、显用户名」设计，勿默认 BAUPA 可解。
3. **`pages_messaging` 的 Use Case 行疑似误植**：权限表该行 Use Case 写成广告类文案（见 §4.2），与 allowed usage 不符；以 allowed usage 与 Messenger Overview 的 customer-support 口径撰写，提交后以审核回执校准。
4. **Access Verification 退役的 Dashboard 实际状态**：官方页首称不再要求（2026-10-09 公告），但存量 App 面板可能仍显示旧任务；提审时以面板为准并截图留存（§3.4）。
5. **`pages_manage_metadata` 的录屏证据形态**：官方要求演示「订阅 webhook 事件或更新设置」，而本仓订阅发生在连接流程内自动完成、无显式按钮；字幕+连接流可否被认定为「演示订阅」无官方明文。若审核要求更强证据，产品侧可能需在自动化启用页给出可视的订阅动作（coding 候选，非官方强制）。
6. **Human Agent 在 IG Login 侧的传输形态与提审打包**：功能清单含 IG Login，但 Send Messages（IG Login）正文未展开 tag 用法；与消息权限同批或分批、两列是否共用一份功能审批，须以提交时 Dashboard 实际清单确认（Human Agent 可选，收件箱v1仅窗内回复则不提）。
7. **Data Deletion 回调与 DM 发信人的映射**：回调 signed_request 给的是授权人 app-scoped ID，DM 发信人（PSID/IGSID）不在其中；「商家删除请求如何删到访客会话数据」「访客经隐私政策渠道请求删除如何定位」官方无指引，须产品侧以「按 Page/IG 频道断开即全删 + 按 scoped ID 检索删除」闭合，并在隐私政策中写明（§5.2）。

## 8. 官方来源清单（developers.facebook.com 一手）

| 主题 | URL | 本报告引用点 |
| --- | --- | --- |
| 权限总表与 Requirements | https://developers.facebook.com/documentation/development/permissions | §2.0–2.2、§4.2（`pages_messaging`/`instagram_manage_messages`/`instagram_business_manage_messages`/`pages_manage_metadata` 依赖、allowed usage、Screencast） |
| Messenger Platform Overview | https://developers.facebook.com/docs/messenger-platform/overview | §1、§2.1 权限集与 `business_management` 依赖、任务要求、发起方与窗口、scoped ID、CDN URL |
| Conversations API（Messenger/IG） | https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations | §2.1 端点权限、verified business、消息参与者示例 |
| Send a message（Messenger） | https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages | §2.4 private reply 7 天、§5.4 tag/Human Agent、自动披露、窗口与 RESPONSE |
| Webhooks for Pages | https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/ | §2.2 feed/messages 权限与 task、subscribed_apps 安装 |
| Page Subscribed Apps 参考 | https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps/ | §6.3 双级订阅、权限（创建需 metadata+show_list） |
| Conversation 参考（Graph） | https://developers.facebook.com/docs/graph-api/reference/conversation/ | §2.3 participants 字段（name 仅 Messenger、username 仅 IG）与端点权限 |
| IG Messaging Webhooks | https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks | §2.2 三权限运行条件、published 要求；§6.3 事件字段 |
| Get started with Instagram Messaging | https://developers.facebook.com/documentation/business-messaging/instagram-messaging/get-started | §3.3 Connected Tools 开关、token 流程 |
| IG Login Send Messages | https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api | §2.2 权限与 host、§3.3 测试者三齐、窗口、媒体类型与限制 |
| IG Login Get Conversations | https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api | §2.2 权限清单、消息结构示例 |
| IG Login 迁移指南（Login 形态对照） | https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide | §1（三列分开）背景 |
| Instagram Platform Overview（形态对照表） | https://developers.facebook.com/documentation/instagram-platform/overview | §2.1 三形态权限族对照、Human Agent 将窗口延至 7 天 |
| App Review for Instagram API | https://developers.facebook.com/documentation/instagram-platform/app-review | §3.1 场景表、IG Login 可申请清单（含 Human Agent）、迁移自动授予 |
| Access Levels | https://developers.facebook.com/documentation/development/graph-api/overview/access-levels | §3.1 Standard/Advanced、§5.3 年度 Data Use Checkup |
| Business Verification | https://developers.facebook.com/documentation/development/release/business-verification | §3.2 Advanced 硬门与未验证后果 |
| Access Verification（已退役警告） | https://developers.facebook.com/docs/development/release/access-verification | §3.4 legacy 清单与退役状态 |
| Screen Recordings | https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings | §4.1 登录流/授权流/数据用途/呈现规范 |
| Common Mistakes | https://developers.facebook.com/docs/app-review/submission-guide/common-mistakes | §4.1 不可达/假账号/预申请整单拒 |
| IG Messaging App Review（Apps for Other Businesses） | https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-other-businesses | §4.3–4.4 录屏骨架（30 秒响应、unsent、删除、凭证口径）、`business_management` 三连声明、Human Agent 可选口径 |
| Human Agent（功能页） | https://developers.facebook.com/documentation/development/features-reference/human-agent | §5.4 定义、App Review+Business Verification |
| Features Reference（总表） | https://developers.facebook.com/documentation/development/features-reference | §5.4 Human Agent Screencast 一镜到底要求；§2.3 BAUPA 段 |
| Business Asset User Profile Access（功能页） | https://developers.facebook.com/docs/features-reference/business-asset-user-profile-access/ | §2.3 字段定义、审+验证+或签合同 |
| User Profile API（Messenger） | https://developers.facebook.com/documentation/business-messaging/messenger-platform/identity/user-profile | §2.3 BAUPA 硬条件、opt-in 入口、字段-功能对照表 |
| Data Handling Questions（总览） | https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/data-handling-questions | §5.1 触发与年度周期 |
| Data Handling Questions Content（预览） | https://developers.facebook.com/docs/development/release/data-handling-questions/questions-preview | §5.1 处理器/控制者/公权力三组问题、Platform Data 定义 |
| Data Deletion Request Callback | https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback | §5.2 隐私政策义务、HTTPS 回调、{url,confirmation_code}、21 天清单 |

本地线索（非官方定论，仅内部引用）：`social-media-home/.scratch/postiz-meta-app-review/permissions-and-screencasts.zh-CN.md` §头部与 §8（上一轮驳回结论）、§2/§6/§7（开关与录制纪律）；同目录 `data-handling.zh-CN.md` §0–§2（部署形态判定与数据流取证表，提审前须按现网复核）。
