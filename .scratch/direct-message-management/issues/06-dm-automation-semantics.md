# 06: 私信自动化语义（欢迎语/关键词）

Type: grilling
Label: wayfinder:grilling
Status: resolved
Blocked by: 04, 05

## Question

C 档里的私信自动化具体定版（与现有评论自动化分开讨论）：

1. 触发器：欢迎语的触发点（首次入站会话？每通新会话一次？重复触发规则）、关键词匹配模式（exact/contains/word 对齐现有评论自动化的匹配实现还是另定）、排除词；
2. 平台差异处理：TikTok 原生自动消息四类型中哪些纳入 API 配置面（WELCOME_MESSAGE、SUGGESTED_QUESTION、CHAT_PROMPT、FOLLOW_WELCOME；注意产品层有、API 无配置端点的 Keyword reply 只能 Webhook 自建）；Meta 侧欢迎/关键词全为自建，同一套规则模型如何表达两边差异；
3. 多规则与人工并存：欢迎语与关键词同命中、自动化发送中人工同时回复时的优先级与防重发；一条会话的自动回复次数上限；
4. 合规闸门：窗口状态检查（标准窗内才自动发，human_agent 标签禁用自动化）、STOP 退订的适用范围（沿用 `AutomationOptOut` 语义）、静默期/零余量时跳过并记日志；
5. 配置粒度：按商户工作区、按渠道、还是按会话；启停与生效范围、内容模板的编辑来源。

产出：规则模型与触发/优先级表、平台差异矩阵，及界面原型相关的配置面需求清单（供原型票吸收或二期补画）。

## Comments

