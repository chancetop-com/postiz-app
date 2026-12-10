# 对汇总表中“未确认”能力的补查

日期：2026-12-09。采用用户确认的证据标准：官方文档、教程或官方 SDK **对应写入方法的参数**均可作为支持依据，不要求先做真实发布。但对象类型、业务范围和 ID 关系必须匹配，不能只因某个字段或通用方法存在就推断所有组合可用。

本次仅读取公开资料／SDK，没有真实发布或邀请。

## 本轮结果

| 能力 | 结论 |
| --- | --- |
| 文字 Feed 共同作者 | 未确认；已检查的写入口没有共同作者参数，也未取得明确禁止该场景的条款 |
| 链接 Feed 共同作者 | 未确认；同上 |
| 单图 Feed 共同作者 | 未确认；Photo 创建／PagePost 更新没有对应入口，tags／sponsor 不算共同作者 |
| 多图 Feed 共同作者 | 未确认；attached_media 不等于共同作者，未找到适用 edge |
| 视频 Story 共同作者 | 未确认；通用 Video collaborators 写接口存在，但对 Story 产生的 video ID 的适用性及共同发布结果未明确 |
| 图片 Story AI | 未确认；存在使用返回的 story post_id 调用 PagePost AI 编辑的组合线索，Story 编辑适用性未明确 |
| 图片 Story 共同作者 | 未确认；未找到 Photo／PagePost／photo_stories 的适用写入口，也未取得全局禁用条款 |
| 图片 Story 地点 | 未确认；存在源 Photo 上传 place、或 Story post_id 编辑 place 的组合线索，但继承和编辑适用性均未明确 |
| 普通 Video 地点 | 有官方写参数与组合链：`/videos.location_source_id`，或 `Video.post_id → PagePost.place`；前者的地点标签语义、后者对该视频帖的具体适用性尚未验证 |

**没有把以上任何整格确认成“Facebook API 明确不支持”。** 下文的明确限制只针对具体路径。

## 1. Feed 共同作者：已核查实际写方法

固定核对 Python/PHP `27.0.0`、Java `v27.0.0`：

