# 会话列表同步方案（讨论定稿 v1，2026-12-15）

> 来源：本轮与用户逐项讨论（调用链、调用次数、真实数据源、Meta 分页增量）。
> 供「会话与消息数据模型」票（05）引用；参数标「待定」者由该票或规格阶段定。

## 原则

1. 平台是上游真相，本地归档是前端唯一读源；会话行是消息归档的**投影**（预览、未读、窗口状态），不存平台快照。
2. 同步按渠道单选模型（无全部渠道聚合）：左栏选一个可用渠道，列表只同步该渠道的数据。
3. 所有写入幂等：Webhook 与回补共用同一归档路径，键为平台消息 ID；投影更新带时间守卫，只许往前。
4. Webhook 是增量主通道（归档＋投影），列表 API 只做回补与对账，不承担实时。

## 数据来源（真实出处）

| 数据 | 来源 |
|---|---|
| 渠道行（名/头像/平台/账号 ID/token/scope） | 既有 `Integration` 表（OAuth 连接时写入），`GET /integrations/list` 读库 |
| 新消息（接入后） | 平台 Webhook 载荷归档：Meta `messages` 字段；TikTok `im_*` 事件 |
| 历史消息（冷启动/对账） | 列表 API 回补（见下），深度硬顶 Meta/TikTok 均为每会话最近 20 条详情。首次回补入队时机为「带私信 scope 的授权成功」时（后台异步，不阻塞连接）＋存量渠道首次打开兜底，见 dm-overall-approach.md 触发一节 |
| 媒体文件 | 平台临时 URL（Meta）/ media_id（TikTok，24h 内调 download 换址）→ 下载转存 Postiz 存储，库存本地媒体引用 |
| 窗口状态/剩余时长 | 无 API，本地按 04 票规则由归档的用户动作时间推导 |
| 未读 | 本地已读水位现算：`count(入站消息.created_time > 会话已读水位)`，水位按商户工作区在会话上存一份（共享账户模型） |
| 发信人姓名/用户名 | Webhook sender id ＋回补时参与者信息（FB 姓名 / IG 用户名）；头像 `profile_pic` 需 BAUPA 单独审批，一期用首字母瓦片 |
| 标签、自动化规则 | 纯本地表 |

## Meta 同步算法（三列同构；IG-Login 仅 host/token 不同）

官方 Conversations API **没有服务端时间过滤**（无 `updated_since`/`since`）。可用参数只有 `platform`、`user_id`（按对话人定位单会话）、`fields`、`limit` 与 Graph 游标分页。列表每行带 `updated_time`（最近消息时间），这是增量比对的唯一抓手。

### 首次回补（按渠道一轮）

1. 记水位 `syncStartedAt`；逐页扫 `GET /{账号id}/conversations?platform=…&limit=100`，只取 `id,updated_time`，每页把游标存入渠道同步状态（断点续跑）。**按 `folder` 分三路分别扫**（inbox / requests / spam 各走独立游标与水位，全部拉取、不跳过 — 用户 2026-12-15 定；Instagram 侧文件夹枚举以官方为准，规格核实）。folder 是 Meta 侧概念，TikTok 无此维度（其列表不分文件夹、整表比对）。
2. 与本地比对：新增/变化的会话才进第 3 步，未变的只更新壳。
3. 对变化会话拉消息：`GET /{conversation-id}?fields=messages` 取全部 id＋时间（该边本身游标分页，只需第一页最新部分），对本地缺失的最新 ≤20 条详情用 `?ids=` 批量取详情定版采用（批量接口形态规格阶段核实，核实失败才逐条 GET）
4. 归档全部消息后按最大时间重算该会话投影行。
   - 成本 ≈ 列表页数（会话数÷100）＋ 变化会话数×（1 次取 id + 1 次详情批量）。嵌套字段展开若可用可再降一档，规格阶段以官方示例核实（04/02 票存疑项同源）。

### 增量/每日对账（同一循环，短路）

1. 全页扫 id＋updated_time，与本地逐行比对（实测确认列表倒序后，可选整页时间 ≤ 水位即提前停，见存疑）。三文件夹同样分别扫各自水位，任一路的提前停只停该路。
2. 仅对 updated_time 变化的会话重复首次流程第 3–4 步；Webhook 期间已归档的新消息靠幂等键跳过。
3. **不按"列表里没有"删除本地行**：Meta Requests 文件夹不活跃 30 天后不再返回，缺席≠删除。

