# 当前实现事实

核实日期：2026-12-09；只读调查结果。路径均相对 Postiz 仓库根目录。

## Facebook 发布分支

- 前端和 DTO 只有 `post`、`story` 类型，没有单独的 Reels 选项。
  - `apps/frontend/src/components/new-launch/providers/facebook/facebook.provider.tsx:21–30`
- 非 Story 视频统一使用 `POST /{pageId}/videos`，请求包含 `file_url`、`description`、可选 `title`、`published:true`；响应后拼接 `/reel/{videoId}` 链接。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:917–944`
- 当前不存在 `/video_reels` start/upload/finish 发布流程。不能把返回 Reel 链接当成使用 Reels 发布 API 的证据。
- 视频 Story 走 `/video_stories` start → 上传 → finish；图片 Story 走 `/photos` → `/photo_stories`。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:625–674,771–785`
- 当前没有共同作者邀请调用或邀请额度处理。

## AI 披露已有部分实现

- 共享 `META_GRAPH_API_VERSION` 为 `v25.0`。
- Facebook Feed 发布后的 AI 补标单独调用 `v27.0/{postId}`，提交 `{is_ai_generated:true}`。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:37–59,883–898,1054–1061`
- 因此，“先发布，再设置 AI 披露”不是全新设计；当前正澄清是否沿用及如何完善。
- 旧注释中对视频／Story AI 支持的否定不能替代最新官方文档。
- 当前 UI 提供 `Made with AI (only for text and photo posts)`，非 Story 显示；默认关闭，DTO 为可选布尔 `made_with_ai`。
- 补标超时为 30 秒；失败仅 `console.warn`，不会向工作流抛错、记录独立失败状态或向用户显示警告，发布仍返回 `status:'success'`。没有读回标签确认。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:879–905,1054–1069`
  - `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts:517–537`
- 当前视频 Post 仍能看到 AI 开关，但视频发布分支不使用该值；视频和 Story 都不调用上述补标逻辑。这是代码事实，不是已获用户认可的行为。
- Facebook 没有 Collaborators 或 Location 控件／DTO 字段。
  - `apps/frontend/src/components/new-launch/providers/facebook/facebook.provider.tsx:21–129`
  - `libraries/nestjs-libraries/src/dtos/posts/providers-settings/facebook.dto.ts:103–138`

## Instagram 交互与实际发送

`instagram`（Facebook Login）和 `instagram-standalone` 共用 UI／DTO；Standalone 委托同一发布器，切换到 `graph.instagram.com`。

| 能力 | UI 与默认值 | 发布字段 |
| --- | --- | --- |
| AI | `Made with AI`，默认 false；两种登录的 Post／Story 均显示 | 创建容器时发送 `is_ai_generated=true`；兼容历史 `is_ai_generated` 设置，但新字段优先 |
| Collaborators | 默认空数组；手输用户名添加标签，UI 最多 3 个；Story 隐藏，没有远程搜索或账号公开性预检 | `collaborators` 为 JSON 用户名数组，去除开头 `@`；两种登录均发送 |
| Location | 仅 Facebook Login；默认手填 Page ID，可切换搜索；Story 隐藏 | `location_id` 为 Page ID；Standalone 和 Story 始终省略 |

- 单图／单视频-Reel 在媒体容器设置；Carousel 仅父容器设置，子项不设置；Story 每个容器设置 AI，省略共同作者与地点。
- Instagram 没有发布后补标流程；当前容器创建请求即带这些参数。
- 类型只有 `post/story`；单个 MP4 的非 Story 自动用 `media_type=REELS`。
- 手填地点只做数字字符串校验，不联网核实 Page；点击 Apply／Enter 才保存。显示名可空，以 ID 兜底。
- 地点搜索防抖 500ms，搜索无结果与错误在 UI 均表现为 `No location found`。
- DTO 保持地点 ID 为字符串，但没有数字正则、非空或真实地点验证；共同作者 DTO 没有 UI 的 3 人上限。
- 真正发布的参数错误会失败，不会删除 AI／地点／共同作者后降级重发。

