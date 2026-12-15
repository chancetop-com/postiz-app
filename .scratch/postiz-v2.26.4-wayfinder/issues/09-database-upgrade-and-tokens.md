# 裁决数据库升级与在途令牌

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决上游两列 schema 变更在定制存量库上的升级语义（[03 安全账本](03-security-fix-ledger.md) 为条目来源，[01 试算盘点](01-trial-merge-inventory.md) 为 schema 冲突形态来源）：

- `User.sessionsValidAfter`（可空）：上游称存量 token 不受影响（列初始 NULL、仅在激活与密码重置时写入）。逐项核对定制签发形态——tab-scoped 会话、showorg、代入会话、商户 SSO 换发 token 的 iat 与该列的比较语义；升级后哪些存量 token 会被拒、商户共享账户会话是否大面积失效，任一「大面积失效」结论属③档须携场景问用户。
- `User.sendInfoEmails`（默认 true）：存量行取值、与 [08 前端票](08-frontend-composer-calendar.md) 邮件开关的默认一致性。
- 在途令牌：升级瞬间未过期的重置链接（新规 20 分钟一次性 + 用途分离）与未使用的激活 token，旧格式在新代码下是被拒还是放行；被拒时商户的恢复路径（重发重置的时效与文案）须写定。
- 定制 schema 字段与上游两列在同文件冲突时的合并原则（已决字段以谁为准的逐列判定，如与定制 `Organization`/`Media` 等历史默认值契约相邻），及迁移生成的验收口径：空库建表与存量库升级两条路径都须产出可比对的 schema 差异清单，执行留实施阶段。

HITL 会话：grilling + domain-modeling；结论须可直接写进实施票的迁移校验清单（列名、可空性、默认值、存量行预期值、token 预期结果）。

## Answer

逐项裁决如下（来源标注：B=`v2.26.2`、M=`main@f937f05e7`、U=`v2.26.4`；登录侧语义与 [04 身份票](04-identity-and-session.md) 的分工见票面 Comments，本票定迁移初始值、在途 token 与验收清单）：

