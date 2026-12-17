# 08: 提审交付标准与提审清单文档结构

Type: task
Label: wayfinder:task
Status: resolved
Blocked by: 01, 02

## Question

定版两件事：(1) 后续 coding 的「可提审」验收标准；(2) coding 后交付的 `permission-requests.md` 文档结构（逐渠道告诉用户要额外申请什么、如何提交审核）。

验收标准至少覆盖：每个权限/准入项都有真实功能对应、按已授权限门控、提审前可用环境变量两段式只收 Webhook 不申请未批权限、可供审核员按脚本独立走通用户旅程、数据处理与删除合规实现、窗口/限额/human_agent禁自动化等红线在代码中真实拦截。

文档结构至少包含 per 渠道：新增权限或准入名（对照现状只列增量）、用途说明文案草稿（接口→不做什么→演示看什么，参照仓内既有 App Review 手册的 Notes 规范）、录屏分镜脚本、用户须在平台门户完成的前置动作（商户验证、测试账号资产、TikTok 安全审查材料、企业微信无人值守）、Data Handling 问卷填写要点、常见驳回原因与规避（以上一轮演示不合格为鉴）。

本票在「TikTok Business Messaging 准入核实与申请路径」「Meta 消息权限提审要求与演示标准」两票结论回来后定版；文档本体在 coding 完成后按此结构交付用户提交审核。

## Comments

- 2026-12-16 权限差额结论（对照现有代码，用户只问要做的功能）：Meta 侧代码 scope 零新增——三 provider 已把消息权限写在 `optionalScopes` 并由 `automationsEnabled()` 两段式门控（FB Page：`pages_manage_metadata`+`pages_messaging`；IG Facebook 登录：`pages_manage_metadata`+`instagram_manage_messages`；IG Instagram 登录：仅 `instagram_business_manage_messages`；依赖 `business_management`/`pages_show_list`/`instagram_basic`/`instagram_business_basic` 均在基础 scopes，详见 02 研究 §2.1）。「新申请」指的是提审动作本身：上述三组消息权限的 Advanced Access＋Business Verification＋Data Handling 问卷＋一镜到底演示（票 02 标准），获批前生产只能停在 webhook 段。快拍回复（reply_to.story 入站＋普通发送回 IGSID）、经典模板库/发送（存自有 DB、发送时组装 payload）、Page 主页入口配置（Messenger Profile API 只需已有 `pages_messaging`，点击回调加 `messaging_postbacks` webhook 订阅字段）均在此三组权限内，不新增第四组 scope。非 scope 提审项：Human Agent Feature 单独审批；TikTok Business Messaging 的四项权限已在 TikTok Business 集成内置。获准后由账号持有人在完整模式下重新授权，见[权限手册](../permission-requests.md)。
- 2026-12-16 Human Agent 定为可选能力（用户：可能没申请权限）：Feature 级单独审批、可能未申请/未获批，设计按渠道能力位门控——默认关，获批后按渠道落库开启；未开通时超窗会话只读（禁人工回复、禁自动化本就禁），开通后人工发送自动带 `human_agent` 标签。提审清单里列为可选申请项，没批不阻断收件箱主体提审。
- 2026-12-16 Human Agent 开关方式（用户问）：不能自动区分——Meta 无查询 Feature 审批状态的 API（debug_token 只给 scopes 不给 feature）。用实例级环境变量主开关 `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED`（默认关，与既有两段式一致），批准落袋后运维才开；渠道能力 = 主开关开 ∧ Meta 渠道 ∧ 已授消息权限。发送若回 feature-not-approved 类错误，后端自动熔断该渠道能力位并告警（只自动关、不自动开）。原型按渠道 `humanAgent` 位演示开/关两态，阿强（FB Page，开通）与 Lena（IG-FB，未开通只读）各一。
- 2026-12-16 权限修改/需重新授权的处置定版：按功能子集门控（缺哪个 scope 只关对应 DM 功能、发布等原有功能不误伤）；检测点在连接与 token 刷新时（现有 `checkScopes` + 权限探测落库）；用户点重新授权走原 OAuth 增量登录拿新 token、回写**同一 Integration 行**（行 ID 不变，DM 数据/标签/规则全保留，与解绑删行是两条路径），随后重订阅 webhook 字段＋触发回补对账后解锁功能；两段式节奏下存量渠道以「待重新授权」态提示（复用 ReconnectChannel 样式），不需解绑重绑；审核未获批前重授权拿不到权限，按钮显示等待审核、后端发送前二次校验拒绝并回原因。TikTok 消息 scope 同理（DSPR 后加 scope 走重授权补齐，发布 scope 不变）。

- 2026-12-16 结构细度与交付时点定版（用户裁定）：附加功能章（BAUPA/Human Agent）与 TikTok 双轨尽量详细。复核后用户改定直接写出文档本体（取代「coding 后再写」时点），`permission-requests.md` 已按定版结构写出并存入 `.scratch/direct-message-management/`；coding 后实测项（如 TikTok `token_info` 核定值）届时增补修订。