依据：

- `apps/frontend/src/components/new-launch/providers/instagram/instagram.collaborators.tsx:57–127`
- `apps/frontend/src/components/new-launch/providers/instagram/instagram.tags.tsx:40–81`
- `apps/frontend/src/components/new-launch/providers/instagram/instagram.manual.location.tsx:17–55`
- `apps/frontend/src/components/new-launch/providers/location.selector.tsx:35–48,65–106,198–201`
- `libraries/nestjs-libraries/src/dtos/posts/providers-settings/instagram.dto.ts:16–20,53–117`
- `libraries/nestjs-libraries/src/integrations/social/ai-disclosure.helper.ts:10–18`
- `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts:488–500,726–729,804–925,939–957,1032–1100`
- `libraries/nestjs-libraries/src/integrations/social/instagram.standalone.provider.ts:233–285`

## 类型切换与草稿

- Instagram 切 Story 隐藏地点／共同作者，但不主动清值，切回可恢复；AI 保持显示。
- Facebook 切 Story 隐藏 URL／标题／AI，但不主动清值；公共表单保存完整设置，切回可恢复。
- Facebook Background 是例外：切 Story 或增加媒体时会主动清空。
- 草稿保留设置，可跳过部分发布校验；实际排程仍校验媒体等约束。
- Instagram 构建 payload 时省略不适用字段，不因隐藏字段保留值而拒绝发布。
- Facebook 多项 Story 已部分发布后失败时，不回滚，现有提示要求检查 Page 以避免重复发布。

依据：

- `tests/instagram-ai-settings.test.tsx:96–126`
- `tests/instagram-location-settings.test.tsx:247–262`
- `apps/frontend/src/components/new-launch/providers/facebook/facebook.provider.tsx:39–50,72–92`
- `apps/frontend/src/components/new-launch/providers/high.order.provider.tsx:200–208,248–259`
- `apps/backend/src/api/routes/posts.controller.ts:236–260`
- `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:93–102,708–717`

## 地点搜索复用边界

- Instagram 已有 `locationSearch`，调用 `/v25.0/pages/search`，请求 `id,name,location,link`，优先使用 User token；过滤没有地点数据的 Page，最多返回 20 条。
  - `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts:1541–1619`
- Facebook 的 `pages` 方法用于列举可管理的 Page（`/me/accounts`、Business Manager 的 `owned_pages/client_pages`），不是关键词搜索。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:439–504`
- 渠道函数调用按当前 provider 分发，Facebook 不会自动借用 Instagram 搜索。
  - `apps/backend/src/api/routes/integrations.controller.ts:387–445`
- 地点搜索不能直接作为共同作者搜索，因为共同作者 Page 不必具有地址。
- 当前没有针对搜索 feature 的专门可用性判断。

## 认证事实

- Facebook OAuth 初始把 User token 放入 `accessToken/refreshToken`，选择 Page 后 `token` 替换为 Page token，`refreshToken` 保留原登录凭证；公开连接流程也保存 `auth.refreshToken`。
- 这提供了潜在 User-token 来源，但不证明其有效期或搜索授权满足要求。
- 本次未读取任何实际 token 或其他秘密。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:427–432`
  - `libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts:691–707,932–954`
  - `libraries/nestjs-libraries/src/database/prisma/integrations/integration.repository.ts:278–311`

### 当前 OAuth 请求范围

