# 裁决前端编辑器与日历

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决前端面增量与定制编辑器/日历行为的冲突：

- 编辑器：需重连渠道隐藏出选择器、`Integrations.refreshNeeded` 类型声明（`de3ad6034`/`d95880c8f`）与定制渠道选择器（多页选择、`picks.socials`/`manage.modal`/`store.ts` 的发行方自有 Connect Link 逻辑）的共存方式；隐藏判定依据（未过期 token 亦隐藏）对定制断开/重连时序的影响，须场景对比。
- 日历：上游 `calendar.context.tsx` 改动与定制日历线程搜索、排队帖重排入口、浏览器发布预览（`00d9fb6f9`）的行为边界。
- 安全涉前端项：agent chat 转义时序（用户输入先转义再加媒体标签，`agent.chat.tsx`）在定制 agent/chat 与媒体标签路径上的落点；`proxy.ts` 的 `loggedAuth` 页限制与 `next.config.js` 防框头与 [04 身份票](04-identity-and-session.md) 的分工边界（本票只定前端呈现结果）。
- 设置面：渠道状态邮件开关（`67527094c` + `sendInfoEmails` 列，与 [09 数据库票](09-database-upgrade-and-tokens.md) 分工）是否采用，默认开对定制 digest/通知去重的影响。
- 文案与文档：15 个 locale 与 `i18n.lock` 整包采用的校验方式（键齐全性）；`CLAUDE.md` GAdvisory 说明、`CCLA.md`/`ICLA.md` 法律实体变更是否原样采用（预期原样，确认即记）。
- 试算浮现的机械处置项（[01 试算票](01-trial-merge-inventory.md) fog 候选，本票顺带裁决）：`CLAUDE.md` 定制侧为指向 `AGENTS.md` 的符号链接、上游为普通文件——链接政策（保留链接并把 GAdvisory 两行并入 `AGENTS.md`，还是改为普通文件）须定；`apps/frontend/src/components/ui/icons/index.tsx` 为自动合并的通用图标注册表，上游纯新增 Play/Stop 图标，取 union 即可，确认无命名冲突。

HITL 会话：grilling + domain-modeling；真实浏览器/真实平台验证标注外部待验，其余给出离线可测场景。

## Answer

逐项裁决如下（先行结论：本票全部条目经三方树核对后均为「上游机制 graft 到定制入口」，无一项保留与上游互斥的 fork 行为；渠道发送面已由 [06](06-publishing-and-channels.md) 定案，本票只定前端呈现与落点）：

