# 03: 私信收件箱界面原型

Type: prototype
Label: wayfinder:prototype
Status: resolved
Blocked by:

## Question

「私信」页面应该长什么样、怎么操作？用 UI 分支原型回答：同一路由上做三版结构上截然不同的布局（例如三栏：渠道/会话列表＋会话详情＋资料栏；聚焦式单栏会话视图；列表为主、回复抽屉式），浮动底栏通过 `?variant=` 切换（←/→ 方向键可切换，输入框聚焦时不拦截），用户翻看后选一版或混搭（取 A 的头部＋C 的详情区之类）。

原型须覆盖的界面状态（假数据即可，不接真实 API、不落库）：

- 渠道过滤：只列可用渠道（Meta 已授消息权限、TikTok 合格账号），并有「暂无可用渠道」的引导态；
- 会话列表：未读、最后消息、渠道标识、窗口状态角标；
- 会话详情：消息气泡（文本/图片/视频/音频/模板卡、引用回复、接收到的 reaction 显示）、回复输入框；
- 窗口提示：Meta 剩余倒计时与超窗禁用态、人工回复的 human_agent 入口；TikTok 三段阶段与剩余条数、零余量禁用态；
- 标签：会话标签的添加/筛选入口；
- 私信自动化入口：欢迎语/关键词规则的设置面在版式中的位置（可只画入口与列表骨架）。

落点：Postiz 前端现有 app 布局内新建显然的原型路由（遵循现有路由约定、目录名含 prototype），沿用组件库与色彩规范（先看 `apps/frontend/src/app/colors.scss` 与既有组件）。本票为 HITL：由用户在浏览器里翻版并给出拼搭结论，结论回写 Answer 后关闭，胜出版本折进后续规格。

## Comments

