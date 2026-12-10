# Facebook Page AI Disclosure：排程工具与 Meta 原生入口的一手证据

查验日期：2026-12-09。

文件：`/Users/chancetio/Desktop/Web/postiz-app/.scratch/facebook-page-publishing-capabilities/other-platforms-evidence.md`

范围：Facebook Page 自然内容的 AI 自我声明；对照第三方排程工具及 Facebook/Meta 原生入口。“普通帖”在下文特指图片、链接、纯文字帖，视频/Reels 单列。Collaborators、Location 的实现及 Postiz 代码不在本文件的调查范围。

方法：读取官方帮助、产品公告、公开 API 文档；不登录、不读取凭据、不发布、不进行产品账户实测。已读取目标仓库 `AGENTS.md` 和 `docs/agents/issue-tracker.md`，写入前确认本文件不存在。仅创建本文件。

## 结论

1. **不能概括为“所有平台都只能先发布，再补 AI 标签”。** Facebook 原生帮助明确有发布前的 AI 开关；Meta 2026-12-02 公告也明确支持给已发布、因缺少声明而受到推荐限制的内容补标。这是用户操作能力证据，不是原生产品内部 API 调用顺序证据。[F1][F2]
2. **Publer 是本次找到的最明确的 Facebook Page 自动声明实例，但仅明确支持 videos/Reels。** 官方帮助说明在 Composer 预设，公开 API 文档说明传 `accounts[].ai_generated` 并向社交网络传递标记；同时明确 Facebook 图片、链接和纯文字帖会忽略该标记。不能拿 Publer 的“发布前设置”宣传证明普通帖可在 Facebook 创建请求中设置。[P1][P2][P3]
3. **Metricool 明确说 Facebook 没有其产品内的原生 AI flag。** 对 Facebook 提供的做法是给媒体加可见字样/贴图，或在 caption 中写声明。这不是 Facebook 原生 AI disclosure 字段。其通知发布文档只列 Instagram/TikTok，不能据此把 Facebook 归类成“AI 专用提醒发布”。[M1][M2]
4. **Buffer 的 AI 开关支持清单不含 Facebook。** 文档能证明其在列出的其他网络自动传递 disclosure；不能证明 Facebook 自动声明、普通帖补标流程或专门提醒用户到 Facebook 编辑。[B1]
5. **Hootsuite、Later、Sprout Social、SocialPilot：本次未找到可靠官方公开材料明确确认 Facebook Page AI disclosure 支持范围或实现流程。** 这不是“不支持”的确定结论，也不能把 AI 写作、内部标签、审批检查当成 Facebook AI 标签能力。[H1][H2][L1][S1][SP1]
6. **没有找到上述第三方产品公开确认其 Facebook 普通帖后端采用“先公开发布 → 再编辑 AI disclosure”的证据。** Meta v27 的确公开了编辑已有 Page post 的 `is_ai_generated`，但“已有对象”不等于“已公开发布”。单凭这份公告既不能证明创建接口支持，也不能证明所有实现都必须先公开曝光；普通帖端点和 unpublished/scheduled 状态的精确可行性应由 API 专项证据继续核实。[A1]

可对外使用的简短表述：

> 同类工具确实有“排程时先选 AI，发布流程自动处理”的产品体验，例如 Publer，但其 Facebook 支持明确限于视频和 Reels，图片/文字/链接帖不在支持范围。公开资料没有披露它是否内部先发后改，因此不能说大家都这样实现。Facebook 原生入口则有发布前开关，也支持对已发布内容补标；原生 UI 能力不能直接等同于第三方 Graph API 能力。

## 产品对照

