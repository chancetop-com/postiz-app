# Facebook Page 附加发布能力：官方证据

核实日期：2026-12-09。以下为文档调查结果，未执行真实发布。

用户确认：以官方文档存在对应接口参数作为支持依据，不要求先实测才能开放。

## 证据分级

- **P**：对应 endpoint 的官方参数参考页明确列出。
- **G**：官方教程明确给出 endpoint、字段及用途。
- **S**：目前仅取得 Meta 官方 SDK 对应方法的参数证据。
- **?**：证据不足，尚未确认；不等同于明确不支持。

最新澄清：Meta 官方 SDK 对应创建／更新方法的请求参数也是一手 API 支持证据；不能仅因网页参考页未列出而排除。需要核对具体 endpoint、请求阶段与 Graph 版本，不能把读取字段或泛用对象方法外推到不符业务范围的内容类型。下文早期的“S 仍待实测”描述保留为研究历史，不再表示必须实测才能纳入；请求实测与客户端展示仍应分别标记。

## 创建阶段矩阵

此表描述平台能力，尚未与 Postiz 当前发布分支逐项对应。

| 发布路径 | AI Disclosure | Collaborators | Location |
| --- | --- | --- | --- |
| Feed 文字／链接：`POST /{page-id}/feed` | ?；创建后编辑见下文 | ? | P：`place` |
| 单照片：`POST /{page-id}/photos` | ?；关联 PagePost 后续编辑需另行判定 | ? | P：`place` |
| 多照片：先上传，再 `/feed` + `attached_media` | ?；创建后编辑见下文 | ? | P：最终 `/feed` 的 `place` |
| 普通视频：`POST /{page-id}/videos` | S：`is_ai_generated` | ? | ? |
| Reels：`POST /{page-id}/video_reels`，finish 阶段 | P + G：`is_ai_generated` | G + S：独立邀请流程 | P + G：`place` |
| 视频 Stories：`POST /{page-id}/video_stories`，finish 阶段 | G + S：`is_ai_generated` | ? | S：`place` |
| 照片 Stories：`POST /{page-id}/photo_stories` | ? | ? | ? |

不能推断照片 Stories 会继承底层照片的地点标记；不能以 Video 对象的地点读取字段证明普通视频创建接口支持写入地点。

## 创建后操作

### PagePost AI 披露

- Graph API **v27.0+** 明确支持通过 `POST /{post-id}` 或 `POST /{page-post-id}` 编辑 `is_ai_generated`。
- `true` 添加披露，`false` 清除，省略则保留。
- 公告面向支持内容编辑的现有 PagePost，没有给出纯文字、单图、多图的完整白名单。不允许编辑的内容仍可能返回 `content-editing-not-supported`。
- Pages Posts 教程限定应用只能更新由该应用创建的 Page 帖子。
- 因此，“先发布、后添加 AI 披露”是可能的接入路径，但不能承诺所有 PagePost 子类型都可编辑；也需明确第二步失败时的产品处理。
- 这里的编辑对象只要求“已有 Page post”；文档并未证明必须先公开。创建未公开对象 → 编辑披露 → 公开的组合尚在核实，不能把当前 Postiz 的公开后编辑实现当成唯一官方路径。
- PagePost 更新参数亦有 `place`，不等于所有视频发布接口都有地点创建参数。
- 不能直接把通用 PagePost 编辑能力套用到 Reels 或 Stories。

### Reels 共同作者邀请

```text
POST /{video-id}/collaborators
target_id = 对方 Facebook Page ID
```

- `collaborators` 是 edge 名称，不是 Instagram 式创建参数数组。
- `collaborator_id` 出现在邀请响应中，不是本教程规定的请求参数。
- 可在获得 `video_id` 后、Reel 发布前或发布后发送邀请。
- 对方接受后，已发布 Reel 出现在对方 Page；未发布 Reel 随原作者发布而出现。
- 面向其他 Facebook Pages；New Pages Experience 要求对方的 delegate Page ID。
- 每个 Page 每 24 小时最多发送 **10 次邀请**，不是“每条 Reel 最多 10 人”。
- `GET /{video-id}/collaborators` 可查询 `Accepted`、`Declined`、`Pending`。
- 邀请成功不等于对方接受；撤销、移除、代接受能力尚未核实。

