# Postiz 私信管理（Direct Message Management）

Label: wayfinder:map

> 历史决策快照。下文中的开发计划、旧字段和待确认项保留当时语境。本次发布请按[规格](spec.md)、[部署手册](deployment.md)、[权限指南](permission-requests.md)及[未验证项](manual-verification.md)执行。

## Destination

决策全部锁定、路线清晰的决策地图：终点是能据此写出可直接排期开发的私信管理规格（`spec.md`，含 coding 后提审清单 `permission-requests.md` 的结构）。本地图只做决策、不写生产代码；界面原型票产出的布局决策作为规格输入。

## Notes

- 工单位置：本仓 `.scratch/direct-message-management/`；每张票一文件于 `issues/`，`Type:`/`Status:`/`Blocked by:` 在文件头（见 `docs/agents/issue-tracker.md` 的 Wayfinding operations）。
- 领域词以仓根 `CONTEXT.md` 为准：主体为**商户／商户工作区（Organization）／商户共享账户**，不要把商户主体叫作员工或个人用户。既有 Automation 指**评论触发**自动化（关键词命中评论后公开回复＋一次性私信评论者），与首期范围外的**私信自动化**（入站私信触发欢迎语/关键词回复）是两套规则，不可混称。
- 已有证据（不要重查结论，只在票内深挖）：修订版对比表 `social-media-home/.scratch/direct-message-management/revised-chinese-2026-12-15.md`；其他产品收件箱对标同目录 `research-other-platforms-inbox-2026-12-15.md`；Postiz 代码摸底结论已在各票 Question 中引用文件位置。
- 每 session 技能：grilling 票先调 grilling＋domain-modeling；research 票由子 agent 调 research；prototype 票调 prototype（UI 分支）。
- 已定边界（用户多轮确认）：平台＝Meta 三列＋TikTok Business 同期首期；TikTok 仍是一个 channel、用户连接一次，私信与协作复用 Analytics 的 Channels 组件，过滤不适用的渠道，符合条件但需重新授权的渠道仍可选中；深度＝两向收件箱＋本地会话标签（欢迎语/关键词自动化首期不做，见「私信自动化语义（欢迎语/关键词）」票决议——商家在 Meta/TikTok 平台后台自配原生）；共享账户模型下不做个人指派；历史只承诺接入后 Webhook 捕获归档，接入前受平台上限；DM 功能用独立环境变量开关（两段式：提审前可只收 Webhook），不绑 automations 总开关；页面名「私信」路由 `/direct-messages`；同步＝Webhook 实时为主（FBR 入站三原则）＋列表 API 初始/重连/手动回补＋每日对账，窗口倒计时与超窗拦截首期自建；只用官方 API，不用浏览器自动化。
- 硬性要求：后续 coding 必须满足平台审核条件（权限与功能真实对应、演示可走通、数据处理与删除合规、窗口/限额真实拦截），且 coding 后交付 `permission-requests.md` 逐渠道告诉用户须额外申请什么、如何提交审核；另交付部署文档 `deployment.md`，列清 db push 之外的部署后额外步骤（环境变量分段、平台后台配置、重新授权、验证与回滚，参照既有 v2.26.4 deployment.md 先例），见「部署交付文档（deployment runbook）结构与部署后额外步骤」票。
- 环境边界（硬约束）：`fbr-env-project` 只许改文件/提交，禁止 apply 到线上环境（不执行 kubectl apply/rollout、不应用真实环境密钥，首次应用由用户执行）；Postiz 只在本地环境测试并以本地测试作代码验收，真实平台联调另附手动验证文档、不影响代码验收结论。
- 复用原则（用户 2026-12-15 定）：真实实现时尽量复用 Postiz 现有组件，不新造平行组件。原型里的 mock 以现成件替换：Analytics、Collaboration 和私信页共用 `ui/channels.tsx` 的 Channels 组件与折叠设置；平台图标用 `PlatformIcon`、渠道图片用 `ImageWithFallback`、图标用 `ui/icons`；主按钮用 `Button`（react-shared form）；加载/错误/空态用 Collaboration 的 `ListState`/`ReconnectChannel`；渠道数据走既有 `useIntegrationList` 与 SWR/useFetch 模式。唯一无现成件的是详情右滑抽屉（Postiz 只有居中 modal 与移动端 BottomSheet），它须为新增组件，但外观 token（遮罩 `bg-popup`、标题栏、关闭图标）与 BottomSheet 对齐。

## Decisions so far

