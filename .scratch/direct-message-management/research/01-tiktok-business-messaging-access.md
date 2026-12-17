# 01 TikTok Business Messaging 准入核实与申请路径（官方文档调研）

> 决策票：`.scratch/direct-message-management/issues/01-tiktok-business-messaging-access.md`
> 调研日期：2026-12-15。定论只引 TikTok 官方一手文档（`business-api.tiktok.com` / `ads.tiktok.com` 官方域；官方页内链至 ByteDance Lark 表单者注明为官方页所链表单）；二手来源仅作线索、未作定论。背景代码在 `libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider.ts`，仅作对照，见 §4。
> 结构：结论 → 开发者准入（安全审查材料/步骤）→ 账号资格判定 → 授权流程与现有 token 复用判断 → Open Beta 地区与排除 → coding 后用户门户申请步骤清单 → 官方来源清单。
> **门户实际状态不可见**：该应用在 TikTok 开发者门户内的当前状态（是否 approved、是否已选 Business Messaging、DSPR/USDS 是否已提交/通过）无法从代码或公开文档得知，一律标为「用户确认项」，见 §6。

## 1. 结论

**一句话：现有应用与现有 token 机制都可复用、无需新应用，但复用的是「应用 + 流程」，不是「已存 token 实例」——Postiz 必须先在门户完成 DSPR（美国账号另加 USDS 审查 + Addendum）拿到 Business Messaging scope of permission，再让已连接用户重新授权授予私信 scopes，新 token 才能调用 `/business/message/*`。**

逐项定论：

1. **开发者准入是硬门槛、按账号注册地分三档**（见 §2）：
   - 全部地区：必须通过 Data Security & Privacy Review (DSPR)，「无例外」——“you will not be able to obtain Business Messaging scope of permission for your developer app without completing the data security and privacy review process. There are no exceptions.”
   - 仅美国注册账号：DSPR + US Data Security Review (USDSR) 通过 + 签署 USDS Addendum，三者缺一不可；
   - EEA / 瑞士 / 英国注册账号：API 尚未开放，审查通过也调不了（见 §5）。
   - 前置条件是「已有 approved developer app 和 valid app ID」；DSPR 评估期通常 2–4 周、USDSR 提交后 7–10 个工作日（均不含跟进往返），流程全程邮件、门户无进度查询。
2. **账号侧三条件：Advanced Access 或 VBA + 账号主年满 18 + 非排除地区**（见 §3）：私信端点页统一要求账号是 Advanced Access 或 Verified Business Account (VBA)、账号主 over 18，并以 `/business/get/` 的 `has_advanced_access` 为确认手段。官方字段口径有一处含糊（见 §3.2 存疑），安全判定取 `has_advanced_access == true || is_business_account == true`（后者即 VBA），两者都需 `user.account.type` scope。
3. **授权与 token 与现有发布流程同源**（见 §4）：Business Messaging 用的是同一个 TikTok account holder 授权（`tiktok.com/v2/auth/authorize`）、同一个 `/tt_user/oauth2/token/` 与 `/tt_user/oauth2/refresh_token/`、同样的 `open_id → business_id` 与 `Access-Token` 头。差别只在用户要额外授予 4 项私信权限。access_token 有效 1 天、refresh_token 1 年，与现有代码硬编码 23 小时过期完全一致；收私信走 Webhook（app 级订阅一次即可），1 天短 token 可由 refresh_token 静默续期，不构成收件箱的长连接障碍，但 refresh_token 到期或被撤销就必须用户重新授权。
4. **地区按「TikTok 账号注册地」判定，不按开发者所在地、也不按用户当前所在地**（见 §5）：Open Beta 覆盖 APAC、LATAM、METAP、North America；EEA/瑞士/英国注册账号授权成功也调不通、消息也取不到。官方文档未给可服务端判定账号注册地的字段（`/business/get/` 只有受众国家分布 `audience_countries`，不是账号注册地），渠道过滤无法在连接时靠 API 字段预判——这是 coding 票要面对的缺口。
5. **不需要新应用**（见 §2.4、§4.3）：官方「Update app permissions」明说调整权限无需新建 developer application，在门户自助改 Scope of permission、填理由、等 2–3 个工作日审核即可；DSPR/USDSR 则是 scope of permission 的前置，不是可以跳过的普通 scope 审核。

仍存疑（详见各节与 §6 末）：`has_advanced_access` 对 VBA 是否必然为 true（官方两处表述不一致）；账号主年龄与账号注册地无官方查询字段；4 项私信权限的人类名与机器 scope 名（`message.list.*`）的精确一一对应官方未成表；DSPR 通过后在门户选 Business Messaging 的具体呈现顺序（是否需先通过审查才能勾选）只能以门户实际操作为准。

## 2. 开发者准入（安全审查材料/步骤）

### 2.1 总则：审查是 Business Messaging scope of permission 的前置

- https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3
  - “Business Messaging API developers are required to complete necessary reviews as a prerequisite for Business Messaging API access.”
  - 申请前置：“You have an approved developer app and a valid app ID. If you don't have an approved developer app yet, you can apply for a new one and include "**Ad Account Management**", "**CTX Events Management**" and "**Measurement**" scopes of permission in your application.”
- https://business-api.tiktok.com/portal/docs/data-security-and-privacy-review/v1.3
  - “Before obtaining the Business Messaging scope of permission for your developer app, we require all potential developers to complete the Data Security and Privacy Review ("DSPR"). This review assesses the maturity of each developer's privacy and security practices, ensuring they align with both regulatory requirements and TikTok's compliance standards before accessing customer data.”
  - “you will not be able to obtain Business Messaging scope of permission for your developer app without completing the data security and privacy review process. There are no exceptions.”

> 注：Access 页对「尚无 approved app 者」建议在新应用申请中包含 Ad Account Management / CTX Events Management / Measurement 三个 scope——这是其给新应用的官方指引原文，与 Postiz 现有应用是否已含这些 scope 无关；现有应用若已 approved，只需走审查 + 权限更新（§2.4），不要据此新建应用。

### 2.2 DSPR：数据安全与隐私审查（所有地区必需）

审查范围（官方原文节选）：

