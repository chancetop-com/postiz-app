# 私信整体做法（讨论定稿 v1，2026-12-15）

> 基于开源同类（Zulip 事件水位、Matrix since token、Mattermost since/计数差值、
> Rocket.Chat 游标＋lastSeen、Discourse MessageBus last_message_id）与 FBR 增量同步先例
> （ReviewIncrementalSyncService：水位＋重叠窗口＋分页提前停＋账号锁＋首次全量分支；
> LocalRankingSyncService：服务端时间过滤＋新 key 过滤）。
> 列表同步细节见 `05-list-sync-plan.md`，窗口规则见 `04-window-state-machine.md`，
> 媒体契约见 `07-media-attachment-contract.md`，权限提审见 `01/02` 票研究文件。

## 1. 总体结构

```
前端（/direct-messages，Collaboration 式左右骨架）
  左：渠道栏（单选）   右：会话列表（搜索/未读/标签筛选）   抽屉：会话详情（右滑）
        │ SWR hooks（useIntegrationList 既有 + 新增 DM hooks）
        ▼
内部 API（Controller → Service → Repository，无捷径）
  渠道列表(读库) / 会话列表(游标分页) / 变更集(sinceVersion) / 消息列表 / 发送 / 标签 / 同步触发
        │
归档库（消息为真相源，只增幂等写；会话表为投影；版本列 syncSeq 为全表水位）
        ▲                                    │
平台 Webhook（实时归档）          Provider 发送方法（统一收口）
        │                                    ▼
Meta 三列 / TikTok Business（官方 API）                    平台发送 API

后台任务（Temporal）：回补与每日对账（Meta 分页扫描 diff / TikTok 一次拉）、媒体下载、私信自动化执行
开关：DM 独立环境变量两段式（只收归档 → 全量发送+自动化），不绑 automations 总开关。与现有自动化的区分（三层）：①验签值共用 `META_WEBHOOK_VERIFY_TOKEN`（同一 Meta 回调只有一个握手 token，不另设值）；②使能开关独立，建议新增 `DIRECT_MESSAGES_ENABLED`（DM 总开关，未设/false/0 为关）与 `DIRECT_MESSAGES_WEBHOOKS_ONLY`（仅归档只读段，语义参照评论侧只收开关），派生 `directMessagesAutomationsEnabled() = directMessagesEnabled() && !directMessagesWebhooksOnly()` 只管规则创建/执行（helper 命名与现有 `automationsEnabled()`/`automationWebhooksOnly` 同构，建议落在新文件 `direct-messages.enabled.ts`）；③Webhook 路由同一入口按事件类型分流：comment 走现有评论链（仍受 `automationsEnabled()` 管）、message 先走 DM 归档（受 DM 开关管）再走 STOP 与 DM 自动化匹配（受 `directMessagesAutomationsEnabled()` 管）——四种组合互不干扰。连接时申请的 scope 按启用特性取并集（评论侧与 DM 侧分别以各自全量开关为门），前端经 `useVariables` 新增 `directMessages`（总开关层，管私信菜单与收件箱准入）与 `directMessagesAutomations`（全量层，管 Automations 菜单或逻辑与私信页签）两个标志位隐藏页面与停用 hooks（镜像现有 `automations` 标志）。TikTok 不走 Meta verify token，其开关同受 DM 两段管、验签走自己机制。Human Agent 主开关独立于上述两段：`DIRECT_MESSAGES_HUMAN_AGENT_ENABLED`（用户 2026-12-16 定，默认关——Meta 无查询 Feature 审批状态的 API，批准后运维才开；渠道能力 = 主开关开 ∧ Meta 渠道 ∧ 已授消息权限，未开通渠道超窗只读，发送回 feature-not-approved 类错误时自动熔断关位、只自动关不自动开）。环境变量最终命名在 08 票定版。现有评论侧命名同步限定（用户定）：代码标识改限定名以消歧义——`automationsEnabled()`→`commentAutomationsEnabled()`、`useVariables().automations`→`commentAutomations`（同仓前后端一并改，无外部兼容问题）；环境变量改名定版（用户后定）：原 `AUTOMATIONS_VERIFY_TOKEN`曾定先不动，后改为 `META_WEBHOOK_VERIFY_TOKEN`（名改、值共用）；评论只收模式仅使用 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY`，升级前同步部署配置；`/automations` 路由与 Automation 表名保持不变，范围靠 UI 文案「评论触发」与数据类型字段区分。菜单显隐随整合调整（现 `top.menu.tsx` 的 Automations 项 `hide: !automations`、`automations/page.tsx` 同门 redirect）：Automations 菜单改为 `hide: !(automationsEnabled() || directMessagesAutomationsEnabled())`、页面 redirect 同改；页内页签按各自开关显隐（只开一边时直达该边页签，两边全开默认评论页签不动存量用户习惯）；私信顶层菜单独立按 DM 总开关显隐（仅收段也显示只读收件箱）。
```

## 2. 进页与列表

- 渠道：`GET /integrations/list` 读既有 Integration 行，前端过滤可用渠道（平台白名单＋未禁用/未断连/已授消息 scope；TikTok 资格状态连接时落库），默认选第一个；无可用 → 引导态。
- 会话列表：`GET /direct-messages/conversations?integrationId=&cursor=&keyword=&unreadOnly=&tag=`，本地库游标分页 `(lastActivityAt DESC, id DESC)`，筛选在服务端做；窗口状态不做筛选（只做行角标）。
- 排序键只来自归档投影；搜索范围为当前渠道（单选模型，无跨渠道聚合）。

## 3. 同步（后台）

- **Webhook 主通道**：验签（复用 PublicController 的 `/public/webhooks/:platform` 入口与 Provider 验签插件）→ 归档幂等（平台消息 ID，未知会话先占位）→ 时间守卫更新投影＋窗口锚点 → STOP 退订沿用现有逻辑 → 媒体异步下载转存（TikTok 24h 窗口内必下）。
- **媒体存储隔离**（用户 2026-12-15 定）：入站附件（Meta/TikTok 两个来源同规格）不进既有发帖媒体库，单独存 DM 区——存储路径隔离：与既有媒体同父目录、内建子目录（Azure 为 `{AZURE_BASEPATH}dm/{merchantId}/{conversationId}/{uuid}.ext`，本地盘为 `uploads/dm/{orgId}/{conversationId}/…`，其余存储商同理；现有 provider 的 key 生成需支持子目录参数）＋记录来源标记，媒体库选择器按来源过滤排除；防止客户附件被误选为发布素材，也便于按来源做保留/删除。过期删除全走应用层清理任务（删记录＋删存储文件），不改存储账号级生命周期策略（用户定，基建不动）。**附件自动删除可配、默认不删**（用户 2026-12-15 定）：环境变量 `DIRECT_MESSAGES_MEDIA_RETENTION_DAYS` 控制 DM 附件保留天数——未设或 0 = 不自动删除（默认，文件长期保留、Web 内直接预览）；设为正数 N = 超过 N 天的 DM 附件由应用层清理任务删文件并置过期占位（消息文本不受影响、继续保留）。渠道解绑全删、不做软保留（用户 2026-12-16 改定，推翻软保留方案）：既然平台侧数据删除就是全删口径，我们解绑也全删，与回调走同一份删除逻辑——解绑即按 org＋渠道范围触发统一删除函数（删文件→删行→匿名化残留引用），无孤儿行、无认领恢复；重绑同账号靠首次回补重新拉最新（各会话最新 ≤20 条），本地标签/水位不恢复。保留期过期口径不变：`DIRECT_MESSAGES_MEDIA_RETENTION_DAYS` 未设/0 不删、正数 N 天删文件留行。保留天数最终命名与默认在 08/05 票定版。收发两侧的 DM 附件都只进 DM 子目录：发送附件与发帖媒体库脱钩（发送框直接上传文件进 DM 区，不从媒体库选素材、不引用库文件）。
- **Meta 回补/对账**：无服务端时间过滤；全量扫 `id+updated_time`（limit 100/页、游标检查点续跑）与本地比对，只拉变化会话的消息（id 边＋最新 20 条详情，批量取详情待核实）；倒序实测通过后按 FBR 评论同步同款提前停（水位−重叠窗口，整页皆旧即停）；缺席≠删除；每渠道一把同步锁、预算硬顶、水位成功才推进、首次无水位走全量分支。
- **TikTok**：conversation/list 一次拉（90 天/≤100）、content/list 每会话最新 20 条含内容；比对与补拉同上，缺席≠删除。
- **触发**：Webhook 实时；首次回补在「带私信 scope 授权成功」时后台入队（不阻塞连接流程——含存量渠道的重新授权时刻，如 TikTok 拿到私信 scope 后的重授权），存量渠道再以首次打开时空/旧自动触发兜底（冷却防重）；每日定时对账；抽屉打开时单会话懒补（≤20 条详情）；手动同步按钮不进 UI（用户定）。渠道同步状态落库（syncing/failed/完成＋checkpoint 游标），列表接口随行返回该渠道同步态；前端三态：syncing 且 0 条→同步中空态（转圈＋「正在同步会话…」）、syncing 已有行→列表顶部横幅且行随 SSE 补拉渐进出现、failed→错误横幅带重试（冷却防重，仅失败恢复入口）；完成后回真空态「暂无会话」或正常列表，横幅自动消失。用户 2026-12-16 确认需要同步中显示。
- **版本列**：会话投影任一字段变化递增 `syncSeq`（DB sequence）；此列即增量水位，对应 Matrix 的 next_batch / Zulip 的 last_event_id。

- **快拍回复（Instagram，用户 2026-12-16 定做）**：入站 `messages` 的 `message.reply_to.story {id,url,link_sticker_url}` 识别（先于 `reply_to.mid` 判断），story_id/url 跟消息存并展示快拍卡；**回复走普通 Send API 到 IGSID，不用 story 当收件人**（官方无 story 专用回复调用；`recipient.story_id` 是 story-share 私信回复场景，勿混）。快拍媒体**不下载归档**（ephemeral 合规——story mention 场景明文禁止服务端缓存），只存 URL 前端直渲，过期/删除显示占位；回补用 `GET /{mid}?fields=story`。FB Page 快拍回复的 webhook 字段官方文档未列（仅 `reply_to.mid`），规格阶段实测。

## 4. 前端实时模型（对齐开源同类语义）

- **SSE 唤醒 + 变更集补拉（用户 2026-12-16 定：用 SSE 就不需要轮询，删 30s 定时轮询）**：服务端在归档投影变化时经 SSE 推轻量信号（syncSeq 水位＋变化的会话/消息 id），经 Redis pub/sub 从归档侧扇出到各 API 实例的本地连接；客户端收到信号后调 `GET .../conversations/changes?sinceVersion=<本地水位>` 一次性拉齐（突发变化防抖合并为一次请求，上限＋续拉），按 id 归一化合并重排进已加载窗口，水位只进不退；超阈值整表重置分页（Matrix token 失效回全量同款兜底）。连接生命周期（2026-12-16 定）：进 `/direct-messages` 页挂载且 DM 总开关（前端标志）开、已登录时开始连接（与首屏列表请求并行；连接握手带本地水位，服务端先回 `ready` 事件带当前水位，落后即补拉一次），离开页面/登出/切换商户组织时 AbortController 断开；不做登录后全局常驻（菜单未读角标不在一期范围，将来要角标再升到 App 外壳层）；多标签页各一条连接（各自按水位合并，不做 BroadcastChannel leader 选举，服务端按登录会话限连接数）。断线后指数退避重连（2026-12-16 定）：1s 起、每次 ×2、封顶 30s，全抖动（随机延迟防发布/重启时的重连惊群）；前端用原生 fetch + eventsource-parser 实现（原生 EventSource 不能带 Authorization 头且重试不可控）；401/403 鉴权失效不重试；连上并按水位补拉成功后退避计数清零，无限次重试直到登出/页面关闭；标签页隐藏不暂停（流不断），可见性变化时若已断开立即触发一次重连尝试、落后则补拉一次——均为事件触发，无定时器。
- **分页**：Collaboration 同款 SWRInfinite 游标续拉（无页码控件，滚到底自动加载）；合并后首行 id 锚定滚动位置。
- **抽屉线程**：读本地归档；贴底时 SSE 信号到达即按水位补拉追加并跟随；翻历史时新消息只浮「N 条新消息」点击跳底（聊天通例）。
- 不用 WebSocket：本场景纯服务端→客户端单向，WS 的双向与粘性会话成本用不上；SSE 每 20s 发一次心跳 comment 行保活（必须小于 ingress proxy-read-timeout 120s，一个超时窗内约 6 次心跳，留足抖动余量；comment 行不触发客户端业务逻辑）
- 实现选型（用户 2026-12-16 定：成熟主流第三方库或原生实现，前后端）：后端用 NestJS 原生 `@Sse()` ＋ RxJS（框架内置，不新增后端依赖），扇出用现有 ioredis pub/sub；前端用原生 fetch（ReadableStream）+ `eventsource-parser`（rexxars 维护，latest 4.1.3 于 2026-10 发布、周下载约 1.4 亿）：解析器负责 SSE 帧边界（多行 data/CR·LF/comment/BOM），鉴权头、退避与补拉由自研连接循环负责（仅数十行状态机），不用原生 EventSource、不用已停更的 @microsoft/fetch-event-source（latest 2.0.1 停在 2021-04）；解析器依赖在 coding 阶段按既有加依赖流程引入。

## 5. 发送（人工与自动化共用收口）

- Service 层先算窗口（Meta 24h/广告窗/human_agent 7 天禁自动化；TikTok 三段配额保守每周期 10 条）——不过则本地拒绝并把原因回前端，自动化则跳过记日志。Human Agent 为**可选能力**（2026-12-16 用户定，可能未申请/未获批）：按渠道能力位门控（开通状态在连接/提审后落库），未开通渠道超窗会话只读、发送被拒并回前端原因，不影响一期收件箱主体；开通后人工发送自动带 `HUMAN_AGENT` 标签。该功能为 App Review 的 Feature 级单独申请（票 08），没批下来就保持能力位关闭。
- 通过后调 Provider 新增发送方法（FB/IG Send API 三列形态、TikTok `/business/message/send/`）；TikTok 发图前按会话查并缓存 `IMAGE_SEND` 能力，图走 media/upload→media_id→send 两段；成功即落库（平台 message id）＋递增计数，失败映射平台错误（窗外 10/2534022 等只作兜底）。
- 人工发送同步请求＋客户端幂等键防重；自动化发送走 Temporal 队列（复用评论自动化的 claim/防重发模式）；Webhook echo 与本地记录按平台消息 id 去重。
- 合规与删除统一一套管线（用户 2026-12-16 定，不做两套）：四类触发源全部只往同一个清理任务投作业（按 org＋渠道＋平台用户范围入队、幂等可重跑）——① Meta 数据删除回调；② Meta 取消授权回调；③ TikTok 数据删除回调（按其规范接入，规格核实）；④ 本地触发：渠道解绑（无保留期、直接全删）、商户注销。端点侧只做验签、定位范围、入队并按各平台规范回确认码。删除逻辑本身只有一份（不止共用任务框架）：范围定位之后，四类触发共用同一个删除函数，对所有触发的删除结果完全一致——删 DM 子目录文件→删消息/会话/标签等行→匿名化残留引用（05 定版范围）；入口差异仅在验签与范围解析（回调按 PSID/IGSID 反查会话、本地触发按 integration/org 定位），不存在「回调删一套、解绑删另一套」的逻辑分叉。不存在软保留/孤儿行状态。

## 6. 私信自动化（06 票定版细节）

- 独立规则模型（欢迎语/关键词，触发点为归档后的入站私信事件），与评论自动化分表分服务，但复用其匹配器（exact/contains/word/exclude）、退订表与队列执行模式。配置入口并入现有 Automations 页（用户定）：同页分「评论触发 / 私信触发」两类，平台栏共用，规则模型仍分开（私信规则独立表/服务），不在会话详情里配置（详情只显示气泡上的自动化标记）；06 票定配置粒度与页签关系时以此为默认假设。规则作用域为单渠道（用户定，放弃多选）：一条规则只属于一个渠道，配置入口在该渠道行上（A 版为选中行右侧齿轮；不同渠道各配各的规则，执行路径与原生自动消息形态的差异在 06 票平台差异矩阵展开）。
- 执行前过同一窗口收口与退订检查；回复落库时标记来源规则（原型气泡上的「私信自动化 · 规则名」即对应此字段）。
- TikTok 原生自动消息（平台侧配置）与 API 自建并存的冲突面由 06 票定。

## 7. 复用清单（用户定：尽量复用现有组件）

| 场景 | 复用件 |
|---|---|
| 左右骨架＋渠道栏 | 抽取 Collaboration 的 Channels 组件（260/100px 折叠、头像＋平台角标）与 ListState |
| 渠道数据 | `useIntegrationList`（既有 SWR hook） |
| 图标/图片 | `PlatformIcon`、`ImageWithFallback`、`ui/icons` |
| 主按钮/开关 | `Button`（react-shared form）、`Slider`（Automations 启停同款） |
| 规则编辑 | `useModals`＋AutomationModal 弹窗模式 |
| Webhook 入口/验签/订阅 | 现有 `/public/webhooks/:platform` 与 Provider 插件接口（扩 message 事件分支） |
| 后台锁/每日任务 | automation 现有 acquireLock 与 Temporal 每日先例、FBR 评论增量同步的水位/重叠/提前停模式 |
| 抽屉外壳 | 无现成件，新增但对齐 BottomSheet 的遮罩/标题/关闭 token |
| 图片查看器/视频播放 | [原型定案](../issues/03-dm-inbox-ui-prototype.md)已单独批准 `react-zoom-pan-pinch`。图片和视频共用全屏查看器，支持焦点双击、滚轮、双指、受限平移和切换复位。视频尝试自动播放并沿用浏览器原生控件。详见[正式规格](../spec.md)。 |
| 发送通道 | Provider 既有 fetch/鉴权通道；新增发送方法按 AutomationAction 插件模式挂到 Provider |

## 8. 待核实与待定

- 待核实（规格阶段实测）：Meta 列表倒序、嵌套展开带消息内容、`?ids=` 批量详情、Graph 调用额度、TikTok 列表行字段与游标、TikTok Webhook 验签/订阅流程。
- 待定参数（05/06 票定）：每轮同步预算、重叠窗口天数、手动/自动回补冷却、抽屉懒拉阈值、内部每页条数、TikTok 保守口径是否放宽。