- Facebook provider 的必需 scopes 为 `pages_show_list`、`business_management`、`pages_manage_posts`、`pages_manage_engagement`、`pages_read_engagement`、`read_insights`。
- 可选 scopes 为 `pages_manage_metadata`、`pages_messaging`。
- `generateAuthUrl` 使用上述请求范围，并带 `auth_type=rerequest`；`authenticate` 检查用户已授予的必需范围。
- 这是代码中请求／校验的权限，不能证明当前连接的实际授权有效，也不能证明 Meta App 的公共 Page 访问 feature 已获审核。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:76–85,344–357,416–419`

## 对需求的影响

- 不能以“既有普通视频”和“既有 Reels”两条分支设计交付范围，当前只有一条非 Story 视频路径。
- 使用官方 Reels finish 参数需要新增或调整发布流程。
- 若在当前 `/videos` 发布响应后添加邀请，该邀请发生在内容已发布之后；发布前邀请需要调整流程。
- 官方邀请限制为每 Page 每 24 小时 10 次，不应变成每帖 10 位共同作者。

## 现有验证设施与覆盖边界

只读调查未找到上述 Facebook 附加能力的真实 Meta 成功／失败证据，也未找到专用 Meta 实测入口。未读取凭据或原始日志，未执行发布脚本。

- `tests/azure-meta-google-media.test.ts:27–54,226–373` 使用 `fetch` 替身；Facebook 夹具仅设置 `post_type`，未开启 `made_with_ai`，不会执行 AI 补标分支。
- 定向检索未找到 Facebook AI 补标成功、失败、超时仍成功或 v27 请求的专门断言。`tests/publish-options-public-api.test.ts:136–173` 中的 AI 测试覆盖 IG／TikTok，不包含 Facebook。
- `tests/meta-automation.test.ts:154–189` 使用模拟动作，覆盖权限、Webhook、回复／私信，不是 AI 发布实测。
- `.scratch/azure-blob-storage/issues/14-meta-google-media-urls.md:13–24` 明确为模拟平台报告。
- `.scratch/postiz-v2.26.1-implementation/verification/19-external-checklist.md:18–20,35–47` 将 Facebook 真实授权／重连列为外部待验，IG Story AI 验证为 0/4。
- `.scratch/postiz-v2.26.0-implementation/issues/11-existing-channel-credentials.md:15–17,43–49,81–86` 中“实时发布”指本地 HTTP／Temporal 配合平台替身，不是 Meta 实测。
- `package.json:40–42` 和 `vitest.config.mts:5–12` 提供 Vitest／历史回放入口，未找到专用 Facebook live-test 或能力探测入口。
- 当前 Postiz UI／公开发布 API 是真实发布路径，不是 dry-run；现有代码不传 `/videos.is_ai_generated` 或视频 Story `place`，所以直接操作现有 UI 无法验证这两个参数。
- Postiz 返回成功不能证明 AI 披露生效：现有 Feed 补标失败会被吞掉。

后续真实验证应分别记录请求是否接受、字段是否可读回、Facebook 客户端是否呈现效果，不将 mock 通过或 HTTP 200 单独当作完整能力证据。

真实验证所需条件：

1. 用户指定测试 Meta App、可用于测试的 Facebook Page 与允许的操作范围；凭据留在受控环境，不粘贴或读取秘密。
2. 允许使用的短视频，以及具有地点数据的 Page ID。
3. 固定 Graph 版本、endpoint 和脱敏参数，保留脱敏响应及可读回／客户端结果。
4. 测试 PagePost 编辑时，使用同一 App 创建且可编辑的帖子。
5. 先确定是否可在非公开状态完成所需验证；确需公开发布时，先确认测试发布数量与清理安排。

## 新增选项可参照的错误处理

- Instagram 的共同作者、地点、AI 是创建 `/media` 容器的请求内参数；单媒体及 carousel 父容器携带，失败不会删除这些设置后降级重发。无效地点可归类为 non-retryable `BadBody`。容器创建失败发生在公开前。
  - `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts:814–847,895–938,1072–1110`
  - `tests/instagram-location.test.ts:467–514`
- Instagram 在公开阶段另有 `PUBLISHED`／结果读回保护，不能把所有 publish 异常都当作“尚未公开，可以重新创建”。
  - `libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts:991–1016,1118–1145`
- Facebook Feed AI 是已有的公开后 best-effort 特例；背景 preset 则允许特定错误下去掉装饰后重发。背景降级不能直接当作协作者／地点的通用模式。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:878–905,1008–1069`
- YouTube 自定义封面在视频已创建后明确失败时可抛 `PublishedWithError`，携带已创建 ID／URL；activity 尽力保存这些结果后转为 `BadBody`，避免再次上传视频。结果保存本身不是绝对保证。
  - `libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:897–943`
  - `libraries/nestjs-libraries/src/integrations/social.abstract.ts:106–124`
  - `apps/orchestrator/src/activities/post.activity.ts:375–394`

