# 裁决身份登录与会话

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决身份层上游安全修复与定制登录行为的冲突（账本中归属本票的条目见 [03 安全账本](03-security-fix-ledger.md)）：

- `?loggedAuth=` 只许移动端 `/provider/` 页的限制，与定制商户 SSO handoff、移动端/嵌入端登录路径是否兼容；同一登录链接在两版的落点差异须实测对比。
- httpOnly auth cookie 优先于 Authorization header（含 `/user/switch`），与定制 tab-scoped auth、`sessionStorage.showorg`、代入（impersonate）会话的优先级预期是否冲突。
- PoliciesGuard 对 `/auth/` 前缀的判定收窄，与定制路由（线程 id、组织恢复路径等）有无误伤面。
- OAuth 同意页 `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` 与 [CONTEXT.md](../../../CONTEXT.md) 定义的商户嵌入式访问（父应用嵌入）是否冲突；`/modal/:style/all` 例外在定制端是否成立。
- 邮件注册强校验（邮箱与密码）与定制端已关闭公开自注册（`1f9af02a3`）的关系：采用校验、保持关闭、或并存，选定后写明商户邀请/开户路径不受影响的证据要求。
- reset/activation/session token 用途分离与 365 天 JWT + `sessionsValidAfter` 的登录侧语义（迁移与在途 token 的兼容细节在 [09 数据库升级票](09-database-upgrade-and-tokens.md)，本票只定登录行为）。

按地图 Notes 三档规则处理：能共存的适配保留、属安全底线的直接采用修复、商户可见二选一的携场景问用户。本票是 HITL 会话：用 grilling + domain-modeling 推进，结论逐项写回本票 Answer（采用/适配/升级待问及场景）。

## Answer

逐项裁决如下（验收场景细节见 [03 安全账本](../assets/03-security-ledger.md) 对应 S 条目；迁移与在途令牌细节归 [09 数据库升级与在途令牌](09-database-upgrade-and-tokens.md)）：