- **`sessionsValidAfter` 初始 NULL、禁止回填（与 U 原样，用户 2026-12-14 确认）**：该列、吊销线与 365 天新 token 过期均为 U 新增（B/M 均无），NULL 放行是 U 代码语义（`issuedBefore` 空日期返回 false）。不回填＝升级瞬间零批量失效：存量无 `exp` token（B 原样、M 继承）全部照常，包括 tab-scoped 会话、移动端与商户共享账户各标签页。若回填部署时刻，全部存量 token 的 `iat` 均早于该线，将大面积 403——本票明确禁止。
- **比较语义与写入点照 U 原样**：`issuedBefore(payload, date)`＝空日期放行、无数字 `iat` 且线已设则拒绝、`iat < floor(date/1000)` 秒级严格小于。写线仅仓储两处：`activateUser()`、`updatePassword()`（后者带 `providerName: LOCAL` 过滤，全仓唯一生产调用方为 `forgotReturn`；前者唯一调用方为 `activate()`）。登录类签发点一律不写线——邮箱登录、OAuth 登录（`checkExists`）、商户 SSO 换发（`ssoLogin`，GENERIC 商户共享账户）、重发激活邮件均不写，否则商户共享账户每开新标签即踢旧标签。唯一 fork 接口适配：M 定制校验器 `verifySessionJWT` 须透传 `iat`（现仅返回 `{id}`，形状校验原样保留）；中间件按 token 主体在已激活检查后、代入分支前比较（04 已决），故商户用户改密不影响管理员代入会话。`getUserById` 无 select 投影，新列在 Prisma 客户端重新生成后自动带出；实施验收必须含「改密后旧 token 403」场景，防止客户端未重新生成时吊销线静默 fail-open。
- **token 预期结果（升级后）**：①存量 token＋线为 NULL → 放行；②LOCAL 用户激活或改密 → 写线时刻之前的该用户全部 token 403（各标签页/移动端须重登；其商户 SSO 的 GENERIC 身份不受影响）；③商户共享账户（GENERIC）行永为 NULL（无任何写线路径），SSO 换发 token 不受本变更影响；④OAuth 社交用户行同为 NULL，不受影响；⑤同秒边界照 U：激活流程先写线后同请求签发，新 token `iat == floor(线)` 放行（严格小于保激活不自杀），改密前同一秒签发的旧 token 可能存活（≤1 秒窗，上游已接受）；⑥在途激活链接跨升级可正常激活（`activate()` 不查吊销线、线为 NULL），激活后同一链接作会话用被线拒绝、作激活再用被 DB `activated` 拒绝；⑦团队邀请 token（`timeLimit` 形态）消费路径不查吊销线，不受影响。
- **`sendInfoEmails` 默认 true（U 列定义与 B 行为同向，用户确认）**：`Boolean @default(true)` 非空，存量行与新建行均为 true，与 B 原样「info 类恒发」（M 保留该分支）行为等价、零行为变化；[08 前端票](08-frontend-composer-calendar.md) 已决邮件开关整包采用默认开，两票一致。
- **在途重置链接：保留 fork 域分离格式，删除旧格式回退（用户 2026-12-14 确认生产已包含 `838843077`）**：现行域分离格式（`purpose`+`sub`+标准 `exp` 20 分钟）机制原样保留（04 已决，不叠加 U 的 `type` 字段），升级后在途链接照常存活；首次使用成功时 `updatePassword` 写线使第二次使用被 `iat` 比较拒绝（一次性），超时由 `exp` 拒绝。旧格式 `{id, expires}`（B 上游原产）回退层**删除**：删除 `verifyPasswordResetToken` 的 `catch` 回退块（helpers `auth.service.ts:114-138`），`tests/password-reset-token.test.ts` 中 pre-upgrade 接受用例改判为拒绝（legacy 拒绝与 `switchUser` 攻击用例保留）；`verifyPasswordResetToken` 须返回 `iat` 供 `forgotReturn` 的一次性比较。依据：用户确认生产构建已包含 2026-11-12 的 `838843077`（域分离格式签发起点），旧格式链接存活窗仅签发后 20 分钟、不可能存在，与 U 废弃旧格式的处理一致。被拒恢复路径现成无新文案：前端「Your password reset link has expired. Please try again.」→ 回 `/auth/forgot` 重发（仅 LOCAL；GENERIC 商户共享账户无重置路径）。
- **schema 合并与迁移验收清单（可直接写入实施票）**：合并原则＝定制字段全保留＋上游两列纯叠加，已决字段以谁为准的逐列结论：HEAD `User` 无同名列（B→M 字段差仅 fork 定制的 `acceptedInvites`），两列新增互不覆盖，`Organization`/`Media` 等默认值契约与唯一/索引约束不变（以 `tests/schema-upgrade-contract.test.ts`、`tests/startup-sync.test.ts` 守卫回归为证）。迁移机制沿用 B 原样根脚本 `prisma db push`（无 migrations 目录）。验收（实施阶段执行、留证，本图只定清单，分工归 [10 收尾票](10-acceptance-gates-and-handoff.md)）：

  | 列名 | 类型 | 可空性 | 默认值 | 存量行预期 | 索引/唯一 |
  |---|---|---|---|---|---|
  | `sessionsValidAfter` | `timestamptz` | 可空 | NULL | NULL（禁止回填） | 无 |
  | `sendInfoEmails` | `boolean` | 非空 | true | true | 无 |

  双路径比对：空库建表与存量库升级两条路径的 `information_schema.columns` 中 `User` 两列定义（列名/类型/可空/默认）须一致；另验 token 预期结果六场景（存量放行、改密后旧 token 403＋新 token 放行、重置链接二次使用被拒、在途激活链接可激活、商户 SSO 共享账户会话不受影响、旧格式重置 token 被拒）。回滚注记：两列为纯增量，旧代码忽略之，回滚后吊销线执法失效、已写线值不回滚，须记入 10 号交接的回滚点说明。


## Comments