### Webhook 增量（实时）

验签 → 归档（先占位会话后补绑 thread）→ 时间守卫更新投影 → 未读现算自动变化 → 窗口锚点更新 →（自动化匹配在 06 票管辖内）。`messaging_referrals` 独立事件与消息内 referral 双通道信号合并识别进线来源（同一归档路径、按消息幂等）。未知发信人需要 thread id 时，可用 `conversations?user_id=<scoped id>` 定点查 1 次绑定。

## TikTok 同步（对照，非分页）

- `POST /business/message/conversation/list/` 一次返回（近 90 天、≤100 个）；`GET /business/message/content/list/?conversation_id=` 每会话返最近 20 条**含内容**，每会话 1 次调用即完整，无 Meta 的两段式。
- 增量同样靠逐行比对（列表行带最后消息时间/内容摘要，规格阶段核字段）；缺席≠删除（90 天/100 条上限外不可见）。

## 前端读取与分页

- 内部接口：`GET /direct-messages/conversations?integrationId=&cursor=`，排序 `(lastActivityAt DESC, id DESC)`，游标为该二元组；每页建议 20–50。
- 前端用 Collaboration 同款 `useSWRInfinite`（cursor/hasMore）取数，但列表刷新按聊天产品通例（用户 2026-12-15 定向参考 IG/TK 等）：无快照冻结、无新动态计数浮条。经 SSE 信号触发拉取**变更集**（非固定第一页，见下；用户 2026-12-16 定：用 SSE 就不需要定时轮询）并按会话 id 归一化合并、按最后活动时间重新排序，该会话在列表里自动跳到顶部（与其原位置的旧副本去重消除）。续拉下一页的游标取合并后最旧一条的 `(lastActivityAt,id)` 数值元组（存值不存引用：该条若在续拉前被新消息顶走，其旧游标值仍是合法边界，被顶走的行已由变更集合并进顶部、不会在续页重复，边界之下的未变行不跳过）。滚动位置靠首行 id 锚定防跳感（合并前后记首个可见会话 id＋偏移，合并后滚回该行）；合并后若仍在底部阈值内且 hasMore 则自动续拉下一页直至哨兵离开视口。
- 抽屉打开：先读本地；本地该会话不足阈值（待定，默认 <20 条详情）才触发平台补拉最新 20 条，落库后看完整线程。线程内新消息跟聊天通例：贴着底部时实时追加跟随；往上翻历史时只在抽屉底部浮「N 条新消息」点击跳底，不拽动阅读位置（此浮条与列表无浮条是两回事）。
- 停留期刷新（2026-12-16 改定 SSE，取代原 SWR 定时轮询）：归档投影变化时服务端经 SSE 推轻量信号（syncSeq 水位＋变化会话/消息 id），经 Redis pub/sub 扇出到各 API 实例；客户端收到信号后调纯读库的**变更集接口**补拉——`GET /direct-messages/conversations/changes?integrationId=&sinceVersion=`。会话行带内部版本列（任一投影字段变化——新消息/已读水位/标签——都递增 version 与 versionUpdatedAt），接口按 `versionUpdatedAt > sinceVersion` 返回全部变化会话（带上限与续拉游标；突发变化超阈值时循环拉完，极端情况整表重置分页），客户端合并重排并推进 sinceVersion。固定拉第一页有洞：一轮内变化超过一页时，排第一页之外的变化会话在已加载深页里只剩旧副本、续拉游标也不会再带回它。连接生命周期：进私信页挂载（DM 总开关开、已登录）即连，与首屏请求并行、握手带本地水位、服务端 `ready` 后落后补拉；离开/登出/切组织断开；不全局常驻，多标签页各一条。无定时轮询：SSE 断线后指数退避重连（2026-12-16 定：1s 起、每次 ×2、封顶 30s、全抖动防重连惊群；原生 fetch + eventsource-parser 客户端、401/403 不重试、连上且补拉成功后计数清零、无限次直到登出），重连后按水位（Last-Event-ID = sinceVersion）补拉一次缺口；标签页隐藏流不断、可见时若已断开立即重连、落后补拉一次；收发/开关抽屉后可立即补拉（事件触发）。不用 WebSocket（单向场景，WS 双向与粘性会话成本用不上），SSE 每 20s 发一次心跳 comment 行保活（小于 ingress proxy-read-timeout 120s）。Gmail/X 的快照计数浮条模式不采用（那是非聊天的信息流做法）。
## 失败与限流