- 2026-12-15（claimed 后原型已建成，待用户翻版裁决，本票保持 `claimed` 不关闭）：路由 `/direct-messages-prototype`（`(site)` 布局内），组件在 `apps/frontend/src/components/direct-messages-prototype/`。三版：A 三栏收件箱（渠道＋会话列表｜会话详情｜资料/标签/自动化右栏）、B 聚焦单栏（渠道药丸＋会话选择堆叠在上方、线程占满下方，标签与自动化收进线程头卡片）、C 列表为主＋回复抽屉（全量表格行、搜索、自动化折叠面板，抽屉默认打开可关闭）。浮动底栏 `?variant=A|B|C` 切换（←/→ 方向键，输入框聚焦时不拦截；生产构建隐藏），另带原型开关「无可用渠道」预览引导态。假数据 4 渠道（仅已授消息权限者）× 7 会话，覆盖：Meta 标准窗/广告窗/超窗 human_agent、TikTok 初始窗（3/10）/活跃窗/静默零额度禁用、图片/视频/音频/模板卡/分享帖子气泡、引用回复、接收到的 reaction、TikTok 图片能力不可用时禁用发图及其无视频/音频发送端点禁用态、会话标签添加（A 右栏/B 线程头/C 抽屉头，三版入口位置不同）、私信自动化入口三处不同落点。发送为内存假发送（不接 API、不落库）。验证：`typecheck:frontend` 通过、新增文件 ESLint 无报错、dev 编译该路由 HTTP 200。待用户在浏览器翻版后给出拼搭结论（选一版或如「取 A 头部＋C 详情区」），再回写 Answer 关闭并更新地图 Decisions so far。
- 2026-12-15 追加：初版路由放在 `(site)` 布局内，用户打开见空白——`(site)` 的 LayoutComponent 须先拉 `/user/self`，后端未起（单独起后端又因 Temporal 7233 未运行在 3101 端口初始化失败）时长期返回空。已把原型路由移到 `(app)/direct-messages-prototype`（仍用 `(app)` 全局样式与主题变量，仅绕开 `(site)` 登录态拉取），页面外层包 `h-[100dvh]`。验证：三版 URL 均 HTTP 200，SSR HTML 已含会话假数据，无需后端即可翻版。该取舍不影响版式裁决，只是看不到真实边栏。
- 2026-12-15 用户反馈「应该有列表页和详情页两页」后已改造（仍 `claimed` 待裁决）：由单页主从布局改为两页路由——列表页 `/direct-messages-prototype`、详情页 `/direct-messages-prototype/[id]`（点会话行跳转、详情页「← 返回列表」），`?variant=` 两页保留。A 详情页保留右栏（标签/窗口/自动化），B 详情页窄栏单列，C 由抽屉改为整页详情。假发送与标签改走内存 store（`dm.prototype.store.ts`），两页跳转不丢、硬刷新重置。验证：typecheck 通过、ESLint 无报错、列表页 A/B/C 与详情页 mia(A)/ajie(B)/lena(C) 及无效 id 兜底页均 HTTP 200。
- 2026-12-15 用户截图反馈 A 版渠道栏标题看不清（渠道名近白字白底）、样式应参考 Postiz 现有实现后已修：根容器补 `text-newTextColor`（同 LayoutComponent 主文字色来源，浅/深主题自适配），A 版渠道栏照 Automations 平台栏重排（260px、`p-[20px]`、36px 平台图标圆角、主行渠道名、副行平台类型＋会话数，未选中行 opacity-60 悬停复原），原副行的长准入文案收进 title 与底部说明。验证：typecheck 通过、ESLint 无报错、A 列表/详情页 HTTP 200。
- 2026-12-15 用户指认 Postiz 现有 Launches「Channels」面板后，A 版渠道栏已按该面板（launches.component.tsx 侧栏：标题＋折叠箭头、Add Channel 按钮行、渠道行头像瓦片＋平台角标＋名称＋竖点菜单、可折叠 100px）复刻，按钮为视觉 mock；紫色 Create Post 无私信对应动作未抄。
- 2026-12-15 用户定案「详情页用 modal」并要求看 Postiz 有无类似实现：Postiz 无右滑抽屉详情组件，现有标准件是 `useModals/openModal`（layout/new-modal.tsx，MantineWrapper 挂载 ModalManager；居中卡片、标题＋X、点遮罩/Esc 关闭，自动化编辑器等均用此）。已改为列表页唯一路由 `/direct-messages-prototype`，点会话弹 modal（A 宽 1080 / B 760 / C 960、高度 82dvh，标题栏为会话头），删除刚加的 `[id]` 详情页路由；因原型绕开 `(site)` 的 MantineWrapper，根组件自行挂 `ModalManagerInner`（正式页在 `(site)` 内勿重复挂），详情经 Bridge 订阅内存 store 保证假发送即时回显。验证：typecheck 通过、ESLint exit 0、三版列表页 HTTP 200；本票仍 `claimed` 待用户翻版裁决。
- 2026-12-15 用户看过居中 modal 后明确「需要这种右滑抽屉的」（其 Admin Portal 截图：遮罩压暗列表、右侧全高面板滑入、标题栏＋X）。已弃居中 modal 改右滑抽屉：Postiz 仓库无右抽屉组件（标准件只有居中 useModals modal 与移动端 BottomSheet），故抽屉外壳为原型本地实现复刻截图形态——`fixed inset-0` 半透明遮罩点击关闭、右侧全高面板 `translate-x` 滑入动画、顶部会话头＋X、Esc 关闭，宽度 A 880 / B 560 / C 720（`max-w-[94vw]`），内容仍为三版各自详情布局；切换版本自动收起抽屉。验证：typecheck 通过、ESLint exit 0、三版列表页 HTTP 200。
- 2026-12-15 用户指认应按 Collaboration 页 Channels 栏（单渠道选中、紫色左条、无添加按钮/无「全部渠道」/无计数菜单）后已改：A 版渠道栏按 collaboration.page.tsx 的 Channels 组件原样复刻（标题「渠道」＋折叠箭头、260/100px、36px 头像瓦片＋平台角标、未选中半透明）；渠道模型由「全部渠道聚合」改为单选渠道（默认第一个可用渠道），B 的渠道药丸与 C 的工具栏药丸同步去掉「全部」与计数，列表行去掉多余渠道徽标，C 表格去掉渠道列。验证：typecheck 通过、ESLint exit 0、三版列表页 HTTP 200 且 SSR 无「全部渠道」字样。
- 2026-12-15 用户纠正「Collaboration 是左右的」后，A 版页面骨架改为 CollaborationPage 同款：去掉页内 PageHeader 横幅，relative 全高容器＋absolute inset 左右布局（左 Channels 全高栏、右内容区 flex-1 全高滚动 p-5、顶部标签筛选行带底边），页面标题在真实应用由站点顶栏承载。验证：typecheck 通过、ESLint exit 0、A 页 HTTP 200。
- 2026-12-15 用户窄窗截图指正「这不还是上下吗」：Postiz 的 `mobile:` 断点（≤1025px）会把 Collaboration 式左右布局堆叠为上下（其真机亦然），用户当前预览窗宽正落在该区间。已把原型 A 版改为窄宽也保持左右（去掉 wrapper 的 mobile:flex-col 与栏的 mobile 全宽/底边、恢复标题行），仅原型方便窄窗判看；真实实现仍沿用 Collaboration 的移动堆叠断点并写入规格。验证：ESLint exit 0、A 页 HTTP 200（纯 className 调整，未重跑全量 typecheck）。
- 2026-12-15 用户定复用原则「真实实现时应该尽量复用 postiz 原有的组件」，已写入地图 Notes。原型里手写 mock 与现成件的替换映射（供规格票引用，不在原型里逐一替换）：渠道栏/左右骨架 → 抽取 Collaboration 的 Channels 组件与 ListState；PlatformIcon/ImageWithFallback/ui-icons → 已在用；主按钮 → `Button`；自动化启停 → `Slider`；规则编辑 → `useModals`＋AutomationModal 模式；渠道数据 → `useIntegrationList`。详情右滑抽屉无现成组件（仅居中 modal 与移动 BottomSheet），须新增但对齐其遮罩/标题栏 token。本票仍 `claimed`，等用户对三版骨架/抽屉给最终裁决。
- 2026-12-15 用户要求 A 版列表顶部加搜索并问过滤条件建议，已落地一期筛选集：关键词（发信人/用户名/消息内容，当前渠道内）、窗口状态（窗内可回复/已超窗仅人工/无发送额度）、仅未读开关、既有标签 chips，另加结果计数与空筛选清除入口，切换渠道时筛选重置。时间范围、来源（广告/评论转私信）、消息类型建议二期。验证：ESLint exit 0、A 页 HTTP 200。
- 2026-12-15 用户裁定去掉手动同步按钮与窗口状态筛选：A 版工具条现只剩关键词搜索、仅未读、结果计数与标签行。窗口状态仍保留在每行角标与抽屉内提示（04 票规则），只不做筛选维度。
- 2026-12-15 列表刷新策略定向：用户要求参考 IG/TK 等聊天产品通例，不用快照冻结＋新动态计数方案。定版为聊天通例：列表轮询重拉第一页、按 id 归一化合并去重自动跳顶、滚动首行 id 锚定；线程内贴底跟随、翻历史时才用「N 条新消息」浮条。已同步写入 research/05-list-sync-plan.md 前端读取与分页一节。
- 2026-12-15 用户追问「变化超出第一页怎么办」指出固定第一页轮询的漏更新洞（深页旧副本、续拉游标不再带回）；方案修正为变更集轮询（会话行内部版本列＋`changes?sinceVersion=` 增量拉取、合并重排），已写入 05-list-sync-plan.md。
- 2026-12-15 用户要求角标分层显示：列表行只显示状态类型（Meta 标准窗与广告窗合并为「可回复」，不带剩余时间；TikTok 各段同理简写），剩余时间与精确窗口类型只在抽屉详情（角标详细档＋发送区横幅）体现；窗口角标与渠道徽标均接 Postiz react-tooltip（原型根部自挂 ToolTip，正式页由站点布局挂载）。未读徽标超过 99 显示 99+。
- 2026-12-15 窗口角标最终简化（用户连续裁定）：列表行不显示任何窗口状态（Meta 标准/广告/已超窗与 TikTok 三段都不挂角标），窗口类型、剩余时间/条数与发送限制只在抽屉详情体现；列表工具条同时去掉结果计数与手动同步，保留搜索、仅未读与标签筛选。
- 2026-12-15 标签位置定版（用户裁定显示在抽屉头部）：会话标签统一显示在抽屉头（名字行下方，含添加编辑），三版详情体内的原标签区块全部移除避免重复（A 右栏只留会话信息/自动化，B 卡片只留自动化展开，C 顶部行只留状态与来源）。
- 2026-12-15 私信自动化配置位置定版（用户裁定）：规则配置在独立页面（按渠道维度，与评论 Automations 页平级）、不在会话详情；详情里不显示自动化面板，只保留气泡上的「私信自动化·规则名」标记。原型入口放在列表工具条「私信自动化」按钮，点开为配置页覆盖层，正式实现为独立路由页。A 右栏「会话信息」整块已按用户要求删除。
- 2026-12-15 附件交互按主流聊天 Web 通例落地（用户要求）：图片点开全屏查看器（同会话图片/视频可左右键切换、计数、下载、Esc/点遮罩关闭）；视频点开查看器内播放/暂停占位；音频气泡内点播（播放状态＋波形进度填充＋秒数）；分享帖子卡片与查看器均有下载入口（原型下载为占位文件真实下载）。发送框附件改为单个「+」直达统一选择器（Meta 图片/视频/文件按类型校验、TikTok 仅图片，限制走 tooltip）；详情消息区接入通用反向滚动组件 DmReverseScroller（上拉加载更早消息）与通用 ThreadMessages（含画廊状态），后者已抽为共用件供正式实现复用。保留策略改定：文件与文本都长期保留、不自动过期，Web 内直接预览（覆盖此前的 30 天文件保留版）。验证：typecheck 通过、ESLint exit 0、三版 HTTP 200。
- 2026-12-15 存储隔离定版（用户裁定）：收发两侧的 DM 附件都只进自有存储的 DM 子目录（与既有媒体同父目录、内加子目录，如 Azure `{merchantId}/dm/{conversationId}/…`），发送附件与发帖媒体库脱钩——发送框直接上传进 DM 区，不从媒体库选素材、不引用库文件；入站附件必须下载转存（平台链接会过期），详见 research/dm-overall-approach.md。
- 2026-12-15 私信自动化配置入口最终定版（用户裁定）：并入现有 Automations 页管理（同页分评论触发/私信触发两类，平台栏共用，规则模型仍分开），不再单设配置页；会话详情完全不显示自动化 UI。原型配置覆盖层已按 Automations 页骨架重做（平台栏＋状态页签＋规则行带启停开关/统计），入口为 A 选中渠道行齿轮、B/C 工具条按钮，均打开同一覆盖层并带渠道上下文。验证：typecheck 通过、ESLint exit 0、三版 HTTP 200（dev server 曾被 Next 安全升级提示拦停，重启后恢复）。
- 2026-12-15 大图缩放改为第三方组件（用户破例许可，不改 AGENTS.md）：引入 `react-zoom-pan-pinch`（根 package.json `^4.4.0`）替换手写双击缩放/拖拽，交互含双击焦点缩放、拖拽平移、滚轮/双指缩放，切换媒体自动重置；视频打开方式对齐 IG 改为点气泡直达全屏查看器（内联展开一步已删，播放器本体仍为共用 PrototypeVideoPlayer：拖拽 seek/倍速/画中画）。安装时 pnpm 顺带把 next 解析到 16.4.6，与 overrides 一致；安装后旧 dev 进程出现 Sentry instrumentation 注册错位（500），重启 dev server 恢复。
- 2026-12-15 按用户要求，列表与详情的进场状态改用现成通用件：Collaboration 的 `ListState`（加载中 Spinner/失败重试/断连引导）。原型切换条新增状态模拟（正常→加载中→失败循环）：列表整页替换为 ListState，抽屉 body 同样替换（保留抽屉头），重试按钮回到正常态；无可用渠道空态沿用引导式空态（同 Automations 页的连接渠道空态形态）。已验证 ListState 在独立原型路由可正常渲染（临时默认加载态 SSR 200 后切回正常）。
- 2026-12-15 详情上拉加载已做成通用组件 `DmReverseScroller`（dm.prototype.shared.tsx）：初始贴底、滚到顶部阈值触发 onLoadOlder、以布局效应按新增高度补偿 scrollTop 保持阅读位置；A/B/C 三版详情的消息区统一接入（DetailProps 新增 hasOlder/onLoadOlder，由 Bridge 对接 store.loadOlder 假数据：每会话预置一页「更早」消息再无更多）。验证：typecheck 通过、ESLint exit 0、三版 HTTP 200。正式实现时该组件的取数换成真实游标分页（anchor=最旧已加载消息）即可，组件接口不变。