- 2026-12-14 认领本票（前置 01/02/03 均已 resolved；07、08 已被并发会话认领，本票为 frontier 首张未认领票；附带发现 06 号票 Status 已被置 resolved 但 Answer 仍为「（未解决。）」且地图 Decisions-so-far 无其行——疑似并发会话中途状态，本票不动它，留待其会话收口或用户处理）。已按三方树（B=v2.26.2、M=main@f937f05e7、U=v2.26.4）核对事实，①②档为拟定案、③档待用户第 1 轮 grilling 裁决：
  - **吊销线语义（上游实测）**：`issuedBefore(payload, date)` 为「date 为空 → false；payload 无数字 iat → true；否则 `iat < floor(date/1000)`」。await 写点在上游仅两处：`users.repository.activateUser()` 与 `updatePassword()`（均写 `sessionsValidAfter = now`），中间件在已激活检查后、代入分支前以之拒绝。本票与 [04 身份票](04-identity-and-session.md) 的分工：04 已定「写点两处 + 中间件按 token 主体（管理员）先于代入校验 + 存量无 exp token 在列为空时放行」，本票定迁移初始值、在途 token 与验收清单。
  - **fork 签发点对账**：全部会话/激活 token 经 `signJwt(整User记录)` 签发（`routeAuth` 登录/注册、`checkExists` OAuth、`ssoLogin` 商户 SSO 换发、`activate` 返回、`resendActivationEmail` 激活链接），无 exp 时 `jsonwebtoken` 仍自动带 `iat`。商户共享账户是 `Provider.GENERIC` 用户（`<merchantId>@sso.merchant`，经 SSO 换发、从不走邮箱激活/`forgot`），其行无任何路径写吊销线；`updatePassword` 仓储层带 `providerName: LOCAL` 过滤且全仓唯一生产调用方为 `forgotReturn`，`activateUser` 唯一调用方为 `activate()`。本地用户被代入情形：吊销线按 token 主体判，商户用户改密不影响管理员代入会话（04 已决）。`verifySessionJWT` 现仅返回 `{id}`，实施须透传 `iat` 供比较，形状校验原样保留；`getUserById` 无 select 投影，新列随 Prisma 重新生成自动带出（实施验收须以「改密后旧 token 403」场景防 fail-open 静默失效）。
  - **在途重置链接**：HEAD `verifyPasswordResetToken` 接受两种格式——现行域分离格式（`purpose`+`sub`+标准 `exp` 20 分钟）与旧格式 `{id, expires}` 回退（仅允许 `id/expires/iat` 三键、20 分钟窗），且现有测试 `tests/password-reset-token.test.ts` 明确背书「pre-upgrade reset link」在到期前 1 秒被接受。04 已决保留 fork 机制并在其上加 `iat` 吊销比较实现一次性；旧格式 token 同带 `iat`（`jsonwebtoken` 自动），可走同一比较。现行格式链接在升级后天然存活（机制原样保留 + 列为 NULL 时比较放行）；旧格式是否继续保留回退见第 1 轮 Q2。被拒时恢复路径现成：前端 `forgot-return.tsx` 显示「Your password reset link has expired. Please try again.」，用户回 `/auth/forgot` 重发（`forgot` 仅 LOCAL），无需新文案。
  - **在途激活 token**：激活链接即 `signJwt(未激活User)`（无独立格式、无 exp），升级后 `activate()` 不设吊销拦截、`sessionsValidAfter` 为 NULL 时拦截恒放行，故在途激活链接跨升级存活；激活成功时写线，同一链接此后以会话身份使用会被 `iat < 写线时刻` 拒绝（同秒边界见 Q4），以激活身份再用被 DB `activated` 状态拒绝。团队邀请 token（`timeLimit` 形态，2 天）不经会话中间件（`verifySessionJWT` 形状拒绝）、其消费路径不查吊销线，不受两列影响。
  - **`sendInfoEmails` 现状等价**：HEAD `notification.service.ts:102-103` 为「info 类恒发」，与新列默认 true 等价；选默认 false 将使全部存量用户 info 邮件静默停发。前端开关呈现归 [08 票](08-frontend-composer-calendar.md)（其认领意见亦拟定默认 true，两票须同定，见 Q3）。
  - **schema 形态**：HEAD `User` 无 `sessionsValidAfter`/`sendInfoEmails` 同名列（fork 字段如 `acceptedInvites` 与上游两列插入点不交叠，01 试算已证自动合并）；上游定义为 `sessionsValidAfter DateTime?`（可空、无默认、无索引）与 `sendInfoEmails Boolean @default(true)`（非空、默认 true、无索引）。迁移机制为根脚本 `prisma db push`（无 `migrations/` 目录），验收口径见 Q5。
  - **第 1 轮 grilling 待裁决**：Q1 存量行 `sessionsValidAfter` 初始 NULL 不回填（③档：回填=部署时刻将导致全部存量无 exp token 大面积 403，含商户共享账户各标签页与移动端；NULL 则零批量失效，个别用户首次改密/激活后其先前 token 才按线失效）；Q2 旧格式重置链接回退保留或删除（③档，仅当生产仍在域分离格式上线前构建时有在途旧链接，现行格式自 2026-11-12 合入 HEAD 起签发）；Q3 `sendInfoEmails` 默认 true 与 HEAD 行为等价锁定；Q4 吊销线写入点仅 `activateUser`/`updatePassword` 两处仓储写入、登录签发点一律不写，且 `issuedBefore` 严格小于秒级比较原样采用（同秒激活签发靠严格 `<` 不自杀：`activate()` 先写线后 `signJwt`，同秒时 `iat == floor(线)` 放行；代价是改密前同秒签发的旧 token 可存活，窗口 ≤1 秒）；Q5 两列纯叠加 + `db push` 双路径（空库/存量）验收清单口径。