- 2026-12-16 TikTok 原生自动消息事实核查（子 agent 按 research 方法查官方 v1.3，详见 [`../research/tiktok-native-auto-messages.md`](../research/tiktok-native-auto-messages.md)）：API 六端点单条/单类型粒度，四类均可 API 配（WELCOME 纯文本 ≤250 字不可删；SUGGESTED 问答至多 3 条、点选才发答案；CHAT_PROMPT 点按生成用户侧入站问题、不产生商家发送；FOLLOW_WELCOME 关注触发、无 follow webhook 不可自建、至多 1 条 ≤500 字）。Keyword reply 产品层有（精确命中、≤40/500 字）而 API 无配置端点，但其发送可由 `auto_message_type=AUTO_REPLY` 事后观测。原生自动消息是否计入三段配额官方未明示（存疑）；WELCOME 与自建同开必双发，确定性防双发只能整类关原生；`im_auto_message_config_update` 可对账 WELCOME/SUGGESTED/CHAT_PROMPT 三类配置，FOLLOW_WELCOME 与关键词配置无通知通道。
- 2026-12-16 Q7 澄清（回答用户问「需要配置吗/原型做过吗/放哪」）：原型票阶段已在配置页画过 TikTok 原生自动消息区——组件 `DmAutomationConfigPage`（`apps/frontend/src/components/direct-messages-prototype/dm.prototype.tsx`）在并入 Automations 页的「私信触发」覆盖层内，TikTok 平台选中时、自建规则列表下方有一张「TikTok 原生自动消息（平台侧配置）」卡，四类型开关（WELCOME_MESSAGE/SUGGESTED_QUESTION/CHAT_PROMPT/FOLLOW_WELCOME）＋防双发提示文案，开关是本地 `nativeOn` mock 状态、无内容编辑面。正式实现位置已定为 Automations 页「私信触发」页签（原型覆盖层只是模拟该页）。本票 Q7/Q8 原推荐「不开放原生配置面」会收掉这张已画的卡，与原型冲突，故修订待定：卡位保留，定卡内深度三选一——只读状态＋警告、状态＋启停开关（调 `status/update`、不编辑内容）、开关＋内容编辑（未画原型、范围最大）。
- 2026-12-16 基于平台要求与主流做法修订待答清单（用户要求「基于这个再来问」后重新出题，Q1–Q9）：平台强制项——TikTok 禁商家先发（欢迎语只能首条入站后）、Meta 窗外禁用 `HUMAN_AGENT` 自动化与 Message Tags 自动化、Meta 自动体验披露义务（对话开头/长时间中断/人机交接时披露机器人身份）；主流共识——欢迎语新会话首条、单条入站按优先级只执行一条规则、人工接管后自动化让行（发送前复检）、规则按渠道/账号维度配置、DM 自动回复为确定性单条文案（ManyChat/Intercom 类流程形态，非随机变体）、退订 STOP 全域拦截自动化。修订点：Q6 由「文本变体随机挑一条」改为「单条确定性文案」（主流做法＋披露句一致性；评论侧变体行为不变，两侧刻意不同）；Q1 欢迎语模板预置自动化披露句。最终以用户对修订清单的答复为准。
- 2026-12-16 主流产品惯例核查回（详见 [`../research/mainstream-dm-automation-practices.md`](../research/mainstream-dm-automation-practices.md)）：基本验证修订版——欢迎语仅一次（ManyChat/Business Suite/Sprout 一致，无静默重发记载）、单条入站按序只执行一条（ManyChat 列表序、Business Suite 预设优先、Intercom 客户面首命中）、人工接管让行（ManyChat 人工回复即暂停 30 分钟且期间关键词不触发、Intercom 队友动作中断客户面 workflow）、内容为确定性单条/流程而非逐条随机变体（Randomizer 是分流且默认同一联系人固定）、STOP 系统词退订仅 ManyChat 有官方语义（Start 再订阅）、原生与自建双发须关原生（Sprout 官方指引原文）。两处差异待用户裁定：Q3 主流用手动列表拖拽序（我方推荐创建时间倒序代偿）；Q4 主流 ManyChat 为人工介入后暂停窗口 30 分钟（我方原推荐只跳过已入队本条、不设暂停窗），修订建议改为「跳过本条＋该会话自动化暂停 30 分钟，窗口后下条入站重新评估」。平台硬要求一路核查尚在进行。
- 2026-12-16 平台硬要求核查回（详见 [`../research/platform-automation-requirements.md`](../research/platform-automation-requirements.md)）：不推翻 Q1–Q9 任一推荐；强化项——两平台均禁止商家先发（欢迎只能挂入站后，Meta App Review 清单明示须在 Get Started postback 时发欢迎语，自建欢迎经 Send API 是官方主路径、无必须用原生内容的要求）；Meta 窗内 RESPONSE-only、窗外通道封闭集合、`human_agent` 人工限定（含 Allowed usage 原文）、IG 产品必须有人工升级路径（我方收件箱即此路径，验证 Q4 人工让行）；披露义务三时点（开头/显著间隔后/人工转自动，Meta-only，TikTok 文档未见披露与 STOP 义务，我方披露句与 STOP 均为产品自定）；Developer Policies §5.2.b 要求即时尊重 opt-out 且平台不代收（无官方 STOP 词表）；限流须排队节流（Meta 300 calls/s/Page、200×Engaged Users 滚动、高量熔断、反垃圾禁高频 bot；TikTok 端点 10 QPS、三段配额计数口径沿 04 票存疑）；Meta bot 30 秒响应义务（执行时延预算，是否做默认回复留闸门轮定）；TikTok 原生开关须区分 audit_status 与 operation_status（创建≠生效、审核期冻结）。闸门轮新增平台强制项：超窗禁发普通自动回复、执行 <30s、长间隔/人工转自动时披露、高频熔断。
- 2026-12-16 合并全量待答清单重新出题（Q1–Q14，待用户确认）：Q1 欢迎语触发＋披露句预置、Q2 关键词匹配器复用、Q3 单发欢迎优先＋创建时间倒序、Q4 人工让行＋会话暂停 30 分钟、Q5 单渠道粒度、Q6 单条确定性文案、Q7 TikTok 原生卡 A 档（状态＋三类开关、原生欢迎抑制自建欢迎）、Q8 原生关键词双发告知、Q9 统一自建模型、Q10 同规则同会话 24h 冷却且不移植评论侧 30 天 5 次全域上限、Q11 准入＋执行双检闸门（超窗/零配额/STOP/暂停/冷却跳过留痕不重试、执行 <30s、无命中不发默认回复）、Q12 欢迎语资格待发送状态（发送成功才消耗、人工出站消耗、退订冻结、原生抑制与闸门跳过不消耗）、Q13 STOP 仅 exact stop 无再订阅、Q14 披露三时点仅预置模板不自动插句。平台与主流证据见 research/platform-automation-requirements.md 与 research/mainstream-dm-automation-practices.md。
- 2026-12-16 用户问「商家平台能配置吗」澄清：能，且两边都有原生配置面——TikTok 商家在 App/Business Center 配欢迎语、关键词回复（精确命中）、推荐问题、开场提示、关注欢迎（API 侧四类可查状态/开关、关键词无 API）；Meta 商家在 Business Suite 配 Instant Reply（首次问候）、Away、FAQ 问答、自定义关键词自动化（≤5 词/条、大小写敏感精确匹配）、主页 Greeting/Get Started。平台原生与我方自建是两套独立系统、无同步、双开双发（Sprout 官方指引）。差异：TikTok 原生状态我方 API 可查可开关（Q7 卡），Meta 原生自动化配置第三方 API 未见可读/可关入口，只能引导商家在 Business Suite 自行关闭。原 Q9「Meta 全自建」表述须修正为「我方规则全自建；Meta 原生自动化与我方并存时须告知商家二选一、无状态快照可抑制」，Meta 渠道配置页加同款共存警告（仅文案引导、无开关）待用户确认。
- 2026-12-16 用户定：Meta 原生共存警告暂不做——Meta 渠道配置页不加共存警告、不做抑制或状态提示，双发风险首期由商家自选承担（我方不提示）；TikTok 侧 Q7 原生卡（含警告/开关）与 Q8 关键词告知不受影响，Postiz 自建私信自动化（Q1–Q14）照常定版。Q9 表述仍按修正版（两套并存、无同步）。
- 2026-12-16 用户澄清更正（取代上一条口径）：「暂不做这个功能」指商家平台同款的欢迎语/关键词自动化功能本身——Postiz 首期不做自建私信自动化。上一条「自建私信自动化照常定版」作废。待确认边界：不做自建欢迎语/关键词规则、也不做 TikTok 原生配置卡（Q7/Q8 取消），商家直接在 Meta Business Suite / TikTok 后台自配原生自动化；收件箱、人工回复、会话标签、人工模板发送不受影响；评论触发自动化（含其 STOP 退订语义）为既有功能不动；05 票预定的私信自动化分表在规格阶段撤下不建；本票 Q1–Q14 不再逐题定版，已核实平台/主流语义留作 research 资产（二期立项用）。