- [Python Page.create_feed，2173–2336](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/page.py#L2173-L2336)：实际 `POST /feed`；有 attached_media、link、message、tags、sponsor_id，没有共同作者参数。
- [Python PagePost.api_update，172–224](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/pagepost.py#L172-L224)：实际更新根节点；有 mentionee、tags、sponsor，没有共同作者参数。
- [Python Page.create_photo，3906–3982](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/page.py#L3906-L3982)：实际 `POST /photos`；有 tags、sponsor_id、place，没有共同作者参数。
- [PHP Page.createFeed](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/Page.php#L1308-L1469)、[Java CreateFeed](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/Page.java#L11561-L11718) 的参数检查一致。

这是“未发现对应写入口”，不是平台全局不存在能力的排他证明。

## 2. 视频 Story 共同作者：通用接口存在，具体用途未明确

三个 SDK 都有真正的写请求：

```text
POST /{video-id}/collaborators
target_id: string
```

- [Python AdVideo.create_collaborator，647–676](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/advideo.py#L647-L676)
- [PHP AdVideo.createCollaborator，174–196](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/AdVideo.php#L174-L196)
- [Java CreateCollaborator，1098–1169](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/AdVideo.java#L1098-L1169)

[官方 Reels 教程](https://developers.facebook.com/documentation/video-api/guides/reels-publishing) 描述邀请别人共同发布 “your reel”，并写：

> You can only publish Reels to other Facebook Pages

同页又提及：

> A reel published as a story on a Facebook Page can not exceed 60 seconds.

因此不能将其简化为“官方明确禁止任何 Facebook Story 共同作者”。目前缺的是 `/video_stories` 创建的 video ID 适用该 edge、以及协作结果仍符合 Story 场景的证明。不可用 Instagram 的 Story 限制代替 Facebook 证据。

## 3. 图片 Story：创建、源 Photo 和发布后编辑分开判断

### 直接发布方法

官方 `create_photo_story` 的写参数仅有 `photo_id`：

- [Python，3840–3858](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/page.py#L3840-L3858)
- [PHP，2655–2677](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/Page.php#L2655-L2677)
- [Java，23869–23940](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/Page.java#L23869-L23940)

没有直接参数，不自动排除其他官方流程。

### 明确限制：不能直接更新 Photo 节点

[Photo Reference 的 Updating](https://developers.facebook.com/docs/graph-api/reference/photo/)：

> You can't perform this operation on this endpoint.

三个对应 SDK 的 Photo 对象也没有生成专用更新方法。基类通用 POST fallback 不提供 Photo AI／place 的参数合同，不能作为支持依据。

这只排除“直接 `POST /{photo_id}` 更新”的官方路径，不等于排除整个图片 Story 能力。

### PagePost AI／place 编辑：写参数存在，Story 对象适用性缺失

官方 PagePost 更新明确包含 `is_ai_generated` 与 `place`：

- [Python PagePost.api_update](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/pagepost.py#L172-L224)
- [PHP updateSelf](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/PagePost.php#L416-L467)
- [Java APIRequestUpdate](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/PagePost.java#L5192-L5276)

[Stories 教程](https://developers.facebook.com/documentation/video-api/page-stories-api) 说明返回 `post_id` 是 story post 的 ID，但 [Graph 节点目录](https://developers.facebook.com/docs/graph-api/reference/) 对 Post／PagePost 的描述是 “A Facebook Feed story”。[v27 Changelog](https://developers.facebook.com/documentation/development/graph-api/changelog/version27.0) 仍保留 `content-editing-not-supported` 的内容编辑限制。

所以“Story post_id → PagePost 编辑 AI／place”是组合线索，不能当作已经明确支持的 Story 编辑流程，也不能将 Photo ID 与 post ID 混用。

Stories 教程还明确：上传给 Story 的照片／视频不能已经用于此前发布的帖子。因此，“先发 Feed 补 AI，再复用照片发 Story”也不是已支持的规避路径。

### Photo 上传地点：上传写入支持，Story 继承未确认

Photo 创建支持 `place`，定义为 “Page ID of a place associated with the photo”；SDK 同时提供 `published`。

```text
POST /photos，place=<id>，published=false
→ POST /photo_stories，photo_id=<photo-id>
```

第一步有明确支持；没有找到第二步会继承并展示源 Photo 地点的官方规则。因此整体仍标为未确认的继承路径。

## 4. 普通 Video 地点：找到了此前遗漏的写参数与组合链

### `/videos.location_source_id` 确实是官方写参数

Python/PHP `27.0.0`、Java `v27.0.0` 的 Page 创建视频方法都在实际 `POST /{page-id}/videos` 请求参数中列出 `location_source_id`，不是只读模型字段：

- [Python Page.create_video，5231–5347](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/page.py#L5231-L5347)
- [PHP Page.createVideo，3746–3861](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/Page.php#L3746-L3861)
- [Java 参数表](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/Page.java#L35656-L35799)／[setter](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/Page.java#L36169-L36172)

因此“普通视频没有任何地点相关写参数”不成立。

但该方法没有列 `place`／`location_id`。[Photos 同名参数的描述](https://developers.facebook.com/docs/graph-api/reference/v27.0/page/photos/)是：

> ID of a page or a page set that provides location informationto enable Local Extensions

这是 Photos 上下文，不能当成普通视频“可见地点标记”的完整语义证明，也不能反向认定它一定只限广告。

### Video 的 place／post_id 是读字段，不是同节点更新参数

- [Python AdVideo.api_update](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/advideo.py#L464-L510)、[PHP updateSelf](https://github.com/facebook/facebook-php-business-sdk/blob/27.0.0/src/FacebookAds/Object/AdVideo.php#L583-L629)、[Java Update](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/AdVideo.java#L6378-L6457) 均未列 place／location_id／location_source_id 的写参数。
- 但 [Python fields](https://github.com/facebook/facebook-python-business-sdk/blob/27.0.0/facebook_business/adobjects/advideo.py#L61-L64) 和 [Java GET fields](https://github.com/facebook/facebook-java-business-sdk/blob/v27.0.0/src/main/java/com/facebook/ads/sdk/AdVideo.java#L6264-L6276) 明确支持读取 `place`、`post_id`。
- [Page Videos](https://developers.facebook.com/docs/graph-api/reference/v27.0/page/videos/) 说更新要使用 Video endpoint，限制的是集合 edge 的 Updating，不能解读成所有 Video 地点写入均被禁止。

### 经真实帖子 ID 更新 PagePost.place

以下构件均有官方依据：

1. `/videos` 的 `published` 定义为 “Whether a post about this video is published”，官方 Feed 文档也讨论 Video Posts。
2. SDK 支持 `GET /{video-id}?fields=post_id`。
3. SDK／PagePost 参考明确支持 `POST /{page-post-id}` 的 `place` 写入。
4. 同一应用创建的 Page post 符合 [Posts 指南](https://developers.facebook.com/documentation/pages-api/posts#update-a-post) 的应用归属编辑要求。

最短候选链：

```text
创建并发布普通 Video，取得 video_id
→ GET /{video_id}?fields=post_id
→ 使用返回并核对的帖子 ID 调用 PagePost 更新 place
→ 读取帖子 place／attachments 核对关联
```

这条路线比凭字段名猜测更有依据，但本次没有取得专门针对原始 `/videos` 视频帖补地点的示例或效果验证。需要区分“PagePost.place 的写入合同已明确”与“所有普通视频子类型及最终显示均已验证”。不能仅因缺少专用示例而把组合判定为不支持。

ID 获取注意：

- 不能盲拼 `PAGE_ID + "_" + VIDEO_ID`，没有取得这种通用转换保证。
- `post_id` 不保证对所有状态的视频立即返回；应核对返回对象。
- 可用 [Page Feed](https://developers.facebook.com/docs/graph-api/reference/v27.0/page/feed/) 的真实帖子 ID 及 [附件 target](https://developers.facebook.com/docs/graph-api/reference/story-attachment-target/) 辅助匹配，但要处理分页和同视频多次分享。
- Photo 的 `page_story_id` 不是 Video 已确认字段，不能直接搬用。

### 未公开视频再通过 Feed 发布

`/videos published=false` 和 `/feed place/attached_media` 都有独立写参数，但 SDK 的 `list<Object>` 不证明 `attached_media.media_fbid` 支持把该 Video ID 当照片附件使用。

`object_attachment` 官方说明用于已有 picture 的缩略图，不能当成通用视频附件参数。这条组合仍未确认。

### 版本与结论

v25 SDK 已有 location_source_id、Video.post_id 和 PagePost.place；问题不是简单升级即可解决，而是确认所选路线的对象和语义。

**普通 Video Location 应标为“有官方组合路径，具体适用性／展示待核验”，不能标明确不支持，也不应继续写“没有任何对应写参数”。**