| 产品/入口 | Facebook Page 原生 AI 声明的公开证据 | 内容范围 | 自动传递、手动操作或提醒 | 能否判断内部创建/编辑顺序 |
| --- | --- | --- | --- | --- |
| Publer | **明确支持部分类型** | 视频、Reels；API 文档明确图片/链接/纯文字忽略 flag；未将 Facebook Stories 列入支持清单 | Composer 预设；自有 API 接受 `accounts[].ai_generated`；自动向网络传递；reminder 不会自动带标签 | **不能**；没有公布所用 Meta endpoint、版本或调用顺序 |
| Metricool | **明确无其产品内 Facebook native AI flag** | 没有公布 Facebook 类型例外 | 官方建议媒体字样/贴图、caption 声明；不能当作原生 flag；未证实 Facebook AI 专用提醒 | 不适用/未披露 |
| Buffer | **Facebook 未列入 AI toggle 支持清单** | 没有 Facebook AI 类型清单 | 已列网络自动传递；reminder 模式不能代传；未证实 Facebook 手动补标或专用提醒 | 未披露 |
| Hootsuite | **未确认** | 未确认 | 找到的 AI disclosure 产品说明为 Instagram 审批检查；不能外推 Facebook API 标记 | 未披露 |
| Later | **未确认** | Facebook 发布帮助列普通帖与 Reels，但未说明 AI disclosure | 发布帮助称 Facebook posts 始终自动发布；这不能证明 AI 标签也自动提交 | 未披露 |
| Sprout Social | **未确认** | Facebook Compose 帮助没有 AI disclosure 类型说明 | 文中的 Labels/Campaigns 不能作为 Meta 原生 AI 声明证据 | 未披露 |
| SocialPilot | **未确认** | Facebook Platform Options 没有明确列 AI disclosure | AI Pilot 是生成/改写内容能力；没有找到 Facebook AI 专用提醒说明 | 未披露 |
| Facebook 原生 | **发布前开关、发布后补标均有官方证据** | 帮助列 posts、reels、stories；12 月公告覆盖逼真图片、视频、音频，适用到 Pages 内容 | 用户在 Facebook 原生发布界面设置；已发布内容可从推荐状态相关入口补标 | **不能**从 UI 推断内部请求序列 |
| Meta Business Suite | **未找到足够明确的自然帖 AI 开关文档** | 官方概述支持 posts/stories/reels，但不是 AI 专项说明 | 未确认创建时或发布后编辑时具体 AI 操作 | 未披露；不能用 Facebook app 或 Ads Manager 文档代替 |

## 1. Publer：自动声明有明确证据，Facebook 仅视频/Reels

### [P1] 官方帮助：How to label AI generated content in posts?

URL：https://publer.com/help/en/article/how-to-label-ai-generated-content-in-posts-1m0x39n/

页面标注更新：2026-11-19。实时正文读取成功。

短原文：

> “Facebook Pages (videos and Reels)”
>
> “You can only add this setting when posting automatically.”

可确认：

- 桌面及移动端 Composer 都有 `AI-generated content` 设置，用户可在保存草稿/排程前启用。
- Facebook Page 支持范围明确限定为视频和 Reels。
- 这是自动发布路径上的设置，不是只有提醒用户的功能。

不能确认：Meta 侧创建时设置还是后续更新；是否存在无标签的公开时间窗口；失败补偿及重试实现。帮助页未披露这些信息。

### [P2] 官方 API：Creating Posts → AI-Generated Content Label

URL：https://publer.com/docs/posting/create-posts

页面未显示明确更新日期；实时正文读取成功。

短原文：

> “Publer passes the flag to the network, which shows its own AI label on the published post.”
>
> “Other networks and post types ignore the flag and publish normally.”
>
> “This covers … Facebook photo, link and text posts.”
>
> “Posts published via reminder don't get the label.”

可确认：

- 向 **Publer 自己的 API** 提交 `accounts[].ai_generated: true`，其文档承诺向网络传递标记。
- Facebook Pages 对应类型是 `Videos and reels`。
- Facebook photo/link/text posts 明确忽略该参数；不能因为请求中可填布尔值，就认为对应 Facebook 帖子会有原生声明。
- reminder 发布不会自动带标签。
- `ai_generated` 放在 `networks.{provider}.details` 内无效；这也表明这是 Publer 自有请求模型，不能把它直接当成 Meta 的参数结构。

证据边界：

**“Publer 创建/排程 API 接受一个字段”只证明 Publer 的外部接口合同，不等于“Facebook 的创建 API 接受该字段”。** 页面描述异步 job，但没有披露 job 内对 Meta 的请求顺序。