- Graph 游标过期 → 整轮重开（幂等重放安全）；限流错误码 → 退避至下一轮，游标检查点续跑。
- TikTok 直连受其 API 速率限制未核实项约束（07 票存疑同源），回补任务串行分页、加页间延时属规格实现细节。
- 每渠道每轮预算硬顶（待定：如最多扫 500 个会话壳、详情同步最多 N 个会话），超限部分靠后续轮次/每日对账续完；手动同步带冷却（待定 5 分钟）。

## 存疑/规格阶段核实清单

1. 会话列表是否按 `updated_time` 倒序（决定对账能否提前停页）——测试账号实测。
2. `fields=messages` 嵌套展开能否直接带消息内容（决定首次同步调用次数档位）。
3. `?ids=` 批量取消息详情的形态与上限。
4. Meta App 级 Graph 调用额度（分层）对回补总量的影响。
5. TikTok conversation/list 行字段（最后消息时间/摘要）与分页游标是否存在。

## 开源同类实现参考（2026-12-15 调研）

主流开源聊天/协作平台在「分页历史 + 实时增量」上的共性机制：历史用锚点/游标分页，增量用服务端单调水位 token，客户端归一化存储按 id 合并。

- **Zulip**：历史 `get_messages` 用 `anchor`（消息 id 或 oldest/newest/first_unread）＋`num_before/num_after` 双向取数；增量用事件队列长轮询 `get_events(queue_id,last_event_id)`，事件 id 严格递增（可不连续），客户端按事件顺序恰好处理一次并维护水位；队列过期则重新注册＋初始全量。
- **Matrix（Synapse/Element）**：`GET /sync?since=<next_batch>&timeout=…` 长轮询增量同步，不透明 stream token 即水位（官方示例把 next_batch 持久化到文件）；首次无 since 为全量快照并给 `prev_batch`，历史用 `/rooms/{id}/messages?from=prev_batch&dir=b` 游标续拉；增量响应 limited（有缺口）时用同一 messages 接口按 token 补洞；token 失效回全量。
- **Mattermost**：WebSocket `posted/post_unread` 事件实时更新；REST 历史用 `before/after=<postId>` 游标，另有 `getPostsSince(channel,time)` 服务端时间增量（上限 1000 条，官方明示可能不连续、需客户端补洞）；未读＝频道总计数 − 成员在 lastViewed 时的计数（水位差值）；列表按 chunk（recent/unread around oldest unread）组织，chunk 不含最新消息时显示新消息指示。
- **Rocket.Chat**：DDP 流式订阅（stream-room-messages / stream-notify-user）推房间与订阅变化；未读为订阅上的服务端计数器（含 last-seen 时间 ls）；历史 `rooms.history` 用时间戳游标 `next/previous`（另有 aroundId 定点跳读），并以 `lastSeen` 计算 firstUnread 与 unreadNotLoaded（未加载段的未读数单列）。
- **Discourse MessageBus**：长轮询 `POST /message-bus/:clientId/poll`，每频道一枚单调 `last_message_id` 水位（另有全局 global_id），订阅时带上次 id 拉 backlog 回放；客户端领先于服务端或频道重置时回状态消息要求重置水位；页面预加载数据里带上各频道 last id，防首屏与开轮询之间的空窗漏事件。
- **XMPP MAM（ejabberd 等）**：归档查询本身带服务端时间范围（with/start/end）加 RSM 结果集游标，是少数在列表接口层原生支持时间增量的协议（对照 Meta 无此参数）。

对本方案的印证：内部版本列＋sinceVersion 变更集＝Matrix/Zulip/Discourse 的水位 token 模型；按 id 合并排序＝各家归一化 store 的做法；水位失效/超阈值整表重置＝各家 token 失效回全量。差异仅传输层（一期短轮询读库 vs 他们长轮询/WebSocket 事件流），协议语义可直接升级。

## 待定参数（05 票定）

- 每轮预算上限、手动同步冷却、自动回补的「空/旧」判定阈值、抽屉懒拉阈值、内部列表每页条数。