## Reels 多步发布的既有复用点

- Facebook Story 已有 `items`、`publishedCount`、`attempting`、`confirmed` 的 pending 握手，公开前记录意图，结果不明时停止而不盲目重发。
  - `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts:677–806`
- 工作流会接收 check 返回的新 pendingData，再执行 finalize；pending 解析失败不回到最外层重新初始发布。
  - `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts:339–445,490–514`
- 候选顺序：上传取得 video ID → 返回 pending → 等待就绪 → 每次处理一个协作者邀请并记录进度 → finish（带 AI／place）公开发布。发送成功即可继续，不等待接受。
- 进程可能在 Meta 已接收请求、本地未记录响应之间退出；单靠 `sent=true` 不能保证不重复。恢复可参考邀请列表查询，无法确认时按既有结果不明流程停止。
- `this.fetch()` 内部也可能重试非幂等请求，需结合 `retry:false` 与既有工作流 mutation 策略处理；不能只看活动级的 `maximumAttempts:1`。
  - `libraries/nestjs-libraries/src/integrations/social.abstract.ts:670–765`
- 后台步骤进度不是邀请状态 UI。多人邀请与 finish 没有原子回滚；现有 pending 数据也不能默认跨用户手动重试／新工作流继承。

## 视频规格数据现状

- Media 数据库及 provider 发布对象没有完整 width／height／duration／fps／codec。发布前 `updateMedia` 还会写入 `type:'image'`，不能把该字段当可靠视频分类依据。
  - `libraries/nestjs-libraries/src/database/prisma/schema.prisma:253–268`
  - `libraries/nestjs-libraries/src/integrations/social/social.integrations.interface.ts:180–188`
  - `libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts:738–740`
- `hasExtension` 检查 URL 后缀；上传嗅探可识别字节类型，但不测量视频尺寸、时长、fps。
  - `libraries/helpers/src/utils/has.extension.ts:1–9`
  - `libraries/nestjs-libraries/src/upload/custom.upload.validation.ts:52–64,97–141`
- `getImageDimensions` 使用 sharp，只用于图片；未找到现成通用服务端视频 probe，源码说明旧浏览器时长校验由于缺少 ffmpeg 尚未迁入服务端。
  - `libraries/nestjs-libraries/src/integrations/social.abstract.ts:202–218,326–340`
- 外部 normalizer 契约可返回宽高、时长等，但没有实际 fps，且完成时未将这些规格贯通存储；仅部分 Cloudflare 配置路径启用，Azure 上传不经过该流程。
  - `libraries/nestjs-libraries/src/upload/media.processor.interface.ts:39–50`
  - `libraries/nestjs-libraries/src/database/prisma/media/media.service.ts:167–181,647–720`
  - `libraries/nestjs-libraries/src/upload/upload.factory.ts:38–55`
- 前端封面工具读 videoWidth／videoHeight／duration，但没有贯通服务端校验，且没有 fps。
  - `apps/frontend/src/components/launches/helpers/media.settings.component.tsx:155–163,188–191`

结论：若要在本地精确预判接口资格，视频规格探测是新增工作。若只是按用户选中的能力路由，则可沿现有平台模式提交到对应 API，由平台校验素材；两者不应混为一项必需功能。