### [P3] 官方产品公告：Mark Content as AI-Generated in Publer: Schedule and Disclose in One Step

URL：https://publer.com/blog/ai-generated-content-label/

发布日期：2026-11-23。实时正文读取成功。

短原文：

> “automatically send supported AI disclosure settings to social networks when your content is published”
>
> “Previously, adding an AI label manually after publishing could interrupt an otherwise automated workflow.”

可确认：

- Publer 宣传的是用户可预先配置、排程后不必额外手动补标签的体验。
- 官方确实提到过去手动在发布后加标签会打断工作流。

不能确认：

- 该“Previously”是跨平台产品文案，不是 Facebook 普通帖实施说明。
- “One Step”“before your post goes live”“when publishing”均不足以证明 Meta 请求只有一次或字段必定在 create 请求中发送。
- 技术能力范围以 [P1][P2] 的类型限制为准，不使用营销页的泛称覆盖限制。

## 2. Metricool：Facebook 没有 native AI flag，建议媒体/文案声明

### [M1] 官方帮助：How to label AI-generated content for EU AI Act compliance

URL：https://help.metricool.com/how-to-label-ai-generated-content-for-eu-ai-act-compliance-8a1j8

读取时标注：`Updated last week`，未换算为精确日期。实时正文读取成功。

短原文：

> “For networks without a native AI flag in Metricool (Facebook, LinkedIn, and X) … add a label directly to the media.”
>
> “A caption disclosure is the only option that covers text-only posts”

可确认：

- Metricool 明确把 Facebook 放入“在 Metricool 内没有 native AI flag”的网络。
- 图片/视频可通过编辑器的 Sticker/Draw 添加可见声明；纯文字可在 caption 写声明。
- 这些是用户内容的一部分，不是向 Facebook 设置原生 disclosure 标记。
- 其原生开关清单列 Instagram、TikTok、YouTube、Pinterest、Threads，并说明支持的网络会在发布时收到标签。

不能确认：

- 不能把“Metricool 内没有”上升为“Facebook 所有 API 都没有”；Publer 的视频/Reels支持及 [A2] 已说明必须区分内容类型。
- 没有证据表明 Metricool 会自动发布后调用 Facebook 编辑接口补标。
- 没有证据表明文案/贴图会被 Meta 自动当作用户原生 AI disclosure；本报告也不据此判断其合规效果。

### [M2] 官方帮助：How to manually publish via notification

URL：https://help.metricool.com/how-to-manually-publish-via-notification-5ds3m

读取时标注：`Updated 7 months ago`。实时正文读取成功。

短原文：

> “Tap ‘Publish’ to open the Instagram or TikTok app.”

文档只列 Instagram 和 TikTok 的通知发布流程。因此，虽然 [M1] 链接了本页，**不能据此断言 Metricool 为 Facebook AI 标签提供“仅提醒”路径**，更不能推断它要求先自动发到 Facebook 再手动编辑。

## 3. Buffer：其他网络有自动声明，Facebook 不在清单

### [B1] 官方帮助：Flagging posts as AI-generated in Buffer

URL：https://support.buffer.com/articles/flagging-posts-as-ai-generated-in-buffer-V7jAnzYJ5n

官方 Markdown：https://support.buffer.com/articles/flagging-posts-as-ai-generated-in-buffer-V7jAnzYJ5n.md

实时 HTML 请求返回 HTTP 429；官方 `.md` 版本成功读取。Markdown 未提供更新日期，旧 Help Scout URL 的搜索索引标注 2026-07-09，不作为当前正文的确定更新时间。

短原文：

> “Buffer passes that disclosure directly to the network at publish time”
>
> “The AI-Generated toggle isn't available on reminder posts.”

可确认：

- 当前支持清单列：Instagram posts/reels/carousels/stories；TikTok video；YouTube Shorts；X original tweets。
- **未列 Facebook。** 因而不能把 Buffer 的通用 AI toggle 宣传作为 Facebook 支持证据。
- 对支持的网络，Buffer 明确承诺向网络传递 disclosure；对 reminder posts，文档说明手机原生发布时 Buffer 无法代传。

不能确认：