### 内容地点与搜索

- 已确认 Facebook 内容地点写入字段为 **`place`**，值为地点对应的 Facebook Page ID。
- Reels 要求所选 Page 具有有效 `location`。
- `location` 是地点实体的地址信息，不能与这里的发布字段混用；没有取得这些发布路径使用 `location_id` 的证据。
- `targeting.geo_locations`、`feed_targeting.geo_locations`、`location_source_id` 不可代替本需求的内容地点。
- 官方地点发现路径：

```text
GET /pages/search?q=...&fields=id,name,location,link
```

- 旧 `/search?type=place` 已弃用。
- Page 搜索有独立的 token／feature 要求，不能假定发布授权自然包含搜索能力。

## 版本证据

- PagePost AI 编辑明确仅适用于 **v27.0+**。
- 当前 v21.0、v24.0、v27.0 Reels 参数参考页均列出 `is_ai_generated` 和 `place`；这不证明字段最初出现于 v21.0。
- Feed／照片 `place` 和 Reels 邀请亦有早期官方 SDK 证据；协作者能力见 2023-08-01 官方 Reels 发布公告。
- 普通视频／视频 Stories AI 在 SDK 26.0.4、27.0.1 中有参数，未取得明确的最低服务端版本声明。
- 视频 Stories `place` 在 SDK 21.0.5、24.0.1、26.0.4、27.0.1 中有参数；不能单凭 SDK 推定展示语义或最低服务端版本。

## 一手来源