- 2026-12-14 第 1 轮问题来源核对（用户要求先分清「上游 v2.26.2 原样 vs 定制」再重问；三棵树 B=`v2.26.2`、M=`main@f937f05e7`、U=`v2.26.4` 逐项实测）：
  - **Q1 来源＝上游新增语义，非定制**：`sessionsValidAfter` 列、`issuedBefore`、两处写线、365 天新 token 过期在 B 与 M 中均不存在，全部由 U（实为 2.26.3 起）引入；NULL 放行（`issuedBefore` 对空日期返回 false）是 U 代码本身的语义，上游从未回填。存量 token 无 `exp` 是 B 原样（`signJwt` 无过期选项）、M 继承至今。结论：不回填＝与 U 原样一致（②档），fork 侧商户共享账户只是放大回填代价的理由，不改变结论。
  - **Q2 来源与原拟定案相反，须重问**：旧格式 `{id, expires}` 是 **B 上游原产格式**（`v2.26.2` 的 `forgot()` 原样签发、`forgotReturn()` 原样接受）；域分离新格式（`purpose`+`sub`+域分离密钥）是 **fork 定制**，2026-11-12 提交 `838843077`（上轮 v2.25.3 合并时）引入，上游全部 tag（v2.26.0–v2.26.4）均无此格式——U 用的是另一套新格式 `type:'forgot'`，且 U 在 2.26.3 直接废弃旧格式（`type` 校验不过即拒），上游在途旧链接跨升级即失效。fork 的兼容回退层（同时接受 B 格式）是 fork 定制桥梁，`tests/password-reset-token.test.ts` 的 pre-upgrade 用例是其测试背书。推论：B 格式链接只能由「正运行 B 格式 `forgot()` 的生产构建」签发；生产若已部署含 `838843077` 的构建，B 格式链接自该部署起不存在（20 分钟窗）、回退层已是死代码；生产若尚未部署过该提交，删回退将使在途 B 链接在部署后失效（走现成 expired 文案重发自助恢复）。
  - **Q3 来源＝两边同向**：`sendInfoEmails` 列与默认 true 是 U 新增；「info 类恒发」行为是 B 原样（`v2.26.2` notification.service 同注释同分支），M 改过该文件其余部分（digest 等）但此分支原样保留。选默认 true 同时满足保 B 行为与随 U 列定义。
  - **Q4 来源＝全 U 新增、仅接口一处定制适配**：`issuedBefore` 秒级严格小于、两处仓储写线、登录签发点从不写线均为 U 原样（B/M 均无吊销线）；唯一 fork 适配点是 M 定制校验器 `verifySessionJWT`（2026-11-12 `838843077` 引入，U 无此物）只返回 `{id}`，须透传 `iat`——语义照 U、接口用 M。商户 SSO 签发点不写线是把 U「登录签发从不写线」原则套用到 M 定制签发点。
  - **Q5 来源＝列上游新增、机制上游原样、守卫测试定制**：实测 B→M 的 `User` 模型字段差仅 `acceptedInvites` 一项（fork 定制），与 U 两列插入点不交叠；`prisma db push` 是 B 原样机制（`v2.26.2` 根 package.json 已有该脚本），非 fork 发明；`schema-upgrade-contract` 等验收测试是 fork 定制资产（上游无 `tests/`）。
  - **重问后的推荐变化**：仅 Q2 改变——由无条件「保留」改为条件式（取决于生产构建是否已含 `838843077`，此部署事实只能由用户确认）；Q1/Q3/Q4/Q5 推荐不变，但依据由「拟定案」改判为「与 U 原样一致（②档）」。