## Answer

2026-12-16 用户多轮确认后定版，本票收口：

- **文档本体已写出**：[`permission-requests.md`](../permission-requests.md) 按以下结构详细定版写成（用户自行提交审核，coding 后实测项届时增补修订）：总览表（渠道×申请对象×必需/可选）→ Meta 通用前置（Business Verification、两段式开关序列、演示资产自检、录屏呈现规范）→ Meta 三列逐章（增量权限表→英文 Notes 三句式粘贴稿→8 镜骨架按章节差异→门户前置→Data Handling 要点→驳回规避）→ 固定子节「权限变更与重授权处置」（子集门控/检测点/同行回写/等待审核态）→ BAUPA 章、Human Agent 章、TikTok 双轨章（下两条尽量详细）→ Data Handling 要点章（删除全删单管线口径）→ 驳回规避章 → 存疑三级汇总 → 提交前检查表。分镜校准：自动化镜区分 Automations 页双页签，实时镜按 Webhook 归档→SSE 推送，快拍不单列必录镜，经典模板注明非 Utility 后台模板，TikTok 章无录屏。
- **附加功能章尽量详细**：BAUPA 章须含——功能定义（读发信人 User 字段才需要、与会话端点自带标识的边界）、Business Verification/可能合同前置、opt-in 门槛、字段红线（不读 locale/timezone/gender）、IG Login 无头像路径、必实测的客户 Page 覆盖边界、英文 Notes 粘贴稿骨架与资料读取呈现镜次。Human Agent 章须含——Feature 单独审批＋Business Verification、窗口外 7 天人工升级场景、自动化禁用 tag 红线与代码强制、主开关 `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED` 默认关＋渠道能力位＋错误熔断只关不自动开、未开通超窗只读态呈现、窗口外一镜到底镜次、IG Login 形态待 Dashboard 复核。
- **TikTok 双轨尽量详细**：一章双轨共用后段。轨 A 非美（中国/ROW）：现有应用状态确认→第 0 步含美决策留痕→intake 表单→DSPR 材料清单逐项（证书/渗透报告/隐私通知/主体权利/保留删除/加密/MFA/访问控制/事件响应）→DDQ 问卷 2–4 周→Accounts API 表单触发确认【用户确认】→Scope 勾选＋理由文案→存量重授权→`token_info`/`/business/get/` 验证→Webhook app 级订阅。轨 B 美国增补：含美决策、USDSR VAQ 7–10 工作日、USDS Addendum、受限辖区/UBO/>25% 聚合持股资格自评告警（【用户确认】，不具资格只走轨 A）、未过 USDSR 时的官方排除句式。共用注记：账号资格三条件（注册地/年龄无字段降级）、图文能力按会话查、Shop 与 DM 区分、token 有效期与重授权。
- **范围决策**：Human Agent 与 BAUPA 都按要提完整准备章节（申请路径＋文案＋录屏镜次），由用户看情况提交，未批不阻断收件箱主体提审；其余三项 Message Tags 只在 Human Agent 章内小节说明，一期不提审、不演示。
- **TikTok 双轨**：一章双轨——非美（中国/ROW）轨只走 DSPR 为主线，美国轨在其上增补 USDSR＋USDS Addendum，并显著标注受限辖区/UBO/>25% 聚合持股的资格自评（主体确认项）；scope 勾选、存量重授权、Webhook 订阅与 `token_info` 验证两轨共用。
- **环境变量命名定版**（本票定版，供规格与部署票引用）：`DIRECT_MESSAGES_ENABLED`、`DIRECT_MESSAGES_WEBHOOKS_ONLY`、`DIRECT_MESSAGES_HUMAN_AGENT_ENABLED`（默认关）、`DIRECT_MESSAGES_MEDIA_RETENTION_DAYS`（未设/0 不删除默认，正数才清理置过期占位）；前端标志位 `directMessages`/`directMessagesAutomations`。
- **验收口径**（用户 2026-12-16 澄清）：本票不另定「可提审」验收标准，文档只负责申请与演示内容；代码验收沿地图环境边界——Postiz 只在本地环境测试（本地库副本演练、本地行为/契约测试、类型检查与 lint）作代码验收，真实平台联调另附手动验证文档由用户执行，不影响代码验收结论、不作门槛。验收清单细节随规格阶段（`spec.md`）定版。
- **存疑与交叉**：存疑三级（必实测／门户确认留痕／接受缺口降级）列为文档结构中的存疑汇总章；与「会话与消息数据模型」「私信自动化语义」交叉的已定项（删除单管线、保留可配）直接入文档，未定项（自动化优先级、TikTok 保守配额是否放宽）标注待定案降级口径。