1. [Page Feed：Publishing `place`](https://developers.facebook.com/docs/graph-api/reference/page/feed/)
2. [Page Photos：`place` 及多照片发布](https://developers.facebook.com/docs/graph-api/reference/page/photos/)
3. [Page Video Reels：`is_ai_generated`、`place`](https://developers.facebook.com/docs/graph-api/reference/page/video_reels/)
4. [Reels 教程：发布、共同作者、地点](https://developers.facebook.com/documentation/video-api/guides/reels-publishing/)
5. [Page Videos 参数参考](https://developers.facebook.com/docs/graph-api/reference/page/videos/)
6. [Facebook Stories 教程](https://developers.facebook.com/documentation/video-api/page-stories-api/)
7. [Graph API v27.0 Changelog：Pages API AI 披露编辑](https://developers.facebook.com/documentation/development/graph-api/changelog/version27.0/)
8. [PagePost v27.0：Updating 参数](https://developers.facebook.com/docs/graph-api/reference/v27.0/page-post/)
9. [Meta 官方 SDK page.py（固定提交）](https://github.com/meta/facebook-python-business-sdk/blob/1145e73272236f03f495099ee2cb1bdcc08a4828/facebook_business/adobjects/page.py#L5106-L5348)
10. [Meta 官方 SDK advideo.py：共同作者方法](https://github.com/meta/facebook-python-business-sdk/blob/1145e73272236f03f495099ee2cb1bdcc08a4828/facebook_business/adobjects/advideo.py#L617-L665)
11. [Pages Posts 教程：Update a Post](https://developers.facebook.com/documentation/pages-api/posts/)
12. [Page 搜索与旧 Places Search 弃用](https://developers.facebook.com/documentation/pages-api/search-pages/)
13. [v21.0 Reels 参考](https://developers.facebook.com/docs/graph-api/reference/v21.0/page/video_reels/)；[v24.0 Reels 参考](https://developers.facebook.com/docs/graph-api/reference/v24.0/page/video_reels/)
14. [2023-08-01 官方公告：Reels collaborators](https://developers.facebook.com/blog/post/2023/08/01/launching-second-release-of-facebook-reels-api/)

## 核验局限

- 视频／照片 Stories、Video collaborators 的 Reference 本次返回 404；相应结论使用教程或 SDK，未将 404 解释为不支持。
- Reels 教程查询协作者状态的正文写 GET，curl 示例误写 POST；官方 SDK 与正文一致，使用 GET。
- 通用 Post Reference 的 Updating 与 v27 公告不一致；PagePost Reference 与公告及 SDK 一致，优先作为直接证据。
- 官方 SDK 固定版本为 27.0.1，提交 `1145e73272236f03f495099ee2cb1bdcc08a4828`。
- 未实测，未读取凭据，未发送真实发布请求。

## 第二轮核验：SDK-only 与公开前 AI 披露路径

### SDK 交叉核验结果

| 参数 | 补充证据 | 仍未确认 |
| --- | --- | --- |
| `/videos.is_ai_generated` | Python 26.0.0／27.0.1、PHP 27.0.0、Java v27.0.0 均存在；检查的 Python/PHP 25.0.3 与 Java v25.0.4 没有该字段；v25/v27 Page Videos 参考页均未列出 | 特定服务端版本是否接受、是否保存或显示声明；尤其不能推定当前 Postiz `/v25/videos` 支持 |
| `/video_stories.place` | Python/PHP 25.0.3、27.x 及 Java v25.0.4、v27.0.0 均存在；教程仍未说明地点，Reference 仍返回 404 | finish 是否接受及 Story 是否展示地点 |

多语言 SDK 可能来自同一生成源，不是多次独立服务端验证。真正验证须区分请求接受、字段保存和客户端展示；HTTP 200 本身不足以证明字段生效。

固定版本源码：

- [PHP 27.0.0：createVideo 的 AI 参数](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/Page.php#L3746-L3867)
- [Java v27.0.0：createVideo 的 AI setter](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/Page.java#L36115-L36121)
- [Python 25.0.3：createVideo 参数](https://github.com/facebook/facebook-python-business-sdk/blob/25.0.3/facebook_business/adobjects/page.py#L5219-L5347)
- [Python 26.0.0：AI 参数](https://github.com/facebook/facebook-python-business-sdk/blob/26.0.0/facebook_business/adobjects/page.py#L5275-L5285)
- [PHP 25.0.3：video_stories place](https://github.com/facebook/facebook-php-business-sdk/blob/25.0.3/src/FacebookAds/Object/Page.php#L3647-L3687)
- [Java v25.0.4：video_stories place](https://github.com/facebook/facebook-java-business-sdk/blob/v25.0.4/src/main/java/com/facebook/ads/sdk/Page.java#L34900-L35074)

### 官方构件支持“未公开对象先补 AI”，但组合尚未实测

1. [v27 Page Feed](https://developers.facebook.com/docs/graph-api/reference/v27.0/page/feed/) 明确支持 Link、Photo、Post、Video 等 Unpublished Page Posts。
2. [Pages Posts 教程](https://developers.facebook.com/documentation/pages-api/posts/) 明确创建时 `published:false` 可留待之后发布。
3. [v27 Changelog](https://developers.facebook.com/documentation/development/graph-api/changelog/version27.0/) 的 AI 编辑对象是 **existing post**，没有明确排除未发布对象，但仍受内容可编辑限制。
4. [v27 PagePost Updating](https://developers.facebook.com/docs/graph-api/reference/v27.0/page-post/) 同一参数表列出 `is_ai_generated`、`is_published`、`scheduled_publish_time`。

因此优先验证的候选是：

```text
POST /{page-id}/feed，published=false
→ POST /v27.0/{page-post-id}，is_ai_generated=true
→ POST /v27.0/{page-post-id}，is_published=true
```

- 创建使用 `published`，更新使用 `is_published`，不可混用。
- 三个构件分别有官方依据，但没有找到完整 AI 流程的官方示例，也没有所有未发布帖子子类型可编辑 AI 的保证。
- 同一次更新同时提交 `is_ai_generated:true,is_published:true` 是参数表允许提出的候选组合；没有证据保证原子性、可见性先后顺序或失败回滚。
- 不能据此宣布现有“先公开后编辑”是唯一方式。
- 直接给 `/feed` 或 `/photos` 创建请求增加 AI 参数，仍没有官方参数证据，不能声称服务器一定支持或拒绝。
- 定时对象先补 AI 也是组合推论，但到时会自动公开，不适合作为严格非公开验证的首选。

### 照片对象与帖子对象必须区分

[Page Photos](https://developers.facebook.com/docs/graph-api/reference/v27.0/page/photos/) 支持 `published:false` 上传照片，再通过 `/feed attached_media` 组帖；未发布照片的临时上传状态约保留 24 小时。

- Photo ID 不是 PagePost ID。[Photo Reference](https://developers.facebook.com/docs/graph-api/reference/photo/) 的 Updating 明确不支持该操作，没有取得直接编辑 Photo AI 的依据。
- 有依据的候选路径是：未发布 Photo 上传 → 创建含照片的未发布 PagePost → 对 PagePost 设置 AI → 发布。
- 未发布文字与照片 PagePost 应分别验证，不能以其中一种成功推断另一种。

### 实测边界

- 可先创建未发布文字／照片 PagePost，尝试 AI 编辑而不公开，从而检验“是否必须先公开”。
- 普通视频可比较相同 `published:false` 请求在 v25/v27 下带或不带 AI 字段的行为；未发布广告视频路径可能需要不同权限，授权错误不能当作 AI 不支持。
- Stories start／上传成功不证明 finish 接受地点。官方教程的 `upload_phase=finish` 即发布 Story；SDK 中的 `video_state=DRAFT` 没有足够文档保证其非公开行为，不能拿它作可靠保护。
- 最终公开效果需实际发布验证。当前未进行任何授权 Meta API 请求，未取得服务端实测结论。

## 视频扩展的兼容边界

核验依据：

- [Reels Publishing API](https://developers.facebook.com/documentation/video-api/guides/reels-publishing)
- [Video Publishing guide](https://developers.facebook.com/documentation/video-api/guides/publishing)
- [Video API reference](https://developers.facebook.com/documentation/video-api/reference)
- [Video API error codes](https://developers.facebook.com/documentation/video-api/reference/error-codes)
- [2025-06-17 Meta 产品公告](https://about.fb.com/news/2025/06/making-it-easier-create-videos-facebook/)
- [Crosspost a Video](https://developers.facebook.com/documentation/video-api/guides/crossposting)

事实：

- 当前官方教程仍分别提供 `/videos` 和 `/video_reels`；普通视频教程的 v27 示例仍使用 `/videos`。没有找到足以支持全量替换端点的官方迁移指南。
- “所有 Facebook 视频都以 Reels 分享”的产品公告不等同于两个 API 的参数、媒体约束和协作者支持均已统一。
- Reels 教程写明时长 3–90 秒、最低 540×960、推荐 1080×1920、24–60 fps；MP4 为推荐格式，不是明确唯一格式。
- 同页规格表写 9:16，错误说明却接受 16:9–9:16，存在文档冲突。不能宣布所有横屏必然被拒绝；若产品只接受 9:16，应说明这是选择的支持子集。
- Reels 大小上限未取得明确依据。官方 sample 的 `n/a` 不能解读为无限制，旧 sample 的 4–60 秒也不能覆盖当前教程。
- 普通 Video API 通用错误表写 1 秒–40 分钟、1KB–2GB；这不是对当前 v25 `file_url` 上传已验证的实际硬限制。
- Reels 教程写明每 Page 滚动 24 小时最多 30 次 API 发布，不能忽略全量切换可能引入的限额影响。
- 协作者业务文档明确限定 Reel。`/{video-id}/collaborators` 的通用 ID 名称、SDK edge 或 `/reel/` 展示链接不能证明任意 `/videos` 对象均可邀请。
- 普通视频的 crossposting 流程不能替代本需求的共同作者邀请。
- 视频 Story AI 的官方示例使用 v27，但未注明最低版本；不能推断最低就是 v27，也不能直接断言当前 v25 支持。

待用户决定的建议：保留现有视频路径，新增明确可选的 Reels 发布路径，在文档支持的范围提供 AI／共同作者／地点；视频 Story 扩展 AI。不能未经确认就全量切换现有视频。

## 第三方公共 Page 搜索权限

用户明确目标是其他人管理、未向当前应用授权的公共 Facebook Pages，而非自身已授权的 Page。

- **Page Public Metadata Access（PPMA）** 用于 Pages Search 与第三方 Page 的公开元数据。
- 已获批 **Page Public Content Access（PPCA）** 则覆盖 PPMA，不必重复申请；PPCA 还涉及公开帖子、评论等内容。
- 这是 App 级 feature，要求 **App Review + Business Verification**。不是用户登录时勾选的普通 scope，重新登录不能补足 App 审核资格。
- 不能仅因代码请求了 `pages_read_engagement` 就保证可搜索未授权的第三方 Pages。
- 当前 Meta App 是否获批尚未核实；仓库代码不能证明该后台状态。
- 官方允许用途没有明确单列“选择 Reels 共同作者”，不能预先保证以该用途提交一定通过审核。

[PPMA 官方文档](https://developers.facebook.com/documentation/development/features-reference/page-public-metadata-access)：

> access to the Pages Search API … for Pages for which you lack the pages_read_engagement permission and the pages_read_user_content permission.

[Search 指南](https://developers.facebook.com/documentation/pages-api/search-pages) 列出的身份条件：

- App 用户已登录 Facebook：User access token + app secret。
- 未登录、搜索公共 Page 信息：App access token + PPMA。
- 未登录、竞争分析：App access token + PPCA。

该指南没有为 User-token 分支列出完整 scopes／feature 条件，不能推导持有 User token 就免 PPMA／PPCA。第三方公共搜索方案应以前述公开数据 feature 获批为前提。凭据必须留在后端，文档中的身份条件不等于可向前端暴露 app secret 或 App token。

搜索返回 ID 与 New Pages Experience delegate Page ID 的转换关系，以及任意主页 URL 的解析能力，尚未取得足够依据，仍保留未知。

## 新增能力与现有授权的差异

已对照官方 [Reels](https://developers.facebook.com/documentation/video-api/guides/reels-publishing)、[Stories](https://developers.facebook.com/documentation/video-api/page-stories-api)、[Feed](https://developers.facebook.com/docs/graph-api/reference/page/feed/)、[Pages 概述](https://developers.facebook.com/documentation/pages-api/overview) 和 [Access Levels](https://developers.facebook.com/docs/graph-api/overview/access-levels/) 复核。

基础发布前提：发布者 Page access token，授权用户具有 `CREATE_CONTENT` task，以及 `pages_manage_posts`、`pages_read_engagement`、`pages_show_list`。这些 scopes 已在当前 Facebook provider 的请求列表中，但实际 App 审批、用户授权与 Page task 尚未核实。

| 新功能 | 官方文档列出的额外要求 |
| --- | --- |
| Reels AI | 支持发布参数 `is_ai_generated`，没有单列 AI permission／feature |
| 视频 Story AI | 支持 finish 的 `is_ai_generated`，没有单列 AI permission／feature；business system user 还需 `business_management`，现有代码也已请求 |
| Reels 共同作者邀请 | 使用发布者 Page token、视频 ID 和目标 `target_id`；没有单列 collaborator permission／feature；对方接受邀请后共同发布 |
| Feed／Reels 手填地点 | 文档没有把提交已知 `place` ID 的前提列为 PPMA／PPCA |
| 搜索第三方公共 Page 或读取其名称／地点资料 | App 级 PPMA 或覆盖它的 PPCA，需要 App Review 与 Business Verification |

这里“没有单列”不等于官方承诺任何场景均无需其他资格。

重要边界：

- 手填后若自动回显名称、验证对方 Page 的 location，即增加第三方公共数据读取，仍需相应访问资格。仅手填 ID 与自己输入显示名称，不应暗中产生这类读取。
- 官方共同作者流程没有列出“接受方必须先授权本 App 或提供其 token”的要求，但也没有明示一切情况下免 OAuth；只按已明确的邀请接受流程描述。
- 面向无 App 角色的第三方客户，基础发布权限的 Advanced Access／App Review 属于既有接入前提，不是 AI 或共同作者字段新增的独立申请。
- PPMA／PPCA 的 Allowed Usage 没有明确单列共同作者选择，不能承诺申请用途必然获批。
- 视频 Story Location 已被用户排除，不再作为本次权限申请或实测对象。

## Q8：自动判断 Video／Reel 的版本与接口证据

- 补查 Graph v23–v27 changelog，以及 2025 非版本变更，没有找到“升级后 `/videos` 自动获得 `/video_reels` 全部能力”的官方保证。
- 当前 v27 发布示例仍分别使用 `/videos` 与 `/video_reels`。
- Meta 产品公告举例：30 秒竖屏与 20 多分钟横屏都可以是 Reel。尺寸／时长不是 Facebook 产品类型的可靠二分规则。
- 没有找到上传前自动选择 Video／Reel 的官方分类器或请求参数；`content_category` 是主题分类，`published` 是发布状态，不能代替。
- `GET /{page-id}/video_reels` 是发布后列表查询，不是上传前分类接口。
- 因此，可以由 Postiz 依据媒体约束和用户选择的能力自动选择发布接口，但这应称为“接口路由”，而非宣称视频文件天生属于 Reel 或普通 Video。
- 显示为 Reel 不足以证明 `/videos` 生成的对象支持 Reels 文档中的全部 AI／协作者／地点操作；同样，没有证据可断言它们一律不支持。

来源：

- [Graph Changelog](https://developers.facebook.com/documentation/development/graph-api/changelog)
- [Video Publishing](https://developers.facebook.com/documentation/video-api/guides/publishing)
- [Reels Publishing](https://developers.facebook.com/documentation/video-api/guides/reels-publishing)
- [Page Videos](https://developers.facebook.com/docs/graph-api/reference/page/videos/)
- [Meta Creators 产品公告](https://creators.facebook.com/blog/making-it-easier-to-create-videos-on-facebook)

## 官方 SDK 证据标准的修正

用户提出：`理论上sdk支持api就支持吧？包括之前你问我的东西？sdk内部也是掉用的api吧`。

- 官方 SDK 是同一 Graph API 的客户端，不是独立发布通道。对应写入方法中列明并透传的参数可作为官方 API 参数合同的证据。
- 之前把“官方网页未列、仅 SDK 有”当作必须先实测才能开放的门槛过于保守；应区分“官方请求级支持”与“已真实发布验证”。
- 版本仍须对应：在新版 SDK 里发现 `/videos.is_ai_generated`，不能直接将该字段塞入当前 v25 请求并声称已对齐。
- 多语言 SDK 共享生成来源不是反对其作为官方证据的理由；只是不应把它们描述为多次独立服务端测试。
- 仅模型读取字段不证明写入能力；通用 Video 对象存在 collaborators 方法也不能推翻业务文档明确的 Reel 场景限制。

按修正标准的范围影响：

| 能力 | 支持判定 |
| --- | --- |
| 普通 Video AI | 官方新版 `/videos` SDK 创建方法含 `is_ai_generated`，可纳入，需使用对应 Graph 版本 |
| 视频 Story Location | 官方 `/video_stories` SDK 写入方法含 `place`，有参数级支持依据；用户已回复“按建议”，重新纳入 |
| 普通 Video 共同作者 | 平台证据仍未明确普通路径；用户在了解该边界后明确“先当作支持”，因此作为接入假设纳入，不改写为已验证事实 |
| 普通 Video Location | 尚未取得对应路径的充分写入依据，不能套用其他对象／接口的 `place` |

以上不表示已经验证真实邀请资格、NPE ID 对应关系或 Facebook 客户端的最终展示。