## Answer

2026-12-15 用户裁决：以 A 版（三栏收件箱）为基线定版，B/C 版废弃（代码保留在 `dm` 分支工作区至折进规格时清理）。定版要点：

- 页面骨架：Collaboration 同款左右结构——左渠道栏（单选渠道、折叠 260/100px、头像瓦片＋平台角标；仅选中行右侧齿轮图标进该渠道私信自动化配置）＋右会话列表全高滚动；页内无标题横幅（站点顶栏承载标题）。原型为方便窄窗判看保持左右，正式实现沿用协作页移动堆叠断点（已记录在案）。
- 会话详情：右侧滑出抽屉（遮罩点击/X/Esc 关闭，针对 openConv 的 slide 动画）；标签统一显示在抽屉头部（chips＋添加编辑）；窗口状态在详情顶部详细角标显示类型与剩余，发送区横幅仅在需动手时出现（超窗提示、零额度），正常窗不重复显示；超窗发送直接输入、自动带 HUMAN_AGENT 标签，无人工模式按钮。
- 消息区：通用反向滚动组件 `DmReverseScroller`（初始贴底、上拉加载更早消息、预置后补偿滚动位置保持阅读不跳）；图片点击开全屏查看器（同会话图片/视频左右切换、下载、Esc 关闭）、视频查看器内播放/暂停、音频气泡内点播带进度、分享帖子与查看器带下载入口。
- 发送区：IG/TK 式单条输入栏——单个「+」附件按钮直达系统选择器（Meta 图片/视频/文件按类型大小校验，TikTok 仅图片，限制走 tooltip）、表情图标、发送按钮；输入框单行自适应增高。
- 列表支持关键词搜索、仅看未读开关和标签筛选。Meta 渠道可以直接切换全部、收件箱、消息请求和垃圾消息，TikTok 隐藏这组按钮。姓名下方显示会话标签，右侧保留未读数。列表不提供窗口状态筛选、窗口角标、结果计数或手动同步按钮。
- 状态呈现：列表与详情的进场加载/失败走现成 `ListState`（原型以切换条状态模拟开关演示）；无可用渠道走引导式空态。
- 同步与数据（原型会话中同步定版，详见 research/05-list-sync-plan.md 与 research/dm-overall-approach.md）：Webhook 实时归档为主、列表 API 回补补历史、每日对账以 updated_time 差异为准增量拉取；前端变更集轮询 30s（syncSeq 水位、按 id 合并重排、首行锚定），下拉续拉分页；收发附件长期保留于 DM 子目录（与媒体库同父目录、DM 子目录隔离、发送不引用媒体库文件），Web 内直接预览。