- **编辑器·需重连渠道隐藏（采用 06 Q3 定案，本票定落点）**：`picks.socials.component.tsx` 新建分支过滤加 `&& !f.refreshNeeded`，icon 与 list 两形态经同一 `availableIntegrations` 同时生效；编辑既有帖分支（`existing.integration`/siblings 命中）一字不动，编辑、排队重排、SAU 锁定后编辑/改期不受影响。导出的 `Integrations` 接口补 `refreshNeeded?: boolean` 一行（picks/store 的类型源头，context 默认值中的内联字段不替代它）。重连时序不变：日历菜单 Reconnect 入口、CONNECT Link 独立页面与多页选择额度口径均不经此过滤。浏览器（SAU）渠道无刷新路径、`refreshNeeded` 实践中不被置位，无实际影响。离线场景：新建选择器不含需重连渠道、编辑既有帖仍含、唯一渠道需重连时选择器为空且须先从日历菜单重连。
- **编辑器·X 文章链接呈现（随 06 发送面，机制叠加定制入口）**：`store.ts` 加 per-channel `stripLinks` 记录，`high.order.provider.tsx` 加可选 `stripLinks` 参数并在挂载/设置变化时写记录（X 前端传 `post_type !== 'article'`），`manage.modal.tsx` 的短链问题过滤与 `information.component.tsx` 的警告改读「记录 ?? `integration.stripLinks`」。定制 `channelValues`/`publishableRows`/草稿编辑器与该记录不相交，冲突文件按双 hunk 并保留（`manage.modal` 的 `getAllValues(selectedIds)` 签名不动）。`convertToAscii` 保留标签/提及/链接字符的上游改法整包采用，与 HEAD 不解码字符实体的定制改动分函数并存，呈现结果为加粗/下划线链接仍是链接。验收：X 文章无链接警告且短链问题不为其触发、X 普通帖行为与 HEAD 一致、加粗链接样例输出可点击。
- **日历（无行为增量，仅边界确认）**：`calendar.context.tsx` 除上述类型行外无上游行为改动；线程搜索、排队帖重排入口、浏览器发布预览（`00d9fb6f9`）文件均不在增量内，维持 HEAD。06 采纳的 `curatedError` 三类停帖原因文案经服务端字段下发，日历 tooltip 与公开预览零前端改动即呈现新文案。
- **安全涉前端（②档，04 已决分工）**：S-C3 agent chat 五重转义（&、<、>、引号、单引号均在替换媒体标签之前）直接采用，落点在 HEAD 数组型 content parts 解析得到 `text` 之后、媒体标签替换之前（自定义 auth/showorg 头为另一组件，不受影响）；场景：输入 `<img src=x onerror=…>` 显示为纯文本、系统追加的 `Video:`/`Image:` 行仍生成媒体元素。`proxy.ts` 无动作（HEAD 已不读取 `loggedAuth` 且 `/provider/` 已放行），前端门控以 04 裁决的 `customFetch` 路径限制为准。防框头在 HEAD 的 `baseNextConfig.headers()` 按 04 契约落 `frame-ancestors 'self' <FRAME_ANCESTORS_EXTRA>`（空格分隔完整 origin、无路径/通配符；生产值 `https://merchant.connexup-dev.net`，改值重启前端生效），不发 `X-Frame-Options`、不设 modal 例外；三个 phase 配置经展开共用，呈现结果为父应用内嵌与 OAuth 同意页可渲染、其余跨站框入被拒。响应头实测归实施阶段（04/10 已登记）。
- **设置面·渠道状态邮件开关（整包采用，默认开）**：采用上游六文件全套——`User.sendInfoEmails` 列（默认 true，列语义归 [09](09-database-upgrade-and-tokens.md)）、设置页开关、DTO 必填字段（唯一调用方为同仓前端、随前端同发，旧请求不带该字段不在任何现存调用方）、`getEmailNotifications`/`updateEmailNotifications` 读写、`organizations` 用户选择补 `sendInfoEmails`、`sendEmailsToOrg` 对 `info` 类的过滤。默认开对定制的影响经核实为零行为变化：HEAD 的 `info` 类发送方（workflow 停帖通知、重连通知）全走 `digest=false` 直发路径，digest 工作流不经手 `info`，故 digest 去重（同 eventId 一次、按收件人投递标识）不受影响；SAU 复核/吊销邮件已在活动边界归一化为 `fail` 类型，仍由失败邮件偏好管辖；站内通知在邮件过滤前已创建，不受开关影响。文案键：`info_emails`/`info_emails_description` 补 en/zh 两键（用户裁决补键）——en 取上游原文「Channel Status Emails」/「Receive email notifications when a channel needs to be reconnected or is disabled, including for each post that could not be published because of it」，zh 为「渠道状态邮件」/「某个渠道需要重新连接或已被停用时接收邮件通知，包括因该渠道未能发布的每一帖。」其余 locale 回落 en（沿 fork 键先例如 teams 等键的 en/zh-only 惯例），`i18n.lock` 不为这两键臆造校验和（collaboration 等 fork 键亦未入锁）。
- **文案·locale 与 `i18n.lock`（union，单键保留 fork）**：15 个 locale 逐键比对结论为双方同改键仅 `facebook_made_with_ai` 一个。定案保留该键的 fork 值于全部 15 locale（面板文案随 06 Q1 发送面：全部帖型均发 AI 标签，扩展文案属实），面板沿用 fork 常驻复选框结构（与上游位置一致、仅标签文本不同）。其余上游 15 个新增键（telegram 10、play/stop、tiktok music 2、instagram audio 1）全部 locale 原样取上游本地化值，fork 键全保留（en/zh 全集、其余 locale 现有子集均不删）。`i18n.lock` 合并口径：在 HEAD 锁上并入上游新增条目（分组与校验和取上游），fork 已有条目（含 `facebook_made_with_ai` 的 HEAD 校验和，沿用先例不更新）保留。离线校验清单：15 文件 JSON 可解析且无重复键；上游 15 键在 15 locale 齐全、非空且不等于键名；相对 HEAD 无 fork 键丢失（`facebook_made_with_ai` 在内）；新增 `info_emails` 二键仅要求 en/zh 齐全。真实发送文案渲染归各自组件离线夹具，真实平台显示归 06 外部待验。
- **文档（链接保留 + 法律文本原样）**：保留 `CLAUDE.md → AGENTS.md` 符号链接（用户裁决），上游 GAdvisory 两行原文并入 `AGENTS.md`（`Agent skills` 节附近）；合并时丢弃试算的 `CLAUDE.md~<hash>` 影子文件。`CCLA.md`/`ICLA.md` 原样采用上游版（Gitroom Limited、support@ 邮箱、删 FLA 标题行；fork 从未改动此二文件，onlyU 直取）。
- **机械处置·图标（union 确认）**：`icons/index.tsx` 取 union：保留 fork 的 `NoMediaIcon` 默认模式改动，加入上游纯新增 `PlayIcon`/`StopIcon`（06 已采纳音乐选择器 UX，两图标为其必需落点）；HEAD 全仓无同名导出，无命名冲突，typecheck 为验收口径。