- https://business-api.tiktok.com/portal/docs/data-security-and-privacy-review/v1.3
  - “TikTok must validate access, processing and/or storage of Protected Data, business headquarters location, level of foreign ownership, primary and alternate workforce location(s), system location(s), and subcontractor(s) utilization of all prospective and current Business Messaging API developers.”

官方对开发者的期待（材料清单即照此准备，均引自上页）：

| 方面 | 官方要求要点 | 原文短引 |
| --- | --- | --- |
| 隐私负责人 | 有专人负责数据隐私合规并作联系点；特定辖区要求 DPO | “there should be individuals responsible for overseeing data privacy compliance” |
| 隐私通知 | 覆盖收集什么/为什么/如何用/转到哪/如何保护/存多久 | “what data will be collected, why this data is collected, how this data will be used, where this data will be transferred, how this data will be protected, and how long this data will be stored” |
| 数据主体权利 | 能协助用户行使访问、下载、更新、删除等权利 | “Developers must be able to assist TikTok account users in fulfilling these rights” |
| 数据保留/删除 | 不得超必要期限保存；用户撤销授权后须及时删除个人数据 | “When a TikTok account user no longer authorizes sharing data with a developer, the developer must delete the personal data in a timely manner.” |
| 数据最小化 | 只请求业务目的所需的最少数据与 API | “developers should only request access to API that is required to achieve their specific business purpose” |
| 信息安全政策 | 有成文信息安全框架、定期评审、高层签核 | “regularly reviewed, updated, and signed off by senior leadership” |
| 网络/端点安全 | 网络隔离 + NIDS/HIPS 类监控；端点杀毒/主机入侵防护、定期扫描 | “implement network security tools, such as NIDS or HIPS” |
| 安全基线 | 域名/工具强制口令策略、管理员 MFA、屏幕自动锁定（如 15 分钟）、周期性安全培训 | “Multifactor Authentication (MFA) for administrator accounts, Screen auto-lock after a time period (for example, 15 minutes)” |
| 数据保护 | 个人数据静态加密至少 AES-256 或 RSA-1024 以上、传输 TLSv1.2+ | “encrypt all personal data at-rest using at least AES-256 or RSA-1024 higher, data in-transit with TLSv1.2 or above” |
| 访问控制 | 成文 Access Control 政策、最小权限、日志留存、权限至少年审 | “based on "Need-to-know" and "Least-privilege" principle” |
| 漏洞管理 | 威胁持续监控与修复；漏洞扫描/渗透测试并留存报告 | “Vulnerability scans or penetration testings should be conducted and reports should be retained.” |
| 事件管理 | 成文事件响应政策、至少年演练、事件报告留档 | “Incident drills should be conducted at least annually” |

时间与加速材料：

- https://business-api.tiktok.com/portal/docs/data-security-and-privacy-review/v1.3
  - “The assessment will normally take 2-4 weeks. In order to speed up the approval process, we recommend you provide more details and supporting documents, such as ISO27001 certificate or SOC 2 report, and the latest vulnerability scan or penetration testing report.”
  - “If your application is rejected, please refer to the assessor's comments to provide additional information.”

### 2.3 USDSR：美国数据安全审查（仅美国注册账号必需）

- https://business-api.tiktok.com/portal/docs/us-data-security-review/v1.3
  - “All developers managing Business Messaging for TikTok accounts signed up in the US must pass this review and agree to the USDS Addendum.”
  - “a developer app cannot obtain Business Messaging scope of permission without approval from the US Data Security team and agreement on USDS addendum”
  - “this review process typically can take 7-10 business days after submission, dependent upon follow-ups with the developer and timely submission”
  - “Upon approval from this process, TikTok will reach out to execute the USDS Addendum.”
  - “We recommend you provide more details and supporting documents, such as ISO27001 certificate or SOC 2 report, and the latest vulnerability scan or penetration testing report, so as to speed up the approval process.”
- https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3
  - “For TikTok accounts signed up in the US, only developers who have passed [the Data security & privacy review], [the US data security review], and agreed to the USDS Addendum, are permitted to call the Business Messaging API on behalf of these accounts. TikTok will reach out to developers who have passed the US Data Security Review for USDS Addendum execution via email.”
  - “For TikTok accounts signed up in all other regions (Rest of World), developers who have passed [the Data security & privacy review] are permitted to call the Business Messaging API on behalf of these accounts.”
  - FAQ（USDS 被拒后果）：“If you fail to pass the US data security review … If proceeded and approved, you will still be able to use the Business Messaging API for TikTok accounts registered outside the US.”
  - FAQ（是否现在就含美国）：“Including the US in your application will require your company to undergo an additional US data security review, which may extend the overall review timeline. … we recommend excluding the US from this application … You can always apply to add US access later”

**Restricted Countries（美国准入的公司侧硬条件，用户须自评）**：

- https://business-api.tiktok.com/portal/docs/us-data-security-review/v1.3
  - “Developers located in, organized under the laws of, or with Ultimate Beneficial Owners (UBOs) from Restricted Countries — such as China (including Hong Kong), Russia, Iran, North Korea, Cuba, and Syria — may not be eligible to launch an app or obtain Business Messaging scope of permission in the US market.”
  - “This restriction also applies to entities with ownership structures that aggregate to more than 25% total ownership by individuals or entities from Restricted Countries, even if no single owner exceeds the threshold.”

> 含义：若申请主体位于/受中国（含香港）等受限辖区法律管辖、或相关 UBO/聚合持股 >25%，按官方原文**可能不具备**美国市场资格——这与「只做非美账号」是两条不同的路（后者只需 DSPR）。申请主体的实际股权/注册地属用户确认项，本报告不定论。

### 2.4 申请流程与时间线（DSPR / USDSR 共用 intake）