- Facebook 普通帖自动声明或发布后自动补标。
- Facebook 专用提醒、提醒后手动编辑的具体路径。
- 其他网络的“at publish time”也不能独立证明内部调用次数和先后顺序。

文档质量提示：支持清单包含 Instagram，但下方部分步骤/Tip 仍只列 TikTok、YouTube Shorts、X，存在编辑未完全同步。此处只采用明确清单，且两处均没有 Facebook。

## 4. 其余四款：保留未知，不强行判定支持/不支持

### [H1] Hootsuite Facebook 发布帮助

URL：https://help.hootsuite.com/s/article/create-fb

标题：Create a Facebook post, story, or reel。

官方域名搜索索引可见：

> “Create and publish posts, stories, and reels to your Facebook Pages.”

实时抓取仅返回 `Loading / Sorry to interrupt / CSS Error`，未拿到可审阅全文。已对官方帮助/博客搜索 AI-generated、AI label、disclosure，但未找到明确的 Facebook AI 支持说明。**本项结论为未确认。**

### [H2] Hootsuite 对 AI disclosure 的相关产品说明仅能证明审批检查

URL：https://blog.hootsuite.com/ai-disclosure-policy-for-instagram

发布日期：2026-11-04。实时正文读取成功。

短原文：

> “With Perch, you can add disclosure checks to your approval workflow”

这份文档讨论 Instagram，描述审批检查并引导原生 Instagram 开关。不能把这种检查解释为 Facebook 原生 API 自动标签，也不能据此断言 Hootsuite 在 Facebook “只会提醒”或“需要发布后编辑”。其 11 月的 Meta 政策介绍还早于 12 月 2 日更新，不作为当前 Facebook 政策依据。

### [L1] Later Facebook 发布帮助

URL：https://help.later.com/hc/en-us/articles/360043245913-Schedule-Publish-Facebook-Posts

旧帮助 URL 实时返回新版 `Schedule & Publish Facebook Posts in Later Social` 正文，未见明确更新时间。

短原文：

> “Facebook posts are always auto published”

文档说明 Business Pages、图片/视频/文字及多图排程，并链接 Reels 帮助，但没有 AI disclosure 设置说明。自动发布内容不等于自动提交 AI 声明。**Facebook AI 支持、类型、手动补标及内部流程均未确认。**

### [S1] Sprout Social Facebook Compose 帮助

URL：https://support.sproutsocial.com/hc/en-us/articles/7759384524173-How-do-I-create-a-Facebook-post

实时正文读取成功，未见明确更新时间。

短原文：

> “Create your post with text, media, locations and audience targeting.”
>
> “Select any Labels or Campaigns that are relevant to your post.”

这些步骤没有说明 AI disclosure；Labels/Campaigns 的泛称不能作为 Facebook 原生 AI 标签证据。官网关于 AI disclaimers 的行业文章也不等于 Sprout 功能承诺。**Facebook AI 支持及内部流程未确认。**

### [SP1] SocialPilot Platform Options 帮助

URL：https://help.socialpilot.co/hc/en-us/articles/49894940446481-How-to-Use-Platform-Options-in-the-New-Create-Post-Experience

更新时间：2026-12-04 12:03。实时正文读取成功。

短原文：

> “A First Comment field is available directly inside Facebook Options with emojis, mentions, hashtags, and AI Pilot support.”

Facebook 部分列 Post/Story/Carousel、Story 顺序、首评、Content Category、Target Audience 等，没有明确列 AI disclosure。AI Pilot 辅助首评不是原生 AI 标签。**未确认自动声明、Facebook 专用提醒、原生手动补标或内部先发后编辑流程。**

以上“未找到”仅描述本次公开资料检索结果，不将文档缺项当成产品不存在该功能的证明。

## 5. Meta 原生：发布前有开关，发布后有补标；Business Suite 独立保留未知

### [F1] Facebook Help Center：Label AI content on Facebook

URL：https://www.facebook.com/help/7434563519957988/?helpref=uf_share

移动端版本：https://www.facebook.com/help/7434563519957988?cms_platform=iphone-app

访问状况：官方页面的搜索索引能读取步骤；本次对默认/移动端 URL 的实时正文抓取均为空，未登录，也未通过登录态验证实际 UI。