## Answer

2026-12-16 用户确认决议：**首期不做与商家平台同款的欢迎语/关键词自动化功能**，本票 Q1–Q14 清单不再逐题定版。

- **不做面**：Postiz 不建自建欢迎语/关键词规则，不做 TikTok 原生自动消息配置卡（开关/状态/内容编辑均不进首期），不做 Meta 原生共存警告/抑制。商家在 Meta Business Suite（Instant Reply、FAQ、自定义关键词自动化）/ TikTok Business Center（欢迎语、关键词回复、推荐问题、开场提示、关注欢迎）自行配置原生自动化，与 Postiz 互不干预；因我方不再发送自动化消息，双发协调（双开抑制、原生状态快照）首期无适用面。
- **照常面**：两向收件箱、人工回复（含窗口拦截、`human_agent` 人工通道）、会话标签、人工模板发送照常；平台原生自动消息照常经 Webhook 归档显示（TikTok 回显带 `AUTO_REPLY` 等来源标记，规格阶段按回显字段落实来源展示）。评论触发自动化为既有功能不动，其私信动作与共享 `AutomationOptOut`/STOP 语义按 05 票定版不变（DM 入站 STOP 仍写共享退订表、只拦自动发送）。
- **被覆盖的既定项（规格阶段撤下）**：05 票预定的私信自动化独立分表（规则＋运行记录）、Automations 页「私信触发」页签配置面首期不建；消息来源枚举首期只产生人工/评论自动化两类。05 其余定版（会话/消息/附件/窗口事实/同步/删除/保留）不变。术语「私信自动化」保留在 CONTEXT.md 供二期使用，首期无对应功能面。
- **对下游的影响**：08 票提审演示以收件箱人工收发闭环为准，02 研究中的欢迎/关键词自动化录屏分镜首期删除；09 票部署文档中 DM 自动化分段开关与规则表相关项首期不适用（两段式第二段只含人工发送）。
- **留档资产**：平台强制项（双向禁先发、Meta 窗内 RESPONSE-only 与披露三时点、退订自理、限流排队、30 秒时延、IG 人工升级路径；TikTok 配额/10 QPS/原生审核状态机）存 [`../research/platform-automation-requirements.md`](../research/platform-automation-requirements.md)；TikTok 原生四类型与关键词 API 缺口存 [`../research/tiktok-native-auto-messages.md`](../research/tiktok-native-auto-messages.md)；主流产品语义存 [`../research/mainstream-dm-automation-practices.md`](../research/mainstream-dm-automation-practices.md)。二期立项（自建或原生配置面）直接引用，不重查结论。