本票无新增外部待验项：真实渠道发送显示归 06 的外部待验清单，父应用内嵌响应头实测归 04/10 已登记项；其余场景均为离线可测（组件渲染夹具、类型检查、locale 键齐全脚本、响应头断言）。

## Comments

- 2026-12-14 认领本票（前置 01/02/03 均已 resolved；06、07 已被并发会话认领，本票为 frontier 首张未认领票）。已按三方树（B=v2.26.2、M=main@f937f05e7、U=v2.26.4）逐面核对 HEAD 与上游增量，①②档为拟定案、③档与跨票条件待用户第 1 轮 grilling 裁决：
  - **编辑器·需重连隐藏（③档待问）**：上游仅两行——`picks.socials.component.tsx` 新建帖过滤追加 `&& !f.refreshNeeded`、`calendar.context.tsx` 的 `Integrations` 接口补 `refreshNeeded?: boolean`（接口在 HEAD 已由 context 默认值内联字段部分覆盖，类型行与定制 `browserPublishing` 等字段并存）。HEAD 同文件新建分支只过滤 `inBetweenSteps`/`disabled`，故需重连渠道在 HEAD 新建选择器中可见可选、且服务端建帖校验（`postingIntegration`）不拒该状态，帖子会在发布时被 workflow 以 `Refresh channel needed` 停住；上游改为新建时不可选。编辑既有帖分支（`existing.integration` 命中）两版都不受该过滤影响，渠道保持可见可编辑。HEAD 其它重连入口不变：日历渠道菜单在 `refreshNeeded && !customFields` 时已给 Reconnect、且不给 Create a new post（与上游选择器隐藏同向），`pickerChannels()` 多页选择额度口径已排除 `refreshNeeded`，Connect Link 页面走独立组件与后端公开端点过滤、不经此选择器。浏览器（SAU）渠道以 `token: ''` 建行、无 token 过期/刷新路径，`refreshNeeded` 默认 false 且实践中不被置位，退休绑定渠道为 `disabled: true` 已被现有过滤隐藏，故该行对浏览器渠道无实际影响。离线场景：新建选择器不含该渠道、编辑既有帖仍见该渠道、菜单可选 Reconnect。
  - **编辑器·X 文章 per-channel `stripLinks`（①适配共存，呈现面随 06 发送面）**：上游在 `store.ts` 加 `stripLinks` 记录、`high.order.provider.tsx` 加可选 `stripLinks` 参数（函数按帖子设置判定，X 前端传 `post_type !== 'article'`）、`manage.modal.tsx` 短链问题与 `information.component.tsx` 警告改读该记录。HEAD 三文件均无此机制，定制面（`channelValues`/`publishableRows`/草稿编辑器）与该记录字段不相交，可叠加；服务端发送语义（`STRIP_LINKS_FROM_X_POSTS` 对 article 放行、short-linking 不改 `<img src>`）归 [06](06-publishing-and-channels.md)，本票只定呈现：警告与短链问题跟随每渠道记录、无记录时回落 `integration.stripLinks`。
  - **编辑器·文本转换（①适配共存）**：`convertToAscii` 上游改为保留标签/提及/链接字符再做粗斜映射（加粗链接不再变纯文本），与 HEAD 定制（HTML 分支不再解码字符实体、`convertImages` 收紧）分处同文件不同函数，自动合并后叠加；是否保留标签字符的发送后果归 06，本票定呈现结果为加粗/下划线链接在编辑器与发布文本中仍为链接。
  - **日历（①无动作居多）**：上游对 `calendar.context.tsx` 的行为改动只有上述类型一行，`search.posts.modal.tsx`、排队帖重排入口、浏览器发布预览（`00d9fb6f9`）文件均不在增量内，无冲突。`bfad81eb8` 在 `posts.repository.ts` 给停帖补「需重连/已停用」原因文案（06 主归），日历 tooltip 与公开预览经同一服务端字段呈现，前端零改动。
  - **安全涉前端（②档直接采用，04 已决分工）**：S-C3 agent chat 转义时序采用上游五重转义后加媒体标签，叠加在 HEAD 的数组型 content parts 解析之后（自定义 `auth`/`showorg` 请求头为另一函数，不受影响）；`proxy.ts` HEAD 已无 `loggedAuth` 读取且 `/provider/` 已放行，上游同向改动无动作，前端落点以 04 裁决的 `customFetch` 路径门控为准；`next.config.js` 防框头按 04 契约在 HEAD 的 `baseNextConfig.headers()` 落 `frame-ancestors 'self' <FRAME_ANCESTORS_EXTRA>`（不发 `X-Frame-Options`、不设 modal docs 例外），三个 phase 配置经展开共用该列表，呈现结果为父应用 `merchant.connexup-dev.net` 内嵌与 OAuth 同意页可渲染、其余跨站框入被拒，modal 页在 fork 内同源打开不受影响。
  - **设置面邮件开关（①采用，默认开无行为变化）**：整包采用上游：`User.sendInfoEmails`（默认 true，存量行与 HEAD「info 恒发」现状一致）、设置页「Channel Status Emails」开关、DTO 必填字段（唯一调用方为同仓前端、随前端同发）、`sendEmailsToOrg` 对 `info` 类按该偏好过滤。fork 交叠核实：`info` 类发送方（workflow 停帖通知、`integration.service` 重连通知）全部走 `digest=false` 直发路径，digest 工作流不经手 `info`，故定制 digest 去重（eventId、按收件人投递标识）不受影响；SAU 复核/吊销通知邮件在活动边界已归一化为 `fail` 类型（`sendBrowserPublicationEmail`/`queueReviewEmail`），仍由 `sendFailureEmails` 管辖，不受新开关影响；站内通知在过滤前已创建，不受影响。locale 无 `info_emails` 键一事见第 1 轮 Q4。
  - **文案·locale 与 `i18n.lock`（①union，单键条件见 Q3）**：15 个 locale 与上游增量经逐键比对，双方同改的键有且仅有 `facebook_made_with_ai`（上游删除、fork 改为扩展文案）一个；其余上游 15 个新增键（telegram 10、play/stop、tiktok music 二、instagram audio 一，均已本地化）在全部 locale 原样取上游值，fork 键全保留。`i18n.lock` 无仓内生成/校验脚本，合并口径为在 HEAD 锁上并入上游新增条目（校验和与分组取上游），fork 已有条目保留，校验按离线脚本：15 文件 JSON 可解析、上游 15 键在 15 locale 齐全且非空非键名、相对 HEAD 无 fork 键丢失（条件键除外）、无重复键。
  - **文档·法律实体（①原样采用）**：`CCLA.md`/`ICLA.md` fork 从未改动（仅上游增量：实体名 GitroomHQ→Gitroom Limited、联系邮箱、删 FLA 标题行），onlyU 直接取上游，无裁决点。`CLAUDE.md` 型冲突的处置见第 1 轮 Q2。
  - **机械处置·图标（①union 确认）**：上游在 `icons/index.tsx` 纯新增 `PlayIcon`/`StopIcon`（供 IG 音频与 TikTok 音乐选择器试听按钮，归属 06 附带采用项），HEAD 全仓无同名导出，fork 同文件仅改 `NoMediaIcon` 默认模式一处（异区），取 union 无命名冲突；图标若最终不用亦无害。
