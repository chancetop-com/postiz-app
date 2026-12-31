# Connexup 的 TikTok Direct Post 修改方案

2026-12-31 · 本地实施，待部署验证 · 代码基线 `postiz-app@5110816a0` · 对应 [录制与剪辑脚本](../../../social-media-home/.scratch/connexup-tiktok-direct-post/recording-plan.zh-CN.md)

**本轮先解决两件事。** 新帖的可见范围留空，用户点击发布后能准确找到漏填项。录制时让审核员在完整浏览器窗口里看到初始状态、手动选择和最终结果。修改范围限定在 `tiktok` 渠道的 `DIRECT_POST`，保留 `UPLOAD`、`tiktok-business`、浏览器发布和其他渠道的原有行为。

## 1. 发布按钮在什么情况下可以点

[TikTok 指南第 2b 条和第 3a 条](https://developers.tiktok.com/docs/en/content-sharing-guidelines) 对两种空值的要求不同。第 2b 条要求用户从无默认值的下拉框手动选择隐私，提示形式由产品决定。第 3a 条明确要求商业披露开启但类型未选时禁用发布。Connexup 采用以下交互。

| 当前状态 | 立即发布 / 加入日历 | 用户看到什么 |
| --- | --- | --- |
| 新建直发帖，只有可见范围未选 | **可点击，点击后拦截** | 初始为 “Select who can see this post”，不提前报错。点击时显示一次警告 Toast，展开对应账号设置，定位并聚焦下拉框，框下保留错误提示。 |
| 手动选中有效范围 | 可再次点击 | 清除该字段错误，保留素材、文案及其他设置。用户再次点击才会提交，选择本身不会触发发布。 |
| 商业披露已打开，两类均未勾选 | **禁用** | 按钮旁和悬停提示至少选择一项。支持键盘和触屏查看原因。此时即使也缺可见范围，先执行禁用规则。 |
| 创作者权限尚未就绪、平台禁止发布、视频超长 | 禁止提交 | 就近显示加载、重试、稍后再试或更换素材的具体原因。不要将查询失败当成用户漏选。 |
| 只保存 Connexup 本地草稿 | 可保存不完整的隐私设置 | 不弹直发校验提示，不排程，也不向 TikTok 发送素材。转为正式发布时再校验。 |

### 隐私未选时的提示文案

| 位置 | 中文 | 英文录屏 |
| --- | --- | --- |
| 警告 Toast | TikTok（{账号}）请选择帖子的可见范围后再发布。 | TikTok ({account}) — Choose who can see this post before publishing. |
| 下拉框下方 | 请选择可见范围。 | Choose who can see this post. |

Toast 采用现有渠道名前缀，账号占位符替换为当前渠道名。Toast 消失后，行内提示仍在。仅打开设置、浏览选项或关闭菜单不触发 Toast。收到多条错误时，每次提交只提示首个待修正的渠道，避免同一次操作连续弹出本地和服务端两条提醒。

### 当前代码能复用什么

- [发布入口](../../apps/frontend/src/components/new-launch/manage.modal.tsx#L869) 对非草稿的设置错误已有 `toaster.show(..., 'warning')`、切换到出错渠道和展开设置的流程。[渠道表单](../../apps/frontend/src/components/new-launch/providers/high.order.provider.tsx#L288) 会触发表单校验，[Select](../../libraries/react-shared-libraries/src/form/select.tsx#L99) 能显示字段错误。
- [当前默认公开](../../apps/frontend/src/components/new-launch/providers/tiktok/tiktok.provider.tsx#L138) 令漏选路径通常不会发生。去掉默认值后，不能直接把 DTO 的 `privacy_level must be one of ...` 或枚举列表展示给用户。需补齐本地化提示、折叠面板打开后的字段聚焦和选中后的错误清除。
- 在确认本次实际发送的渠道后做前置校验。漏选时收起发布菜单并停留在编辑器，不创建帖子、不排程、不初始化 TikTok 上传。允许只读、校验类请求。后端仍需独立拦截缺失值和权限变化。多账号只检查本次发布的目标，不要部分提交。

## 2. 审核条款与产品验收

| 条款与镜头 | 当前问题 | 改完后怎样验收 |
| --- | --- | --- |
| 1 · M3–M4 | 现有 `maxVideoLength` 仅读取时长。账号栏无法证明是本次查询的昵称。 | 打开发布器、换账号、重新进入直发时查询最新创作者信息。设置区顶部显示返回的昵称和 @账号，视频旁显示实际时长与上限。超长、无权限、查询失败或平台暂停发帖时阻止提交，说明原因及下一步。 |
| 2a · M5 / P1 | 视频用正文作标题，原警告强调没有独立标题框，录屏不易看懂。 | 给 TikTok 视频正文标注 “Video caption / title”，保留单一可编辑输入，改正文、话题后预览同步。照片分别编辑 Title 和 Description。切换媒体不得丢正文或把旧照片标题发到视频。 |
| 2b · M6 / V1 | 前端固定四项并预选公开，后端缺值也补公开。 | 新帖不预选。漏选时点击触发上面的 Toast 和字段提示。下拉仅列该账号 `privacy_level_options` 返回的值，即使仅有一项也由用户选择。缺值或不属于该账号时服务端拒绝，绝不推断公开。 |
| 2c · M7 / V1 | 评论默认开启，合拍、拼接只根据发布模式禁用。 | 三项初始全空。允许的选项能逐项勾选和取消。TikTok 禁止的项保留空框、置灰、附原因，鼠标、标签、键盘都不能开启。切换账号或权限收紧清除无效状态。 |
| 2c · P1 | 选图仍展示视频互动项。 | 照片的互动区仅有评论。切换到照片移除合拍和拼接，实际请求也不带这两项。视频隐藏照片专属的自动配乐。 |
| 2 注释、3、4 · M8–M10 / V2–V3 | 普通帖看不到音乐声明。打开披露就先显示自有品牌标签，子项可能残留。 | 按下表联动。声明靠近真正触发发布的按钮，折叠设置和滚动时仍可见。链接可点击，打开后返回保留表单。 |
| 5 · M5 / M10–M11 | 已有预览和状态轮询。旧片的 “Added successfully” 只说明本地已接收。 | 预览对应最终文案及原始素材，无应用附加水印或推广文字。发布前提示可能需要几分钟才会在主页显示。区分已提交、处理中、已发布和失败。只在 TikTok 确认完成后显示成功。 |

### 建议的直发界面

把标题、预览、账号和关键设置放在同一编辑流程，优先利用现有左右两栏。先选发布方式，再显示该方式实际可用的设置。右侧预览的模拟点赞数等装饰不作为实际结果。

```text
TikTok · Direct Post                          Preview
{creator_nickname}  @{creator_username}       [video or photos]
Video caption / title  [                     ]  {current caption}
Video duration         {actual} / {limit} s
Who can see this post? [Select an audience ▾]
[ ] Allow comments    [ ] Allow Duet    [ ] Allow Stitch
[ ] Made with AI                 [ ] Disclose commercial content
────────────────────────────────────────────────────────────
{visible validation reason or processing notice}
{applicable declaration with clickable links}
[Save as draft]         [Add to calendar ▾]   [Post now]
```

**底部操作**　沿用展开菜单，确保菜单不遮挡声明。手机端操作栏、立即发布、排程、更新并发布、过期排程转立即发布均使用第 1 节的规则。

## 3. 披露、可见性和同意文案

| 披露状态 | 内容标签提示 | 按钮前声明 | 允许发布的附加条件 |
| --- | --- | --- | --- |
| 关闭，初始状态 | 不显示商业标签 | 音乐 | 清空两个商业子项，出站两项为 false |
| 开启但未选择 | 提示至少选一项 | 保留音乐 | 禁用立即发布、排程及对应确认，悬停解释 |
| 仅 Your brand | Promotional content | 音乐 | 仍需手选可见性，可选 Self only |
| 仅 Branded content | Paid partnership | 品牌政策及音乐 | 仅可选账号允许的公开或互相关注好友 |
| 两项都选 | Paid partnership | 品牌政策及音乐 | 同上，不能降级显示自有品牌 |

- 先选 Self only 时，禁用 Branded content 并解释原因。先选 Branded content 时，禁用 Self only，悬停显示原因。只允许平台返回值与公开 / 互相关注好友的交集，关注者可见也不自动等于好友。无合法组合时说明原因，绝不自动提高可见性。原生下拉若无法在禁用项悬停显示提示，应在控件旁常显原因，并选用支持键盘与逐项提示的下拉。
- 普通帖和自有品牌帖的原文为 “By posting, you agree to TikTok's [Music Usage Confirmation](https://www.tiktok.com/legal/page/global/music-usage-confirmation/en).” 勾选第三方品牌时，在同一句中按官方第 4 条依次链接 [Branded Content Policy](https://www.tiktok.com/legal/page/global/bc-policy/en) 和音乐确认。商业提示要写清将给照片或视频打上的标签，文案按[官方第 3–4 条](https://developers.tiktok.com/docs/en/content-sharing-guidelines)核对。
- 拟采用可见声明加明确的最终用户动作。排程需写明时间、渠道以及届时将自动发往 TikTok。授权登录、选素材、保存草稿、查看预览均不构成发布同意。确认之后发生标题、素材、可见性或目标变化，需要重新核对再提交。AI 披露单独保留，按真实素材选择。

## 4. 落地顺序和改动边界

### 第一步 · 账号权限和校验

1. 在 [TiktokProvider](../../libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts#L403) 提取共用的 [Query Creator Info](https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info)。通过现有 `POST /integrations/function` 和 `@DashboardFunction()` 暴露只读、限定当前商户工作区有权使用的渠道的方法。只交付昵称、账号、隐私数组、三个禁用位、时长及可展示的错误，凭据留在服务端。
2. 在 [TikTokSettings](../../apps/frontend/src/components/new-launch/providers/tiktok/tiktok.provider.tsx#L25) 使用独立 SWR hook。键含工作区、渠道和授权身份，按打开、换号、重新授权刷新，合并同次重复请求，忽略迟到的前一账号结果。加载未完成不展示旧值。检查 HTTP 状态、返回结构和 `error.code`，特别测试 HTTP 200 但 `spam_risk_too_many_posts`。达到配额提示稍后再试，连接失效提示重新授权，临时错误提供重试。现有 [useCustomProviderFunction](../../apps/frontend/src/components/launches/helpers/use.custom.provider.function.ts#L17) 的状态判断用相互矛盾的条件，不能只依赖其抛错。
3. 用真实视频元数据比较 `max_video_post_duration_sec`，等于上限允许，超出或无法确认时不发送。服务端使用可信素材元数据或探测结果。避免每次键入文字都请求 TikTok。[查询接口](https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info)按用户访问令牌限流。

### 第二步 · 表单与所有发布入口

1. 在 [发布设置](../../apps/frontend/src/components/new-launch/providers/tiktok/tiktok.provider.tsx#L66) 分离直发与 Business 的规则。共享 [Checkbox](../../libraries/react-shared-libraries/src/form/checkbox.tsx#L31) 已处理禁用，优先正确传参。按渠道独立保存用户选择。新建、复制为新帖、套模板、切换绑定时不继承隐私和互动默认值。恢复同一草稿时只保留能确认由用户选择且目前有效的值。旧版草稿的隐私来源不明时要求重选。查看历史已发布帖时保留原记录。
2. 在 [manage.modal.tsx](../../apps/frontend/src/components/new-launch/manage.modal.tsx#L425) 分别处理按钮禁用和点击后的校验。不要把表单整体的 `!isValid` 直接绑定到发布按钮。隐私漏选复用现有警告及渠道定位逻辑，设置展开后用字段引用聚焦 `privacy_level`。下拉框通过 `aria-describedby` 关联可读错误，修正后清除错误状态。商业披露等需要禁用的条件通过可订阅状态同步给操作区。注意 [use.values.ts](../../apps/frontend/src/components/launches/helpers/use.values.ts#L70) 的普通对象写入不会自行触发父组件重绘。新增中英文提示并覆盖窄屏。
3. [TikTokDto](../../libraries/nestjs-libraries/src/dtos/posts/providers-settings/tiktok.dto.ts#L74) 由两种 TikTok 渠道共享，目前无条件要求隐私值。让本地草稿和 `UPLOAD` 能处理未选的隐私字段。直发仍需合法值，不能靠填入假值满足 DTO。明确保存披露开关及子项关系，关闭时清除子项，开启但空选不得提交。旧 API 只有两个品牌位时按已有明确选择兼容。不能把来自其他渠道的默认值当作本次选择。

### 第三步 · 后端防止错误发帖，展示真实结果

1. 在 [PostsService.validatePosts](../../libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1367) 以及实际创建、更新入口校验直发设置。保留草稿保存语义。服务端对缺失隐私、越权互动、品牌与可见性冲突返回可识别的字段错误。前端将其映射到同一套中英文文案，避免匹配校验库的英文句子。校验不只放在前端或 `/posts/valid`。根据真实渠道标识分流，避免客户端错误标识绕过校验。
2. [postPending](../../libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts#L804) 在发起 TikTok 初始化前复查最新权限，特别是定时和重复任务。若权限或身份已变、平台禁止发帖、时长不符，则停止这一条、提示重新确认，不切换到公开、不反复创建帖子。已取得 `publish_id` 时沿用原有状态轮询。上线前列出缺字段或来源不明的既有排程供商户复核，不能批量重写可见性。
3. [请求体构造](../../libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts#L545) 删除默认公开。视频沿用正文映射到 `post_info.title`，照片分开映射标题与描述。未开启互动要显式发送对应 `disable_*` 为 true，照片只带 `disable_comment`。核对 [视频参数](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post) 和 [照片参数](https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post)。按本轮范围保持已有传输策略。Azure 视频沿用 URL 拉取，非 Azure 视频沿用文件上传，收件箱和 Business 传输不变。
4. 复用 [checkPostStatus](../../libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts#L428) 与现有工作流。用可理解的文案替换直发时通用的新增成功提示。提交后指向对应帖子，展示实际处理状态、稍后可见的提示和可操作失败原因。[状态接口](https://developers.tiktok.com/docs/en/content-posting-api-reference-get-video-status) 的 `PUBLISH_COMPLETE` 才代表直发完成。私密帖子可能无公开 ID，允许引导至本人主页私密区核对。

## 5. 开录前验收

| 验收用例 | 应看到的结果 | 证据 |
| --- | --- | --- |
| 仅缺隐私，设置折叠时点立即发布或加入日历 | 一次警告，切到目标渠道并聚焦空下拉框。Toast 消失后仍见行内提示，帖子与排程创建次数为零 | M6，分别覆盖桌面、移动和键盘提交 |
| 手选后停留，再点一次提交 | 选中时清错、不自动续发。第二次明确提交只创建一条 | M6、M10，断言实际写入次数 |
| 同时缺隐私与披露类型 | 先禁用并解释披露要求。选择类型或关闭披露后，隐私仍为空，点击才提示可见范围 | M9 展示禁用，组合条件另做自动化 |
| 新帖、换号、换回、两个渠道并选、慢请求乱序 | 不串号，不预选。仅一个可选值也必须手选 | M3、M6、V1，自动化测乱序 |
| 私密账号、公开账号、评论受限 | 账号选项各自正确，三项逐项测试可用与置灰，禁用不能被键盘或点击绕过 | M7、V1，按真实权限补拍 |
| 视频切照片再切回，编辑标题和话题 | 预览与实际请求一致，照片没有视频互动参数 | M5、P1，断言最终请求体 |
| 普通、空披露、自有、第三方、两项、关闭，双向切换隐私 | 标签、链接、禁用原因与可见性逐项变化。关闭后无残留 | M8–M10、V2–V3 |
| 超时长、恰好上限、限额、失效、延迟任务权限变化 | 阻断时没有初始化和上传请求。测试中覆盖 HTTP 200 平台错误，不人为触发风控 | M4，其他用受控测试与可用的真实补镜 |
| 点发布前、已排队、处理中、发布成功、失败 | 确认前无素材发往 TikTok，成功只提交一次。私密完成无公开 ID 也可查证 | M10–M11，自动化覆盖失败与重试 |
| 桌面与手机、同一草稿与复制、Business、Inbox、浏览器发布、API | 其他渠道不调用该创作者接口，不被直发条件错误阻塞。排程和立即发布不能互相绕过 | 回归测试及人工巡检 |

测试优先在现有 `tests/tiktok-ai-settings.test.tsx`、`tests/tiktok-ai-disclosure.test.ts`、`tests/tiktok-azure-publish.test.ts`、`tests/publish-options-public-api.test.ts` 基础上补直发表单、发布菜单、权限变化及请求体用例。按仓库约定从根目录用 pnpm 运行相关 Vitest 与 lint。自动化可用模拟响应，正式 Demo 只录真实连接与授权。