官方域名索引中的短原文：

> “Create a post on Facebook.”
>
> “From the post composer, click AI Label off.”
>
> “Turn on Add AI label.”

移动端 Reels 步骤：

> “Tap Next to go to the publishing screen.”
>
> “Tap Toggle next to Add AI label to label your reel.”

可确认到的文档表述：

- 普通 post 在 composer 有开关；Reel 在 publishing screen 有开关；Story 的说明也有 Add AI label。
- 用户可在分享内容前主动声明，并非只允许发布后编辑。

不能确认：

- 这是公开帮助的 UI 描述，不能据此推导第三方 Graph API 端点能力。
- 本页没有提供足够证据确认所有 Page/所有账户/所有原生客户端的当前灰度状态。
- 本次未取得所有内容类型的“发布后 Edit post → AI label”完整官方点击路径。发布后补标的存在性由 [F2] 确认，不补写未经来源支持的菜单步骤。

### [F2] Facebook for Creators：Evolving Our Approach to Labeling AI-Generated Content on Facebook

URL：https://creators.facebook.com/blog/evolving-our-approach-to-labeling-ai-generated-content

发布日期：2026-12-02。实时正文读取成功。

发布前短原文：

> “label their content proactively when they post realistic AI-generated content”

已发布内容补标短原文：

> “Add an AI label. If realistic content was made with AI, creators can add the label, and it will be eligible for recommendations again.”

可确认：

- 公告明确讨论 Facebook 的 organic content，包含 photorealistic images/videos、realistic-sounding audio，并明确涉及 profiles/Pages 的内容。
- 鼓励发布时先声明；对已被发现缺少声明的既有内容，可查看推荐状态并补标恢复资格。
- 因此原生端存在“前置设置”和“事后修正”两类用户路径。

边界：它没有公开原生后端的调用顺序，也没有证明第三方排程工具采用相同方式。公告说明从当天开始 rollout，不能视为对每个账户 UI 已全量开放的实测。

另需区分：同一公告中的 **AI-generated Page** 是经常展示 AI 生成“人物”的 Page 身份标签；不等于单篇内容的 AI disclosure，也不能作为 Postiz 每篇 AI 开关的替代字段。

### [F3] Meta Transparency Center：Transparency for AI-Generated Media

URL：https://transparency.meta.com/enforcement/taking-action/transparency-for-ai-generated-media

标注更新时间：2026-12-02。实时正文读取成功。

短原文：

> “We require disclosure for photorealistic images and videos and realistic-sounding audio”
>
> “When content already has a label we apply based on metadata, no user disclosure is needed.”

可确认：

- 当前政策同时覆盖逼真图片、视频、音频。
- Meta 根据 C2PA/IPTC 等技术信号自动加标，与用户主动 disclosure 是不同机制。
- “帖子最后出现 AI 标签”本身不能证明排程工具调用过声明参数，也可能是 Meta 根据媒体元数据自动识别。

文档冲突：本次 [F1] 搜索索引仍保留“Meta does not require you to label images”和旧 AI creator 文案；而实时读取的 [F2][F3] 明确在 2026-12-02 扩展至逼真图片。当前政策以有日期的新公告/Transparency Center 为依据；帮助索引只作为 UI 步骤证据，并保留版本滞后标记。

### [F4] Meta Business Suite

URL：https://www.facebook.com/business/help/205614130852988?id=916550222172854

标题：How Meta Business Suite works。官方域名搜索索引可读，实时正文抓取为空。

短原文：

> “Schedule, publish and manage posts, stories, reels and more.”

只能确认 Business Suite 管理这些内容类型。本次未找到足够明确的一手公开材料，逐项说明 Business Suite 的自然帖 AI 开关在创建/排程/发布后编辑时是否可用。**不能用 Facebook app 的步骤替代 Business Suite 证据，也不能用 Ads Manager 的广告 AI disclosure 文档替代自然内容证据。**

## 6. 用于解释“先发后改”的 Meta API 范围性旁证

本节只帮助界定产品调研结论；端点完整能力、Postiz 调用方式与可行性以同目录的 API/代码专项调查为准。