- 2026-12-14 第 1 轮前置更新（[06 发布与社交渠道](06-publishing-and-channels.md) 已 resolved）：本票第 1 轮 Q1（需重连隐藏）与 Q3（FB 键条件）据 06 结论修订如下，其余拟定案不变：
  - **Q1 已由 06 定案、本票撤回提问**：06 Q3 已确认原样采用上游一行过滤（新建分支加 `!refreshNeeded`，既有帖分支一字不动），并接受「唯一渠道需重连时选择器为空、须先从日历菜单重连」的代价；本票只登记呈现落点（icon 与 list 两种选择器形态共用同一 `availableIntegrations` 过滤，两形态同时生效）。类型一行（`d95880c8f`）仍需补到导出的 `Integrations` 接口：06 所指 HEAD 已具备的是 context 默认值的内联相交字段（`calendar.context.tsx:45-47`），而 picks/store 的类型来自导出接口本身，缺声明则过滤表达式不过类型检查（实施时以 typecheck 为准）。
  - **X/链接与停帖文案已由 06 定案**：06 已采用接口 `stripLinks(settings?)`、X article 放行、短链排除 `<img src>`、统一 URL 模式与 `convertToAscii` 保留链接字符整包、LinkedIn 评论纯文本、`curatedError` 三类原因文案；本票拟定案（警告/短链问题跟随 per-channel 记录、加粗链接保持链接、日历 tooltip 经服务端字段呈现）与之相符，不再另问。
  - **Telegram 与音乐选择器已由 06 定案**：06 已采用 Telegram 直连链接三方式前端与音乐选择器两文件，故对应 locale 新增键（telegram 10、play/stop、tiktok music 2、instagram audio 1）与 `PlayIcon`/`StopIcon` union 均为必需落点，按上文 union 口径执行。
  - **Q3 条件解除、改为面板文案二选一（修订后待用户裁决）**：06 Q1 已定普通视频 AI 采用上游等待+编辑路径（graft 进定制 pending）、Reel/Story 保留定制发送路径，故全部帖型均发送 AI 标签这一事实已定。剩余仅前端面板标签文本：fork 现文案「Made with AI (text, photo posts, videos, Reels, and Stories)」对应的键 `facebook_made_with_ai` 若保留，15 locale 与 lock 条目均保留 fork 值；若改用上游通用标签 `label_made_with_ai`，则 15 locale 全删该键、lock 同步删条目。06 只写明 DTO 说明文案实施时改写，未定面板标签文本，故归本票裁决。
- 2026-12-14 第 1 轮答复（用户确认，修订后三问）：Q1 按推荐——保留 `CLAUDE.md → AGENTS.md` 符号链接，上游 GAdvisory 两行并入 `AGENTS.md`；Q2 按推荐——保留 fork 的 FB 面板扩展文案，`facebook_made_with_ai` 键在 15 个 locale 与 `i18n.lock` 条目均保留 fork 值；Q3 选补键——`info_emails`/`info_emails_description` 两键补 en/zh（en 取上游 fallback 原文、zh 译文见 Answer），其余 locale 沿 fork 先例回落 en。