- [Meta 消息权限提审要求与演示标准](issues/02-meta-messaging-app-review.md)：三列权限与代码分列完全对齐，提审成败在完整真人旅程录屏；逐条 Advanced Access＋Business Verification，头像另需 BAUPA，human_agent 仅人工（且为可选能力：可能未申请获批，实例级环境变量 `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED` 主开关默认关、批准后才开＋渠道能力位门控，未开通渠道超窗只读，记于 08 票 Comments），删除回调与年度 Checkup 必备。
- [媒体与附件契约（各平台收发能力细则）](issues/07-media-attachment-contract.md)：Meta 全类型可收发（图 8MB、其余 25MB）；TikTok 仅图文可发且图片须按会话查能力、入站媒体 24 小时内换址落盘，平台临时 ID/URL 均会过期。
- [窗口状态机精确规则（Meta 与 TikTok）](issues/04-window-state-machine.md)：Meta 按动作滑动 24h（广告首条起最长 7 天，human_agent 禁自动化）；TikTok 三段配额的两份官方文档口径有冲突，首期按《会话与消息数据模型》已确认的保守规则，每周期最多发送 10 条。
- [TikTok Business Messaging 准入核实与申请路径](issues/01-tiktok-business-messaging-access.md)：现有应用与 token 流程可复用无需新应用，但须先过 DSPR（美国另加 USDSR）拿到私信 scope 再让用户重新授权；账号以 has_advanced_access/VBA 判定，EEA 系注册账号尚不可用。
- [私信收件箱界面原型](issues/03-dm-inbox-ui-prototype.md)采用左侧渠道、右侧会话列表和聊天抽屉。保留 `Unread only`、搜索和标签，Meta 另支持文件夹切换。可确定主页地址时，点击抽屉内用户名会在新标签页打开。模板默认隐藏，启用后仅支持有发送权限的 Meta 渠道。最新行为见[规格](spec.md)与[手动验证](manual-verification.md)。
- 前端实时刷新改定 SSE（2026-12-16，用户定：用 SSE 就不需要轮询；细节在 05 票 Comments 与两份 research）：归档变化经 Redis pub/sub 实例级扇出 SSE 信号（syncSeq＋变化 id），客户端按水位补拉 changes 合并；无定时轮询，断线指数退避重连（1s 起 ×2 封顶 30s＋全抖动）后按水位补拉缺口；心跳 20s（< ingress 120s）；进私信页挂载即连、离开/登出/切组织断开；后端 NestJS 原生 `@Sse()`、前端原生 fetch＋`eventsource-parser`；Redis 只当叫醒铃（pub/sub 发后即忘、丢信号靠重连补拉兜底），不用 WebSocket。
- 权限差额（对照现有代码，记于「提审交付标准」票 08 Comments）：Meta 三组消息权限已在代码 `optionalScopes`＋两段式开关内、要做的功能（快拍回复/经典模板/主页入口）不新增 scope，新申请仅指三组权限的 Advanced Access 提审本身；TikTok 消息权限现已内置，完整模式连接时一并申请。实际准入和实授权限见[权限手册](permission-requests.md)。
- [提审交付标准与提审清单文档结构](issues/08-review-ready-coding-and-handoff.md)：完整 `permission-requests.md` 已写出（逐渠道增量表＋英文 Notes 粘贴稿＋录屏分镜＋门户前置＋Data Handling 要点＋驳回规避，附加功能章与 TikTok 双轨尽量详细，用户自行提交）；Human Agent/BAUPA 完整准备、看情况提交未批不阻断，其余三项 Message Tags 一期不提审；TikTok 美/非美双轨一章（DSPR 主线＋US 增补 USDSR/Addendum/受限自评）；DM 环境变量四名与前端双标志位在本票定版；验收口径按环境边界（本地测试作代码验收、真实联调另附手动文档不影响结论），验收清单细节移交规格阶段。
- [会话与消息数据模型（本地自建层）](issues/05-conversation-message-data-model.md)：本地模型定版——会话随渠道行生灭（解绑全删一套删除逻辑、重授权同行保留）、消息幂等归档含状态与唯一键、附件子表双过期终态、窗口只存事实读时现算、渠道同步态按文件夹＋`syncSeq` 一物三用、同步参数默认值；术语已入 `CONTEXT.md`，字段清单在票内 Answer。
- [私信自动化语义（欢迎语/关键词）](issues/06-dm-automation-semantics.md)：首期不做同款自动化功能——不建自建欢迎语/关键词规则与分表、不做 TikTok 原生配置卡，商家在 Meta/TikTok 后台自配原生与我方互不干预；平台强制项与主流语义核查留 research 资产供二期立项。
- [部署交付文档（deployment runbook）结构与部署后额外步骤](issues/09-deployment-runbook.md)：`deployment.md` 本体已写出（用户改定直接写、比照提审票先例）——db push 结论先行待排练定稿、四名环境变量两段式序列写实、平台步骤交叉引用 `permission-requests.md` 不重复申请、执行人逐项标注＋`fbr-env-project` 三态分开、真实冒烟归手动验证不阻塞验收；读取时机、schema 分类终表、Temporal 流名与日志标记等标【必实测／规格阶段核实】，coding 后按增补清单回填。
- [Facebook 主页的 Messenger 入口配置与按钮回传](issues/10-page-messenger-entry-scope.md)：收件箱展示平台实际投递的入口与人工模板按钮回传，仅合格动作更新回复窗口，不触发自动回复。
- [TikTok 私信准入现状与下一轮申请](issues/11-tiktok-application-status.md)：核对指南文档已交付（`tiktok-application-status-check-guide.md`），门户与邮件状态未核实、不推定为未申请或已获批，实际申请顺序待提交阶段按指南回填后判定；不阻塞收件箱本地开发与验收。

## Not yet specified

暂无。

## Out of scope

- AI 自动回复/建议托管：厂商 AI 产品对第三方托管商家设限且需额外系统，另立项。
- 个人会话指派：需员工个人身份体系（当前为商户共享账户），另立项。
- 主动向陌生用户发私信、群聊、无限制群发：官方 API 不支持。
- 浏览器自动化兜底（含 sau 浏览器渠道的私信）：本工作只用官方 API。
- TikTok Developer 实时私信：官方无此 API（仅 Data Portability 导出）。
- 接入前全历史回填承诺：受平台最近 20 条/90 天上限约束。
- Meta/TikTok 之外渠道的私信：不在首期平台范围内。
- Postiz 自建私信自动化（欢迎语/关键词）与 TikTok 原生配置卡：首期不做，商家在平台后台自配原生；二期若立项须新开工作（语义核查资产见「私信自动化语义（欢迎语/关键词）」票）。
- [Facebook 主页的 Messenger 入口配置与按钮回传](issues/10-page-messenger-entry-scope.md)中的入口设置由商户在 Meta 管理，首期不在 Postiz 查看、编辑或同步，以免覆盖商户已有配置。