### [A1] Meta for Developers：Introducing Graph API v27.0 and Marketing API v27.0

URL：https://developers.facebook.com/blog/post/2026/11/04/introducing-graph-api-v27-and-marketing-api-v27

发布日期：2026-11-04。实时正文读取成功。

短原文：

> “developers can add or remove a post’s AI-generated self-disclosure while editing an existing Page post.”

公告明确：

- v27.0 的 `POST /{post-id}`、`POST /{page-post-id}` 接受可选 Boolean `is_ai_generated`。
- `true` 添加、`false` 清除、省略保持原值。
- 此能力从 v27.0 起生效，旧版本不变。

能确认的是 **编辑已存在 Page post 的程序化入口**。公告没有证明：

- 普通 feed/photo 创建请求同时支持该字段；
- existing post 必须已经公开；
- 先建 unpublished/scheduled 对象、再编辑、再公开这一组合一定可行；
- 任何特定排程工具实际上使用了此入口。

因此推荐用词是“已有 Page post 的编辑接口”，避免在证据不足时把它改写为“必须先公开发布”或“竞品都先发后改”。

### [A2] Meta Graph API v27：Page Video Reels

URL：https://developers.facebook.com/docs/graph-api/reference/v27.0/page/video_reels/

实时正文读取成功。

短原文：

> `is_ai_generated` — “A boolean flag for developers to self-claim whether the video was created with AI”

该参数位于 `POST /{page_id}/video_reels` 的 **Creating** 参数表中，与 `upload_phase`、`video_state` 等一起列出。它证明 Reels 发布接口有直接承载声明的公开参数，足以说明不能把普通帖编辑接口的局限泛化到所有 Facebook 内容。

边界：这不是 Publer 实际调用该端点的证明；本页参数表也不足以独立判断应在哪个上传阶段发送，不能据此编写未经进一步核实的请求序列。

## 7. 证据等级、访问问题与尚未证实项

### 本次读取状态

| 来源 | 结果 | 使用限制 |
| --- | --- | --- |
| Publer 帮助、API、公告 | 实时正文成功 | 产品与自有 API 合同，不暴露内部 Meta 请求 |
| Metricool AI、通知发布帮助 | 实时正文成功 | 产品能力，不等于 Meta API 的全局限制 |
| Buffer HTML | HTTP 429 | 改读官方 `.md` 成功，保留其正文内部编辑不同步的问题 |
| Hootsuite Facebook 帮助 | CSS Error/Loading | 只引用官方索引的有限文字；AI 支持保留未知 |
| Hootsuite Instagram 博客 | 实时正文成功 | 仅用于辨别审批检查，不外推 Facebook |
| Later、Sprout、SocialPilot 所列帮助 | 实时正文成功 | 未提 AI 不能证明产品不支持 |
| Facebook Help Center、Business Suite 概述 | 实时抓取为空；官方搜索索引可见 | UI 步骤标记为索引证据；不声称账户实测 |
| Facebook Creators 2026-12-02 公告、Meta Transparency Center | 实时正文成功 | 新政策优先于旧帮助索引；仍区分 rollout 与全量 |
| Meta v27 公告、Page Video Reels reference | 实时正文成功 | 可以说明公开端点，不证明竞品内部实现 |

### 仍不能公开确认

- 七款工具中，是否有产品为 Facebook 图片/链接/纯文字自动补上原生 AI disclosure，而尚未公开文档。
- 任一竞品是否在 Meta 内部采用 create → update、unpublished → update → publish，或创建/发布接口直接携带声明。
- 标记提交失败时，竞品是否把内容当作发布成功、自动重试或通知用户。
- Facebook 原生发布后编辑 AI 的所有内容类型、客户端及账户范围。
- Meta Business Suite 自然内容 AI 开关的完整支持矩阵。

本次没有找到足够一手证据将某家产品明确归类为“Facebook 普通帖必须先发，之后提醒用户手动加原生 AI 标签”。Publer 关于过去手动补标的跨平台宣传、Buffer 的通用 reminder 限制、Hootsuite 的 Instagram 审批检查，均不填补这一证据缺口。