原型产物位置：`apps/frontend/src/app/(app)/direct-messages-prototype/page.tsx`（路由 `/direct-messages-prototype`，绕开 `(site)` 登录拉取的独立原型路由）与 `apps/frontend/src/components/direct-messages-prototype/`（`dm.prototype.tsx` 根/切换器、`dm.prototype.shared.tsx` 共享原子与 DmReverseScroller/ThreadMessages、变体 A/B/C、`dm.prototype.store.ts` 内存 store）。正式实现按地图「复用原则」以现成组件替换：渠道栏抽取 Collaboration Channels、按钮用 Button、启停用 Slider、状态用 ListState、规则编辑用 useModals＋AutomationModal 模式；抽屉外壳与 DmReverseScroller 为新增通用件（正式版建议沉淀到 shared/ui）。B/C 变体代码于折进规格时删除。
- 2026-12-15 补齐三项可选字段（用户要求）：发信人资料 locale/timezone/gender 仅渠道具备对应资料权限时在抽屉头显示、无权限不渲染；Message Tags 在 Meta 发送框可选（人工回复/活动提醒/问题处理通知/账户变更四项，每项悬停 tooltip 写明适用范围与风险，选中以 chip 显示在输入栏，TikTok 不渲染）；TikTok 互关关系在抽屉头显示已互关/未互关。
- 2026-12-15 建议项落地（用户逐项确认）：发出前 typing 状态（发送按钮短暂「发送中…」模拟 sender_action typing_on，TikTok 同为 SENDER_ACTION TYPING 语义）、打开抽屉即 mark_seen 清未读（本地水位推进，TikTok MARK_READ 同理）、气泡可发反应（Meta，悬停 😊 选 ❤️/👍/😂 再点同款撤销；TikTok 只能收反应故不给发送按钮）；folder 同步改定为 inbox/requests/spam 三路分别拉、全部拉不跳过（覆盖此前「spam 不拉」建议），已写入 05-list-sync-plan.md。
- 2026-12-15 低成本 API 项补齐（用户确认）：统一「+」选择器真选文件（多张图片/视频/音频/文件按类型成气泡在本地预览，TikTok 只允许选图片）、贴纸发送（Meta，表情按钮展开贴纸条）、TikTok 贴纸与 OTHER 引用占位渲染、QA 模板卡展示（Kiki 会话）、Meta fallback 链接卡（Sofia 会话）、营销消息标记（小陈消息脚注）；同步方案定版 Graph Batch `?ids=` 批量取详情与 `messaging_referrals` 双通道合并（05-list-sync-plan.md）。
- 2026-12-15 中成本档补齐：快捷回复气泡（点击以 postback 消息追加，脚注标 payload）、Get Started postback 入站演示（Sofia 会话首条）、Meta 模板发送面板（商品卡/按钮消息/图文卡三形态追加气泡，模板图头按 templateImage 开关）、TikTok 分享帖子发送面板（自有帖子两条假数据点选发出）、配置页 TikTok 平台原生自动消息区（四类型开关＋能力说明）与 direct_reply 评论转私信开关及五条件说明；数据删除回调前后端约定写入 dm-overall-approach.md 合规条目。验证：typecheck 通过、ESLint exit 0、三版 HTTP 200。
- 2026-12-15 模板配置原型：Meta 输入栏模板图标打开表单面板——类型（商品卡/按钮消息/图文卡）分段、标题/副标题/图片开关、按钮行（文字+URL/Postback 类型+链接或 payload，最多 3 个）、右侧实时预览、「直接发送」当场组装 payload 与「存为快捷模板」存入按渠道隔离的快捷模板库（原型 store，FB 渠道预置 2 条、IG-FB 1 条）；库内可一键发送/删除；示例芯片改为填充表单而非直接发送。面板头注明经典模板发送时组装、不需 Meta 后台预建（与 Utility 模板的 Page 模板库 API 区分）。验证：typecheck 通过、ESLint exit 0、三版 HTTP 200。
- 2026-12-15 模板编辑移出输入框（用户反馈）：Composer 模板面板瘦身为纯选择器（本渠道模板列表＋发送/编辑＋新建/管理入口）；编辑移到独立的「消息模板库」全屏页（根组件覆盖层，与自动化配置页同款）：左侧渠道栏（仅 Meta 渠道，TikTok QA 卡另行）、模板列表、右侧编辑表单（名称/类型/标题/副标题/图片/按钮行含类型与链接/payload/实时预览/保存/删除），按渠道隔离；原型切换条新增「预览模板库」入口。store 补 updateSavedTemplate，DmSavedTemplate 增加 templateButtonDetails 以便编辑回填。验证：typecheck 通过、ESLint 无报错、三版 HTTP 200。
- 2026-12-16 快拍回复（story_reply）做（用户定）：IG 两渠道各加一条演示——Sofia（IG-Instagram 登录）第 2 条为有效快拍回复（气泡上方快拍卡「周六手冲体验课快拍」+文本）、Lena（IG-Facebook 登录）末尾为已过期快拍回复（卡片显示「快拍已过期/内容已过期不可查看」，列表预览同步）；渲染走 reply_to.story 上下文块（storyId/storyLabel/storyExpired）。方案定版写入 dm-overall-approach.md：识别 reply_to.story、回复走普通 Send API 到 IGSID（纠正此前「recipient 填 story_id」的说法）、快拍媒体不下载归档只存 URL 直渲过期占位、回补 GET /{mid}?fields=story、FB Page 字段规格阶段实测。验证：typecheck 通过、ESLint 无报错、三版 HTTP 200。
- 2026-12-16 模板库改抽屉形态（用户定，像详情页那样）：DmTemplateLibraryPage 由全屏覆盖层改为右侧滑出抽屉（遮罩点击/Esc/头部 X 关闭，滑入滑出动画与会话详情抽屉一致，宽 920px）；内部保留渠道栏＋模板列表＋编辑表单，断点改 lg 以适配抽屉宽度。验证：typecheck 通过、ESLint 无报错、三版 HTTP 200。
- 2026-12-16 模板库抽屉去掉渠道栏（用户反馈：显示全部 channel 位置不对）：抽屉锁定打开时的当前渠道（channelId=initialChannel，不可切换），头部副标题显示渠道名+平台；切渠道回收件箱左侧栏选择后重开。验证：typecheck 通过、ESLint 无报错、三版 HTTP 200。
- 2026-12-16 用户确认：模板库抽屉（右滑、锁定当前渠道、左侧收件箱切换渠道）形态先这么定版；正式实现导航位（独立菜单/设置分区/自动化页页签）留待规格阶段定。
- 2026-12-16 Human Agent 改可选能力（用户定，可能没申请权限）：渠道加 `humanAgent` 能力位（FB Page/IG-IG 开通演示、IG-FB 未开通演示）；未开通渠道超窗时详情徽标显示「已超窗 · 未开通人工回复」、Composer 横幅改「本渠道未开通 Human Agent 功能，暂不能回复」且输入框/附件/贴纸/模板发送全禁用；新增 FB Page 过期会话「阿强」演示开通态（横幅仅人工回复、Composer 可用、发送自动带标签口径不变）；开通渠道自动化仍禁用 human_agent。验证：typecheck/ESLint/三版 HTTP 见本条后回复。
- 2026-12-16 更正（取代上文 12-15 轮询定版）：前端刷新改定 SSE 信号 + 按水位补拉，无定时轮询（见 05 票 Comments 与 research/dm-overall-approach.md §4、05-list-sync-plan.md 停留期刷新段）；上文轮询表述仅为历史记录。
- 2026-12-16 首次同步状态显示（用户确认需要）：connect 后首次回补是后台全量（Meta 大号可达数分钟），渠道同步态落库并随列表返回；前端三态——syncing+0条同步中空态、syncing+已有行顶部横幅且行渐进出现、failed 错误横幅带重试，完成后自动消失。原型演示：DmChannel 加 syncState，IG-IG 渠道设 syncing，A 版列表顶部横幅＋渠道行转圈（B/C 不跟进，A 为基准）。
- 2026-12-16 详情人名跳平台主页（用户定做可行的）：IG 渠道（两种登录）聊天详情头部人名加链接到 instagram.com/{username}（API 回传 username 可拼；FB 仅姓名+PSID scoped id 拼不出、TikTok 待实测 unique_id 均不做）。共创组件经查无对方人名渲染面，无改动点。ESLint 通过、HTTP 200（typecheck 未重跑，改动为单处条件渲染）。