- https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3
  - 起始表单（官方页所链 ByteDance Lark 表单）：“Please start your application by submitting your information through [this form](https://bytedance.sg.larkoffice.com/share/base/form/shrlg7vFArGhg9V20neYCEwIKrb).”
  - “The TikTok API for Business team will process your request and initiate the review process within 10 working days after your submission.”
  - DSPR 问卷邮件主题：“TikTok/ByteDance Third-Party Due Diligence Questionnaire” (“DSPR DDQ”)，发至表单所填联系人邮箱；
  - USDS 问卷邮件主题：“A questionnaire request from TikTok U.S. Data Security Inc.” (“USDS VAQ”)，“is likely to arrive in the mailbox around one week later than the DSPR DDQ”；
  - “The USDS VAQ is the most critical initiative for developers intending to manage TikTok accounts signed up in the US. Please prioritize completing and submitting it by the deadline in the email”
  - 加速建议：“provide detailed responses along with relevant supporting documents, such as an ISO 27001 certificate, SOC 2 report, or recent vulnerability scan or penetration test report”
  - 进度不可自助查询：“both reviews are manually managed by TikTok and progress tracking is not available through the developer portal for self-serve developers.” 无需澄清而获批时以邮件通知；“developer support tickets are intended for technical issues only and cannot be used to check the status of review processes.”

门户内增删权限本身为自助、免新建应用（普通 scope 更新口径；Business Messaging 须在审查通过后方能取得其 scope）：

- https://business-api.tiktok.com/portal/docs/app-permissions/v1.3
  - “If you need to make adjustments to your permission, you do not need to create a new developer application or submit a ticket at Developer Ticket Platform. You can update these yourself.”
  - 步骤：“click **My Apps** and click the developer application name you would like to update” → “click **Scope of permission**” → “Click the edit icon and select the new permissions” → 填写与新 scope 对齐的理由并 Submit；
  - “Your application will now be reviewed by the team. Please note that this process may take between two and three business days.”

另一项与 scope 增加相关的官方表单（是否触发取决于本次增加是否包含 TikTok Accounts scope，用户确认）：

- https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3 与 https://business-api.tiktok.com/portal/docs/create-a-developer-app/v1.3
  - “starting March 20, 2026 at 00:00 (GMT+0), developers must complete the [Accounts API Access Application Form](https://bytedance.sg.larkoffice.com/share/base/form/shrlgu4WEvtSXpEDLcCw56u4Rfc) before submitting a new developer app or requesting a scope increase that includes the "TikTok Accounts" permission scope”

## 3. 账号资格判定

### 3.1 三条件总则（私信端点页的 Before you start）

`/business/message/*` 各端点页（conversations / messages / send / media download 等）统一列出三项前置，以会话列表页为代表：

- https://business-api.tiktok.com/portal/docs/get-a-list-of-conversations/v1.3
  - “Ensure that you [have completed the necessary data security and privacy reviews and obtained access to Business Messaging API] before calling this endpoint.”
  - “Ensure the TikTok account is a TikTok Account with Advanced Access or Verified Business Account. … To confirm this, use [/business/get/](https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3) and check whether the response parameter `has_advanced_access` is `true` for the TikTok account.”
  - “Ensure the TikTok account owner is over 18 years old.”
- 同口径见 https://business-api.tiktok.com/portal/docs/get-a-list-of-messages/v1.3 、https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3 、https://business-api.tiktok.com/portal/docs/download-an-image-from-a-message/v1.3 （三项 before-you-start 原文一致）。

Access 页 FAQ 的账号侧定论：

- https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3
  - “The Business Messaging API only supports TikTok Accounts with Advanced Access or Verified Business Accounts ("VBA", Business Accounts verified with additional business details). General TikTok Accounts are not eligible, but users can upgrade their TikTok accounts' entitlement level.”
  - “We recommend upgrading to a VBA to unlock more tools and features.”

Entitlement 三级定义（谁可升级到哪级）：

- https://ads.tiktok.com/resources/help/article/about-tiktok-account-entitlements
  - 三级为 “General TikTok Account , TikTok Account with Advanced Access , or Verified Business Account”；
  - Advanced Access：“This intermediate level is granted when you link your TikTok account to a TikTok for Business account or an unverified Business Center.”
  - VBA：“The highest level, granted after successful business verification. … (formerly known as Registered Business Account)”
  - VBA 在功能表多处标注 “All Advanced Access Features”（即 VBA 覆盖 Advanced 的功能集）。

### 3.2 判定字段：`/business/get/`（官方字段口径与存疑）

- https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3 （端点 `GET https://business-api.tiktok.com/open_api/v1.3/business/get/`，`business_id` 传 token 响应中的 `open_id`，`fields` 指定字段）
  - `has_advanced_access`：“Whether the TikTok account is a TikTok Account with Advanced Access.” 响应表 Required permission 列为 `user.account.type`。
  - `is_business_account`：“Whether the TikTok account is a TikTok Verified Business Account.”（VBA 判定字段），Supported values `true`/`false`，Required permission 同为 `user.account.type`；字段说明另注：“This metric is only available when the TikTok account user has granted you the new permission scope "user.account.type".”
  - scope 未授予时的官方动作：“If the permission scope has not been granted to you, follow the steps outlined in [Authorization] to enable the TikTok account user to reauthorize your app with the permission scope.”
  - 易混淆字段 `is_verified` 不是 VBA：“Whether TikTok has provided a verified badge to the TikTok account after confirming that it belongs to the user it represents.”——不得用它判定 Business Messaging 资格。

**存疑（官方表述不一致，coding 时须保守处理）**：私信端点页说「用 `has_advanced_access` 确认 Advanced Access **或** VBA」，但 `/business/get/` 字段定义把 `has_advanced_access` 定义为「是 Advanced Access 账号」。官方未在已查页面明确写明 VBA 账号的 `has_advanced_access` 是否必为 `true`（示例响应中两字段可同时为 true，不能定论）。因此**推论**：可判定条件取并集——`has_advanced_access === true || is_business_account === true`（均为 true 视为满足；任一 true 视为满足）。若日后实测发现 VBA 账号 `has_advanced_access=false` 而业务上应可用，则并集判定正是为了覆盖此情形；反之若官方本意为 VBA 必然回 true，并集判定亦无误杀。建议 coding 票用真实 VBA 测试账号各验一次并记录。

### 3.3 年龄条件：只有要求、没有查询字段

- 要求原文见 §3.1（“Ensure the TikTok account owner is over 18 years old.”，多端点页一致）。
- **查不到**：`/business/get/` 的 fields 列表（已查 Supported fields 全表）无账号主年龄字段；`audience_ages` 是受众年龄分布，不是账号主年龄。官方页面未说明如何以 API 判定账号主是否成年，也未说明不符时的错误码口径（本报告未抓取 Return Codes 全表逐一核对到年龄错误码，列存疑）。coding 含义：年龄只能当服务端资格（不合规时调用失败并按错误提示降级），不能在连接时预检拦截。

### 3.4 订阅 Webhook 的账号侧附加要求（收件箱相关）

- https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
  - 授权前须提醒商家：“set TikTok accounts to accept direct messages from everyone in the TikTok app before authorizing a developer app to manage messages. Otherwise, it requires the TikTok account owner to manually accept the message request … before receiving webhooks.”
  - 部分自动消息事件以授权持续有效为条件（同页事件说明）：“The authorization must remain valid and active. If the authorization expires or is revoked, you will no longer receive `im_auto_message_config_update` events for the TikTok account.”（对普通私信事件的对应口径见该页 `im_send_msg` 等事件说明，coding 票按事件逐项核。）

## 4. 授权流程与现有 token 复用判断

### 4.1 Business Messaging 官方授权流程

- https://business-api.tiktok.com/portal/docs/authorization/v1.3
  - 前置：“You've created a TikTok For Business account.” / “You've registered as a developer.” / “You've created a developer app.” / 已上传 App logo（“upload a JPG, JPEG, or PNG image that's no larger than 512 * 512 pixels in size”，未上传则授权页报错：“users will see an error page when they try to authorize the app”）/ 已配置 redirect URL / “You [have obtained access to Business Messaging API]”。
  - Step 1：“Share the TikTok account holder authorization URL with the business … Ensure that you have selected the **Business Messaging** permission for your developer app.” URL 在门户 “My Apps > App Detail > Basic Information > TikTok account holder authorization URL”；找不到时去 “Authorization > Scope of permission” 确认已选 “TikTok Accounts” permission。可加 `state` 防 CSRF：“you can include a unique state query parameter in the authorization URL to mitigate CSRF attacks”。
  - Step 2 商家须逐项授权的 4 项权限（原文）：
    1. “Send messages or interactions to other accounts on your behalf”
    2. “Read messages in your inbox (including direct messages)”
    3. “Read your TikTok account type”
    4. “Read and manage messages in your inbox (including direct messages)”
  - 授权后重定向回配置的 TikTok account holder redirect URL 并带 `code=`：“The redirect URL will include a `code=`, which is the `auth_code` required to subsequently generate an access token for API access through [/tt_user/oauth2/token/]”。
  - 自动跳过页规则：“If the TikTok account user has previously authorized the developer app for the same permissions, the permission scope review and approval page will be skipped. Instead, the TikTok account user will be directly redirected to the redirect URL without `auth_code` appended.” 禁用自动跳转：“manually append `&disable_auto_auth=1` to the TikTok account holder authorization URL”，示例为 `https://www.tiktok.com/v2/auth/authorize?{parameters}&disable_auto_auth=1`。
- 通用授权对比（Accounts 通道）：
  - https://business-api.tiktok.com/portal/docs/id=1781891256601602 （Authorization，generic-authorization）
    - “The authorization for Accounts API/Mentions API is performed via TikTok organic account.”；TikTok account user 授权的 “Authorization code … Valid for 10 minutes and can be used only once.”
- https://business-api.tiktok.com/portal/docs/accounts-api-authorization/v1.3
  - “The TikTok account user reviews and approves the authorization request. The TikTok account user can revoke the authorization at any time from within the TikTok app.”
  - redirect URL 规则示例：必须以 `/` 结尾、https、无 query/anchor/端口（与代码现有尾斜杠处理一致，见 §4.3）。

### 4.2 Token：端点、有效期与刷新（Authentication 页）

- https://business-api.tiktok.com/portal/docs/business-messaging-api-authentication/v1.3
  - “With the authorization code you receive after authorization by the business (the TikTok account user), you can make a request to the endpoint /tt_user/oauth2/token/ to get an `access_token` for subsequent API requests and a `refresh_token` for access token renewal.”
  - “The `access_token` is valid for one day.”（示例 `expires_in: 86400`）；“If an access token expires, you need to make a request to the /tt_user/oauth2/refresh_token/ endpoint to renew the access token.”
  - “The `refresh_token` is valid for one year.”（示例 `refresh_token_expires_in: 31536000`）；“If the refresh token expires, the developer needs to request the user to re-authorize their application via the user authorization workflow.”
  - token 请求参数：`client_id` / `client_secret` 取自 My Apps 的 App Detail > Basic Information；`grant_type=authorization_code`；`auth_code` “The code is valid for 10 minutes and can only be used once.”；`redirect_uri` “Its value must be the same as the TikTok account holder redirect URL set in the app.”
  - 响应字段：`access_token`、`refresh_token`、`scope`（“The scope of permissions granted to the access token.”）、`open_id`（“Application specific unique ID of the TikTok account.”）等。官方 Success 示例的 scope 串含 `message.list.manage`、`message.list.send`、`message.list.read`、`user.account.type`（与发布类 scopes 混排于一串示例中）。
  - 刷新端点同页：`POST /tt_user/oauth2/refresh_token/`，`grant_type=refresh_token` + 现有 `refresh_token`，响应同样回 `scope` 等字段。
- 已授 scopes 可用 token 反查（coding 验证手段）：
  - https://business-api.tiktok.com/portal/docs/id=1765927978092545
    - `POST /tt_user/token_info/get/` 传 `app_id` + `access_token`，返回 `scope`（“Scope of permissions for the specified access token.”）。
- 私信端点鉴权口径（与发布端点同形）：
  - https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3
    - 请求头 “Access-Token Required … A short-term access token authorized by the TikTok account owner.”；`business_id` 传 “the `open_id` field returned in the response of [/tt_user/oauth2/token/]”。

端点权限分组（API Reference，门户 Scope of permission 的勾选单位）：

- https://business-api.tiktok.com/portal/docs/api-reference/v1.3
  - `/business/message/send/` 与 `/business/message/media/upload/` 归 “Business Messaging > Business Messaging Send”；
  - `/business/message/conversation/list/`、`/business/message/content/list/`、`/business/message/media/download/`、`/business/message/capabilities/get/` 归 “Business Messaging > Business Messaging Read”；
  - 自动消息组归 “Business Messaging > Auto Message Setting”；
  - Webhook 配置三端点（`/business/webhook/update|list|delete/`）标注 “No permission needed”（以 app_id/secret 调用，不以用户 token 的 Business Messaging scope 为条件——但订阅本身须发生在商家授权之后，见 §4.4）。

**存疑**：上述「人类权限名 ↔ 机器 scope 名」未在已查官方页面成表。Authorization 页只列 4 项人类权限名，Authentication 示例串里出现 `message.list.read` / `message.list.send` / `message.list.manage` / `user.account.type`，Credential 层可合理推测后者对应「Read your TikTok account type」、前三者对应 Read/Send/manage 三组，但官方未逐条标注映射；Webhook 页仅明示部分自动消息事件需要 `message.list.read` scope（“the TikTok account owner needs to authorize your developer app with the `message.list.read` scope”）。**实现更新**。Postiz 已内置上述四项权限名，使用账号同意与 `/tt_user/token_info/get/` 实授权限的交集。生产前仍需验证平台实际行为，见[权限手册](../permission-requests.md)第 7.4 节。

### 4.3 与现有代码对照：复用判断

现有实现（`libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider.ts`）：

- scopes 为发布集：L46–53 `user.info.basic, user.info.username, user.info.stats, video.list, video.upload, video.publish`（**不含任何 `message.*`，也不含 `user.account.type`**）；
- 授权 URL 手工拼接：L345–360 `https://www.tiktok.com/v2/auth/authorize/?client_key=…&redirect_uri=…&state=…&response_type=code&disable_auto_auth=1&scope=…`；
- 换 token：L379–393 `POST {baseUrl}/tt_user/oauth2/token/`，body `{client_id, client_secret, grant_type:'authorization_code', auth_code, redirect_uri}`，解构 `{access_token, refresh_token, scope, open_id}` 并 `checkScopes(this.scopes, scope)`（L411–413）；L423 用 23 小时硬编码过期；
- 刷新：L296–310 `POST {baseUrl}/tt_user/oauth2/refresh_token/`，body `{client_id, client_secret, grant_type:'refresh_token', refresh_token}`；L334 同样 23 小时；
- `open_id` 直接作所有 Business API 的 `business_id`（L336–338 注释与存储）；`/business/get/` 目前只 requesting `username/display_name/profile_image`（L256–263），未取 `has_advanced_access` / `is_business_account`；
- redirect 带尾斜杠的历史约束（L64–73、官方规则同见 §4.1 Accounts Authorization 页）。

判断（定论 + 推论分开）：

1. **流程与端点可原样复用**（定论）：官方 BM 授权走同一 TikTok account holder 通道、同一 token/refresh 端点、同样的请求参数与响应字段、同样 `Access-Token` 头与 `open_id→business_id` 口径（§4.1–4.2 引文）。代码的 authorize URL 拼接形式与官方 `disable_auto_auth=1` 示例同形，且已带 `disable_auto_auth=1` + `state`，满足「重新授权拿新 scopes 不被自动跳过页吞掉 code」的要求。
2. **已存 token 实例不可直接调私信**（定论依据 + 推论）：官方要求用户在使用前先逐项授权 §4.1 的 4 项权限；现有 token 是以发布 scopes 授予的，`scope` 字段里没有私信权限。官方对「未授予所需 scope」给的动作是让用户重新授权（§3.2 引文）。官方页面未明文写「refresh 无法扩 scope」，但 refresh 语义是按既有授权续发同 scope 的 token（响应回 `scope` 字段）——**推论**：旧 refresh_token 续出的新 token scope 不会自动包含上线后新增的私信权限，必须走一次新的 authorize → auth_code → token，让用户把 §4.1 四项一并授予，并且 coding 侧要把 BM 机器 scope 名加入 authorize 的 `scope=` 参数与 `checkScopes` 校验集（机器名核定见 §4.2 存疑）。重授权后新发的 refresh_token 才同时覆盖发布与私信，1 年期对收件箱的实际含义见 §4.4。
3. **无需新应用**（定论）：Access 页只要求已有 approved app + valid app ID（§2.1）；App permissions 页明说调权限无需新 application（§2.4）。阻碍不在应用本身，而在该应用是否已通过 DSPR（及按市场需要的 USDSR）并取得 BM scope。前提「现有应用已 approved」代码不可见，列 §6 用户确认项。

### 4.4 token 有效期对私信收发的实际含义

- **access_token 1 天**：长驻收件箱不能指望单 token；但现有刷新链路（refresh_token 换新 access_token）原样可用，后台任务在调用 `/business/message/*` 前续期即可，与发布路径同一套 RefreshToken 重试语义。官方：“If an access token expires, you need to make a request to the /tt_user/oauth2/refresh_token/ endpoint to renew the access token.”（§4.2）
- **refresh_token 1 年**：收件箱免打扰窗口上限是「距上次用户授权 ≤1 年」；到期后按官方必须走用户授权 workflow 重走（§4.2 引文）。用户在 TikTok App 内可随时撤销授权（§4.1 Accounts 页引文），撤销后 webhook 与 API 调用应预期失效并提示重连。
- **收消息主路径是 Webhook，不是轮询**：
  - https://business-api.tiktok.com/portal/docs/manage-direct-messages-for-a-business-account/v1.3
    - “When a TikTok user sends a message to the business, you'll receive a Webhook notification.” / “The initial message from the TikTok user will trigger a conversation event along with a unique `conversation_id`.”
    - 回复：“You can respond to the TikTok user by making a request to [/business/message/send/] using the `conversation_id` provided in the webhook notification.”
    - “You are prohibited from initiating a conversation or messaging any TikTok user who has not started a conversation with you.”
  - Webhook 订阅在 app 级、授权后配置一次：
    - https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3
      - “You (Developers) need to subscribe to Business Messaging Webhooks at the developer app level, after receiving authorization from a business. After completing the Webhook configuration for your developer app, you'll receive Webhook notifications for all businesses that have authorized your developer app, without needing to resubscribe for each new business.”
      - 调用 `/business/webhook/update/` 传 `app_id`、`secret`、`event_type=DIRECT_MESSAGE`、`callback_url` 配置回调。
  - 轮询兜底的官方边界（写进 coding 预期）：会话列表仅最近 90 天、最多 100 条（https://business-api.tiktok.com/portal/docs/get-a-list-of-conversations/v1.3 ，“Only the conversations from the past 90 days are accessible, and a maximum of 100 conversations will be returned.”）；消息内容每次仅最近 20 条（https://business-api.tiktok.com/portal/docs/get-a-list-of-messages/v1.3 ，“A maximum of 20 of the most recent messages will be returned for each conversation.”）。

## 5. Open Beta 地区与排除

### 5.1 Open Beta 覆盖范围（产品页口径）

- https://business-api.tiktok.com/portal/docs/business-messaging-api/v1.3
  - “TikTok Business Messaging API is **now in Open Beta in APAC, LATAM, METAP, and North America**. To learn more about regional availability, see [Access to Business Messaging API]”

### 5.2 排除与条件准入（Access 页口径，为准入判定依据）

- https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3
  - 排除：“The Business Messaging API is not yet available in the European Economic Area, Switzerland or the UK market. For TikTok accounts signed up in those regions, developers cannot call the Business Messaging API on behalf of these accounts. Additionally, direct messages sent from TikTok accounts in these regions cannot be retrieved via the Business Messaging API or Webhooks.”
  - 美国条件准入：见 §2.3 引文（DSPR + USDSR + USDS Addendum）。
  - ROW 准入：见 §2.3 引文（仅 DSPR）。
  - “The availability of specific features of Business Messaging API may vary in regions. Please refer to the API documentation for details.”
  - 地区定义 FAQ：“The region is determined by the sign-up location of the TikTok account on TikTok. Your approved reviews determine which regions your Business Messaging API integration can support.” 官方建议营销话术：“TikTok Business Messaging features are available for all TikTok accounts except those signed up in the US, the European Economic Area, Switzerland and the UK”（通过 USDSR 后可去掉 “the US”）。
  - 授权成功也调不通的 FAQ：“while the TikTok account user successfully authorizes your developer app with multiple scopes of permissions, your app will not be able to retrieve or interact with any related data through the Business Messaging API. As a result, Business Messaging API calls will fail and you may encounter errors, even if authorization was technically successful.”
  - 产品边界 FAQ：“TikTok Business Messaging and TikTok Shop Messaging are distinct messaging systems. Integration with the TikTok Business Messaging API does not allow management of TikTok Shop Messages.”

口径合并（推论）：Open Beta 地理（APAC/LATAM/METAP/North America）是产品页的覆盖现状，Access 页的三档规则（排除 EEA/瑞士/英国、美国条件、其余 DSPR）是准入判定依据；两者不冲突的读法是「beta 先在上述大区放量，个区内仍受三档规则约束、且具体功能可再按区收窄」。渠道文案建议直接用 Access 页官方推荐句式按自身审查状态生成（见上引文）。

功能级地区收窄示例（不要与通用私信准入混淆）：

- https://business-api.tiktok.com/portal/docs/enable-or-disable-comment-to-message-for-a-business-account/v1.3
  - “The Comment-to-Message feature is only available for TikTok accounts registered in the US, Vietnam, Indonesia, and Thailand.” 且该功能另要求 VBA 或「Advanced Access with [TikTok Messaging Ads] history in the last 7 days」（Before you start）。这是 Comment-to-Message 的加严条件，不是普通收发私信的门槛，coding 私信收件箱不要把这条当通用过滤。

### 5.3 对渠道过滤的影响（缺口）

- 判定对象是**账号注册地**（§5.2 FAQ），但已查 `/business/get/` 字段表无账号注册地/国家字段；唯一的国家类字段 `audience_countries` 是粉丝分布（“Follower top countries or regions. The distribution of your followers by their location…”，且需 `user.insights` scope、≥100 粉丝方有数据），**不能**代替账号注册地做准入过滤。
- 后果（推论，供 coding 票）：连接时无法用 API 字段预判「该 TikTok 账号是否 EEA/瑞士/英国注册、是否需 US 档」；只能在实际调用时接受失败并降级（对用户提示不可该区使用）。是否要在连接表单加用户自声明地区、或连接后做一次只读探测调用，官方文档未给方法，属产品/coding 决策，本报告只标缺口。账号主年龄同理（§3.3）。

## 6. coding 后用户门户申请步骤清单

> 责任划分：门户操作、公司安全材料、问卷作答、Addendum 签署一律是**用户方（Postiz 运营方持门户账号者 / 公司合规安全负责人）**的动作；coding 方只负责在 §6 第 8 步之后改 scopes 与端点调用并验证。下表「官方依据」均为一手页，步骤顺序为综合各页的推导（§2.4、§2.3、§4），门户实际呈现若与顺序冲突以门户提示 + 上表官方页为准。
>
> **用户确认项**（代码/公开文档不可见，须登录门户核对后回填）：① 现有应用（`TIKTOK_BUSINESS_CLIENT_ID` 对应应用）当前状态是否 approved、App ID/Secret 与代码环境变量是否同一应用；② 是否已勾选 Business Messaging / TikTok Accounts；③ DSPR/USDSR intake 是否曾提交及结果；④ 公司主体注册地/UBO/持股是否触 Restricted Countries（§2.3）与 >25% 聚合规则；⑤ 本次 scope 增加是否触发 Accounts API Access Application Form（§2.4）；⑥ App logo 是否已上传（≤512×512）、redirect URL 是否为代码现用尾斜杠 URL。

| # | 步骤（门户/材料） | 材料/输入 | 责任人 | 官方依据（短引） | 完成判据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 登录开发者门户确认现有应用状态：My Apps → 该应用为 approved、App ID 有效；记录 Verification Status | 门户账号登录权 | 用户（门户持有人） | Access 页：“You have an approved developer app and a valid app ID.” | 应用状态为 approved；非 approved 则先走补审/重提（见 §2.1 注） |
| 2 | 决定本次申请是否含美国账号市场：仅做非美账号则只走 DSPR；含美账号另走 USDSR | 目标市场决策（产品范围） | 用户（业务负责人） | Access FAQ：“we recommend excluding the US from this application” until needed | ตัดสินใจ留痕（影响后续问卷范围与时间线） |
| 3 | 提交 Business Messaging intake 表单（官方页所链 Lark 表单），在表单中如实填公司/联系人/股权/办公与系统所在地、子承包商等信息 | 公司主体信息、联系人邮箱（收 DDQ/VAQ）、HQ/工作地/系统地/子承包商清单、UBO 与持股结构 | 用户（合规/安全负责人） | “Please start your application by submitting your information through [this form]”；审查方将校验 “business headquarters location, level of foreign ownership…”（DSPR 页） | 表单提交成功；官方 “within 10 working days” 内启动审查 |
| 4 | 准备并随问卷提交安全隐私材料：ISO 27001 证书或 SOC 2 报告、最近漏洞扫描/渗透测试报告；按 §2.2 表逐项备隐私通知、数据主体权利流程、保留/删除政策（撤权即删）、访问控制与年审记录、加密（AES-256+/RSA-1024+、TLS1.2+）、MFA 与安全基线、事件响应政策与年演练记录等证据 | 上述证书/报告与政策文档；无证书则按问卷逐项详答（官方建议详答 + 支撑文件加速） | 用户（安全负责人） | “such as ISO27001 certificate or SOC 2 report, and the latest vulnerability scan or penetration testing report”（DSPR 页）；期待清单见 §2.2 | 材料包齐；联系人邮箱可收件（DDQ 标题 “TikTok/ByteDance Third-Party Due Diligence Questionnaire”） |
| 5 | 完成 DSPR DDQ 问卷并按邮件期限提交；跟进补充问题 | DDQ 问卷作答 | 用户（安全负责人） | 邮件主题与送达见 §2.4；“please complete and submit the DSPR DDQ … as soon as you receive them”；评估期 “normally take 2-4 weeks” | 收到通过邮件（官方：无澄清获批以邮件通知；门户无进度条） |
| 6 | （含美市场才做）完成 USDS VAQ 并按期提交；通过后按邮件执行 USDS Addendum 签署 | VAQ 作答、UBO/受限辖区自评材料、Addendum 签署 | 用户（合规负责人/授权签署人） | “must pass this review and agree to the USDS Addendum”；“typically can take 7-10 business days after submission”；受限辖区与 >25% 规则见 §2.3 | 收到通过通知并完成 Addendum 执行（官方通过后邮件联系执行） |
| 7 | （用户确认）若门户要求，先完成 Accounts API Access Application Form（同邮箱口径以门户提示为准） | 表单所问信息 | 用户（门户持有人） | “developers must complete the [Accounts API Access Application Form] before … requesting a scope increase that includes the "TikTok Accounts" permission scope”（/business/get/ 页、Create developer app 页） | 表单提交成功（不确定是否触发则在第 8 步提交时看门户拦截提示） |
| 8 | 门户给现有应用加 Business Messaging 权限：My Apps → 应用名 → Scope of permission → 编辑勾选 Business Messaging（并确认 TikTok Accounts 在选）、填与新 scope 对齐的理由 → Submit | 理由文案（描述私信收发用途，与所选 scope 对齐）、App logo（≤512×512 JPG/JPEG/PNG，未上传先补） | 用户（门户持有人） | “you do not need to create a new developer application”；步骤与 “between two and three business days” 审核（App permissions 页）；logo 要求见 Authorization 页 | 审核通过，门户可见 Business Messaging 已选且 Basic Information 出现 TikTok account holder authorization URL |
| 9 | coding 交付后验证闭环（coding 方）：authorize URL 加入私信 scopes（含 `user.account.type`）→ 测试账号重授权 → `/tt_user/token_info/get/` 核对返回 scope 含私信机器 scope → `/business/get/` 验 `has_advanced_access`/`is_business_account` → 用测试会话调 conversation/list、content/list、send 各一次 | 测试用 Advanced/VBA 账号（注册地须在允许区）、测试会话 | coding 方执行，用户方提供测试账号与门户截图配合 | token_info 判据见 §4.2；字段判定见 §3.2；端点前置见 §3.1 | 三端点真实调用成功；存量已连接用户均须重授权一次（机器 scope 名以 token_info 实测为准，§4.2 存疑） |
| 10 | 配置 Webhook 订阅（app 级）：`/business/webhook/update/` 传 app_id/secret、`DIRECT_MESSAGE`、callback_url；提醒商家账号先开「接受所有人私信」再授权 | HTTPS callback_url、app secret | coding 方配置，用户方确保商家侧设置到位 | “subscribe to Business Messaging Webhooks at the developer app level, after receiving authorization”；“set TikTok accounts to accept direct messages from everyone”（Webhook 页） | callback 收到测试事件（im_send_msg 等） |

**仍存疑 / 查不到（待用户门户确认或实测，不要当定论引用）**：

1. `has_advanced_access` 对 VBA 账号的取值口径（§3.2）——官方两处不一致，判定暂取并集，须真实 VBA 账号实测。
2. 4 项人类权限名 ↔ `message.list.read/send/manage` + `user.account.type` 的精确映射官方未成表（§4.2）；用获准账号核对实授权限和各操作结果。
3. 账号注册地（EEA/瑞士/英国/美国判定）与账号主年龄均无官方 API 查询字段（§3.3、§5.3）；不合规时的具体错误码未逐项核对 Return Codes。
4. DSPR/USDS 通过后在门户勾 Business Messaging 的呈现顺序（先审后勾 vs 可先勾待审）——官方页只给前置关系（§2.1、§4.1 “have obtained access”），实际以门户操作为准（**用户确认项**）。
5. 现有应用的 approved 状态、已勾 scopes、历史 intake/审查状态、App logo 是否已传（**用户确认项**，见本节首注）。
6. Accounts API Access Application Form 是否被本次 scope 增加触发、是否须与开发者资料邮箱一致（官方只给触发条件一句，见 §2.4；同一邮箱口径未在一手页核到，不作定论）。
7. Open Beta 大区（APAC/LATAM/METAP/North America）与 Access 页「Rest of World 仅 DSPR」的边界在个别国家（如非 EEA 欧洲、印度等）如何落位，官方两页未给国家全表；以 Access 三档规则 + 具体功能页的地区注为准，存疑不扩推。

## 7. 官方来源清单

全部为官方一手页（访问日期 2026-12-15；正文经官方门户文档网关取得，URL 为门户规范页）：

| # | 页面 | URL | 本报告用途 |
| --- | --- | --- | --- |
| 1 | Access to Business Messaging API | https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3 | 三档准入、intake 表单、DSPR DDQ/USDS VAQ 时间线、地区定义、排除区 FAQ、Shop 与 DM 区分 |
| 2 | TikTok Business Messaging API data security & privacy review | https://business-api.tiktok.com/portal/docs/data-security-and-privacy-review/v1.3 | DSPR 强制性、校验范围、隐私/安全期待清单、2–4 周与加速材料 |
| 3 | US data security review for TikTok Business Messaging API | https://business-api.tiktok.com/portal/docs/us-data-security-review/v1.3 | USDSR 强制性 + Addendum、7–10 工作日、Restricted Countries 与 >25% 股权规则 |
| 4 | Business Messaging API（产品入口） | https://business-api.tiktok.com/portal/docs/business-messaging-api/v1.3 | Open Beta 覆盖 APAC/LATAM/METAP/North America |
| 5 | Business Messaging API Authorization | https://business-api.tiktok.com/portal/docs/authorization/v1.3 | 前置条件、authorization URL 位置、4 项须授权权限、disable_auto_auth、logo 要求 |
| 6 | Business Messaging API Authentication | https://business-api.tiktok.com/portal/docs/business-messaging-api-authentication/v1.3 | token/refresh 端点与参数、1 天/1 年有效期、scope 示例串、auth_code 10 分钟 |
| 7 | Authorization（通用对比，generic-authorization） | https://business-api.tiktok.com/portal/docs/id=1781891256601602 | Accounts 通道授权主体、TikTok account user auth_code 10 分钟口径 |
| 8 | Accounts API Authorization | https://business-api.tiktok.com/portal/docs/accounts-api-authorization/v1.3 | 用户可随时撤销授权、redirect URL 格式规则 |
| 9 | Get profile data of a TikTok account（`/business/get/`） | https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3 | `has_advanced_access` / `is_business_account` 定义与所需 `user.account.type`、未授 scope 时重授权、Accounts API 表单触发条件 |
| 10 | Get a list of conversations | https://business-api.tiktok.com/portal/docs/get-a-list-of-conversations/v1.3 | Before you start 三条件、90 天/100 条边界 |
| 11 | Get a list of messages | https://business-api.tiktok.com/portal/docs/get-a-list-of-messages/v1.3 | Before you start 三条件、20 条边界 |
| 12 | Send a message to a conversation | https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3 | Before you start 三条件、Access-Token/open_id 口径 |
| 13 | Download an image or a video from a message | https://business-api.tiktok.com/portal/docs/download-an-image-from-a-message/v1.3 | Before you start 三条件（媒体端点代表） |
| 14 | Manage direct messages for a TikTok account | https://business-api.tiktok.com/portal/docs/manage-direct-messages-for-a-business-account/v1.3 | 收消息走 Webhook、conversation_id 回复、禁止主动发起会话 |
| 15 | Subscribe to Business Messaging Webhook events via Webhooks API | https://business-api.tiktok.com/portal/docs/subscribe-to-business-messaging-webhook-events-via-webhooks-api/v1.3 | app 级订阅、DIRECT_MESSAGE 配置、商家先开「接受所有人私信」、部分事件需授权持续有效/`message.list.read` |
| 16 | Get the authorized TikTok account permission scopes via access token（`/tt_user/token_info/get/`） | https://business-api.tiktok.com/portal/docs/id=1765927978092545 | 以 access_token 反查已授 scope（验证手段） |
| 17 | API Reference（Business Messaging 分组） | https://business-api.tiktok.com/portal/docs/api-reference/v1.3 | 端点权限分组 Send/Read/Auto Message Setting、Webhook 端点 No permission needed |
| 18 | App permissions（Update app permissions） | https://business-api.tiktok.com/portal/docs/app-permissions/v1.3 | 自助改 Scope of permission、免新建应用、理由必填、2–3 工作日审核 |
| 19 | Create a developer app | https://business-api.tiktok.com/portal/docs/create-a-developer-app/v1.3 | Accounts API Access Application Form 触发条件（与 #9 双页互证） |
| 20 | Enable or disable Comment-to-Message for a TikTok account | https://business-api.tiktok.com/portal/docs/enable-or-disable-comment-to-message-for-a-business-account/v1.3 | 功能级地区收窄（US/VN/ID/TH）与加严资格，作非通用门槛的反例说明 |
| 21 | About TikTok account entitlements | https://ads.tiktok.com/resources/help/article/about-tiktok-account-entitlements | 三级 entitlement 定义、Advanced 授予方式、VBA 为最高级且覆盖 Advanced 功能 |
| 22 | Data security review intake form（官方页所链表单） | https://bytedance.sg.larkoffice.com/share/base/form/shrlg7vFArGhg9V20neYCEwIKrb | BM 审查申请入口（Access 页原文链出；域名为 ByteDance Lark，非 tiktok.com） |
| 23 | Accounts API Access Application Form（官方页所链表单） | https://bytedance.sg.larkoffice.com/share/base/form/shrlgu4WEvtSXpEDLcCw56u4Rfc | scope 增加含 TikTok Accounts 时的前置表单（#9/#19 原文链出） |

代码对照（非官方定论来源，仅现状描述）：`libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider.ts` L46–53（现有 scopes）、L64–73 与 L379–393（redirect 与 token 交换）、L296–310 与 L334/L423（refresh 与 23 小时过期）、L345–360（authorize URL）、L256–263（`/business/get/` 现取字段）、L336–338（`open_id` 作 `business_id`）。