- 2026-12-14 第 1 轮答复（用户确认）：Q1 按推荐（NULL 不回填）、Q3 按推荐（`sendInfoEmails` 默认 true）、Q4 按推荐（写入点仅两处 + 上游秒级比较原样、fork 仅透传 `iat` 接口适配）、Q5 按推荐（纯叠加 + `db push` 双路径验收清单）。Q2 用户要求先解释，已在会话中说明（见下「Q2 说明」），待用户确认生产构建是否已含 `838843077` 后定案，本票保持 claimed。
  - **Q2 说明（三种重置 token 格式）**：①B 上游原格式＝`signJWT({id, expires})` 以 `JWT_SECRET` 直签、`expires` 为 20 分钟后的字符串时间，B 的 `forgotReturn` 验签后只查 id 与 expires 未过；②fork 定制格式（`838843077` 起签发）＝域分离密钥（HMAC 自 `JWT_SECRET` 派生）签名、载荷 `{purpose:'password-reset'}`＋标准 `sub/iss/aud/exp` 20 分钟，会话/激活 token 密码学上不可冒用；③U 新格式（2.26.3 起）＝直签 `{id, type:'forgot', expires}`＋`expiresIn:'20m'`，U 的 `forgotReturn` 要求 `type==='forgot'`、直接拒收格式①——上游选了「在途旧链接跨升级失效、用户重发」。fork HEAD 的 `verifyPasswordResetToken` 先试格式②、失败回退接受格式①（键集⊆`{id,expires,iat}`、expires 格式与窗校验），是 2026-11-12 fork 格式切换时为跨部署存活而建的桥，`tests/password-reset-token.test.ts` 有 pre-upgrade 接受用例背书。
  - **Q2 说明（两种处置的实际差别）**：保留回退＝零代码改动，格式①链接在部署后 20 分钟窗内照常可用且经 `iat` 吊销比较后一次性（首次使用写线、第二次同链接被拒）；删除回退＝删 `catch` 回退块（helpers `auth.service.ts:114-138`）并把测试中 pre-upgrade 接受用例改判为拒绝（legacy 拒绝用例与 `switchUser` 攻击用例仍通过）。差别只在一种情形出现：生产正运行格式①签发逻辑时，部署后 20 分钟内在途的格式①链接——保留则首次点击成功，删除则跳「Your password reset link has expired. Please try again.」须回重置页重发（自助恢复、无数据损失；且后端 `forgot` 仅 LOCAL、商户 GENERIC 共享账户根本没有重置路径）。若生产自 2026-11-12 起已部署含 `838843077` 的构建并持续运行至今，格式①链接不可能存在（其存活窗只有签发后 20 分钟），回退已是死代码，删除与上游处理一致；唯一保留理由是生产未部署过该提交或无法确认时的不对称成本（保留近零成本，误杀窗口仅 20 分钟且可自助恢复）。
- 2026-12-14 第 2 轮答复（用户确认）：生产构建**已经包含** `838843077`。据此 Q2 条件式推荐落定为删除旧格式回退层（与上游处理一致），连同 Q1/Q3/Q4/Q5 定案写入上方 Answer，本票 resolved。