- **S-C1 `loggedAuth`（①适配共存）**：在 fork `customFetch` 增加上游同款路径门控——仅当 `window.location.pathname.startsWith('/provider/')` 时才读取 `?loggedAuth=`。保留 fork 既有优先级（显式 `auth` 参数/sessionStorage 会话覆盖 `loggedAuth`）。依据：全仓仅移动端桥页 `provider/[p]/page.tsx` 生成/依赖该参数；商户 SSO handoff 走 `auth_code/token` 另一参数，不受影响；fork `proxy.ts` 已无 `loggedAuth`→cookie 逻辑，无动作。验收：非 `/provider/` 页带他人 `loggedAuth` 的请求不附带该 token，`/provider/<p>` 带本人 token 照常工作。
- **S-C2 cookie 与 header 优先级（③档，用户 2026-12-14 选定混合规则）**：现状前提为 fork 主会话是标签页 `sessionStorage` 中的 JWT 经 `auth` 请求头传输（无状态），登录不再写入 auth cookie，后端仅在无 header 时以 cookie 兜底读旧版（365 天）遗留 cookie。裁决：header 与 cookie 双凭据并存且解析为不同用户时拒绝（403）并清除 legacy auth cookie；单通道或同 id 照常放行。`AuthMiddleware` 与 `/user/switch` 的 `getRequestUserId` 适用同一规则（后者冲突时返回 null 拒绝切换）。商户共享账户经 SSO 换发的新标签页会话不再被旧 cookie 拽回旧账号（代入 impersonate 走独立 `impersonate` 头，不受本裁决影响）。验收：双凭据不同用户 → 403 且响应清 cookie；仅 header（移动端/SSO）、仅 cookie（legacy）、双凭据同 id 三种情形照常放行。
- **S-C4 PoliciesGuard（①已同，无动作）**：HEAD 已是 `request.path.startsWith('/auth/')`，与上游最终态一致（含两个 integrations skip 与上游相同），线程 id 含 `auth-x` 子串不再误跳过策略；仅需 guard 单测回归。
- **S-H1 防框头（③档，用户 2026-12-14 选定收窄版）**：全站发 CSP `frame-ancestors 'self' <FRAME_ANCESTORS_EXTRA>`，不发与名单冲突的 `X-Frame-Options: SAMEORIGIN`；`/modal/:style/all` **不保留**上游 `docs.postiz.com` 例外，走同一全局规则（fork 内 modal 仅同源 `_blank` 打开，顶层不受影响；商户父应用内嵌导航到 modal 页由父名单放行）。配置契约：环境变量 `FRAME_ANCESTORS_EXTRA` 为空格分隔的完整 origin 列表（scheme://host[:port]，无路径/通配符），为空仅 `'self'`；生产值 `https://merchant.connexup-dev.net`（父应用），子应用 `postiz.connexup-dev.net` 为 `'self'` 本体——上游原样 `'self'` 会使该父子域名嵌入被浏览器拒绝，本裁决即为避免此误伤。前端 `headers()` 读取该变量拼装名单（改值后重启前端生效）；仓库 nginx 的 `frame-ancestors *` 同步删除/收紧为同一名单，单一事实来源以应用响应头为准；`/uploads/` 的 `frame-ancestors 'none'` 不动。验收：构建后实测响应头为 `frame-ancestors 'self' https://merchant.connexup-dev.net`，父应用 iframe 内嵌与 OAuth 同意页可渲染、任意其他跨站框入被拒。实施阶段须在 fbr env project 完成该变量注入（coding 阶段一并做，见 Comments 第 2 轮答复），并在实施交付的部署手册中写明（归 [10 收尾票](10-acceptance-gates-and-handoff.md) 交接清单）。
- **S-L5 `getUserByEmail` 精确匹配（②安全底线直接采用）**：采用上游适配——`findMany`（`take: 50`）后大小写不敏感精确比较，消除 Postgres ILIKE 下 `%`/`_` 通配符命中；HEAD 已有的 `providerName: LOCAL`、`deletedAt: null` 过滤与 picture select 保留不变。
- **S-L6 注册校验（②安全底线直接采用并保持关闭）**：`CreateOrgUserDto` 的 email/password `@ValidateIf` 改为 `o.provider === 'LOCAL' || !o.providerToken`；同时保持 `SELF_REGISTRATION_ENABLED=false` 与 `requireRegistrationEnabled` 公开自注册关闭不变（父应用开户）。证据要求：DTO 校验单测（`LOCAL`+任意 providerToken+缺失/非法邮箱或空密码 → 400），且商户邀请登录/`acceptInvite` 与商户 SSO 开户（`@sso.merchant` GENERIC 用户走 repository 直建、不经 DTO）回归通过（`tests/auth-standard-routes.test.ts` 等口径）。
- **S-M3/S-M4/S-T1/S-T2 token 语义（②安全底线，fork 机制适配）**：保留 fork 已有的用途分离机制（重置 token 域分离密钥 + `purpose`、会话 token 形状校验），不叠加上游 `type` 字段判定。在此基础上补齐：`signJwt` 以 365 天过期签发（剔除旧 `iat/exp` 后透传 `expiresIn: '365d'`，存量无 exp token 在列为空时仍放行）；`activateUser`/`updatePassword` 写 `sessionsValidAfter = now`；`AuthMiddleware` 在已激活检查后、代入（impersonate）分支前以 `issuedBefore(payload, user.sessionsValidAfter)` 拒绝先前签发的会话 token（代入管理员自身 token 同样受其自身吊销线约束，商户用户改密不影响管理员的代入会话）；`forgotReturn` 增加 fork 重置 token `iat` 与 `sessionsValidAfter` 的比较（`issuedBefore`）实现 20 分钟一次性。登录侧效果：激活/改密使该 LOCAL 用户先前签发的全部 token（各标签页、移动端）失效，须重新经邮箱登录或商户 SSO 换发；升级瞬间列为 NULL 不批量失效，在途旧格式重置链接与迁移兼容细节归 09 票。验收按账本 S-M3/S-M4/S-T1/S-T2 场景（需库）。

## Comments

- 2026-12-14 认领本票（前置 01/02/03 均已 resolved，本票为 frontier 首张）。已按地图三档规则分类，①②档为拟定案（待用户确认共享理解后写入 Answer），③档携场景待问：

  ①档（适配共存，不问）：S-C1 `loggedAuth` 仅在 `customFetch` 增加 `/provider/` 路径门控（全仓仅移动端桥页 `provider/[p]/page.tsx` 生成/依赖 `?loggedAuth=`，商户 SSO 走 `auth_code/token` 另一参数，门控后桥页不变、非 `/provider/` 页忽略该参数）；S-C4 HEAD 已与上游同为 `startsWith('/auth/')`，无动作仅回归；S-T1/S-T2 保留 fork 域分离重置 token + `verifySessionJWT` 形状校验，不叠加上游 `type` 字段（等价语义见 03 账本）。
  ②档（安全底线直接采用，不问）：S-L5 `getUserByEmail` 采用上游精确匹配适配（HEAD 已有 `LOCAL`+`deletedAt` 过滤，仅改通配符语义）；S-L6 DTO 采用 `provider === 'LOCAL' || !providerToken` 恒校验并保持 `SELF_REGISTRATION_ENABLED=false` 公开自注册关闭，证据要求为 DTO 单测 + 商户邀请登录/`acceptInvite` 与商户 SSO 开户回归（`auth-standard-routes` 等）；S-M3/S-M4 采用 365 天会话过期、`activateUser`/`updatePassword` 写 `sessionsValidAfter`、中间件在代入分支前以 `issuedBefore` 拒绝旧 token、`forgotReturn` 增加 fork 重置 token `iat` 与吊销线比较实现一次性（升级瞬间列为 NULL 不批量失效，迁移细节归 09）。
  ③档（待用户裁决，2026-12-14 第 1 轮 grilling 已提出）：S-C2 cookie 与 header 双凭据优先级（含 `/user/switch` 的管理员 id 来源）；S-H1 防框头与商户父应用 iframe 嵌入的范围（`/modal/:style/all` 例外为其后继问题，待本项定案后下一轮）。
- 2026-12-14 第 1 轮答复（用户确认）：S-C2 采用混合规则——header 与 cookie 双凭据并存且解析为不同用户时拒绝（403）并清除 legacy auth cookie，单通道或同 id 照常；`/user/switch` 的 `getRequestUserId` 同规则。现状澄清：fork 主会话为 `sessionStorage` 中的 JWT 经 `auth` 请求头传输（标签页级、无状态），后端不再写入 auth cookie，仅 header 优先、cookie 兜底读旧版（365 天）遗留 cookie，登出时清空。S-H1 用户提供部署事实：父应用为 `https://merchant.connexup-dev.net`、子应用为 `postiz.connexup-dev.net`；收窄版推荐（全站 CSP `frame-ancestors 'self' <父应用 origin 白名单>`、不发冲突的 `X-Frame-Options`、nginx `*` 同步收紧、白名单走环境配置）尚未确认，待向用户说明原样采用上游对该父子域名嵌入的实际影响后裁决。modal 例外作为后继问题，待 S-H1 主项定案后下一轮（modal 页在 fork 内仅同源 `_blank` 打开，见 `public.component.tsx:891`）。
- 2026-12-14 第 2 轮答复（用户确认）：S-H1 收窄版配置契约定案——变量名 `FRAME_ANCESTORS_EXTRA`（空格分隔的完整 origin 列表，无路径/通配符，为空仅 `'self'`），实施阶段在 fbr env project 注入（生产值 `https://merchant.connexup-dev.net`）并由前端 `headers()` 消费、改值后重启前端生效，验收以响应头实测为准。用户要求：实施（coding）阶段把 env project 注入一并完成；最终交付一份部署手册说明部署要做什么（具体形态归收尾票 10 的交接清单，本图只登记要求，部署本身按地图 Destination 归实施 effort）。
