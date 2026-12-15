# 裁决 OAuth 与组织权限门禁

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

裁决 OAuth、组织成员与权限门禁类上游安全修复与定制组织模型的关系（条目见 [03 安全账本](03-security-fix-ledger.md)）：

- 批准用户须仍为活跃成员 token 才有效、成员移除/重加吊销 OAuth 授权（`14ea2c6c6`/`3fdc30779`），与定制商户共享账户（同一商户共用一个 Postiz 身份）、组织恢复、成员邀请/开户流程的语义冲突面；「成员移除」对共享账户意味着什么须场景化后请用户裁决（属③档，预期要问）。
- payment account 仅管理员可见（token 应答与 support chat）、billing sync/read 权限以 v2.26.4 最终树状态为准核定，与定制商户视角下「谁是管理员」的对应关系。
- `canSeeApiKey`（非超级管理员看不到平台超级管理员组织的 API key）与定制超级管理员门禁（v2.26.2 已合入的 gating）在 2.26.4 树上的叠加结果。
- autopost 套餐门禁（无 Auto Post 套餐不得创建/更新/激活 feed + 前端拒绝时保持表单）与定制商户套餐/积分口径是否一致，拒绝文案与表单状态的验收场景。
- 评论组织隔离（`b4603555b`）与定制日历线程搜索、评论区行为的边界：跨组织评论 id 的预期拒绝方式。
- OAuth 授权页图片仅回路径且须为组织自有媒体、`approved-apps` 字段收窄，采用后对定制 OAuth 应用列表与连接流程的影响面。
- 无 billing 时权限对齐（`5b91d7bb0`）与定制 tier 门控（可选服务缺席时的排期可用性）是否冲突。

HITL 会话：grilling + domain-modeling；③档冲突每项写清入口、同一输入两版结果、受影响历史数据与可选处理，再询问用户。

## Answer

溯源结论先行：本票 12 项的 HEAD 现状经 `v2.26.2` / `main@f937f05e7` / `v2.26.4` 三方代码树逐入口比对，全部是 v2.26.2 上游原样行为（fork 合并 v2.26.2 时保留），无一项是 fork 有意设计；防护均为上游 2.26.3/2.26.4 安全提交新增。fork 定制保留点仅两处实施细节（`channelLimit` 重构、邀请回执检查），不改变裁决本身。逐项裁决如下（场景见 [03 安全账本](03-security-fix-ledger.md) 对应条目，验收归 [10 收尾票](10-acceptance-gates-and-handoff.md) 门禁清单）：

- **Q1（S-V1/S-V2）整包采用上游、无商户共享账户豁免**：成员移除/重加时吊销其在本组织 OAuth 授权；`pos_` token 仅在批准用户仍为活跃成员时有效，且请求上下文 role 取真实成员角色（API-key 路径保持合成 SUPERADMIN，`x-postiz-org` override 不变——该逻辑 v2.26.2 上游已有）。实施时保留 fork 的 `acceptedOrganizationInvite` 回执检查。存量影响：已被移除成员的旧 token 在合并后立即失效、由 USER 成员批准的 OAuth 应用在管理类公开接口上收紧为真实角色，须重新授权；商户共享账户为组织 SUPERADMIN，正常流程从不移除它，实际不受影响。
- **Q2（S-V3/V4/V5、S-M2）采用上游管理员定义**：管理员 = 平台 `isSuperAdmin` 或组织 role ∈ {ADMIN, SUPERADMIN}。payment account（support chat 签名 `stripe_accounts`、OAuth 应答 `cus`）仅管理员可见；`GET /billing/` 补 ADMIN 守卫，`POST /billing/sync` 保持成员开放不变；`canSeeApiKey` 逐字采用上游（USER 不可见，平台超级管理员/组织 SUPERADMIN 可见，普通 ADMIN 仅当组织无平台超级管理员成员时可见——商户组织 ADMIN 仍可见、平台组织普通 ADMIN 失去可见）。术语记录（不改 `CONTEXT.md`）：组织 SUPERADMIN（组织 owner 角色，商户共享账户即此）≠ 平台超级管理员（`user.isSuperAdmin`，`createMaxUser` 平台组织）。
- **Q3（S-V6）采用上游门禁代码形态（C1），用户已确认生产未配置 `STRIPE_PUBLISHABLE_KEY`**：新增 `Sections.AUTO_POST`，创建需 WEBHOOKS+AUTO_POST、更新需 AUTO_POST、激活校验 AUTO_POST（暂停恒放行），前端被拒时保持表单。生产未配 Stripe 时门禁实际惰性（无 billing 早退分支授予 AUTO_POST、tier 回退 PRO 本就 `autoPost=true`）；存量已激活 feed 不受影响、继续运行。预授权回退分支：实施前核对候选环境，若未来启用 Stripe 且商户走父应用计费（SSO 组织定级回退 FREE），则 AUTO_POST 权益判定改挂商户权益源（实施票定义映射），拒绝形态不变、无须重议本票。
- **Q4（S-V7）整包采用上游评论隔离**：成员评论端点绑定当前组织（跨组织帖 id 返回 404），前端以 `user.orgId === organizationId` 判定成员、非成员改走公开评论端点；本组织与代入目标组织、日历线程搜索不受影响。
- **Q5（S-L2/L3/L4）三项逐字采用**：OAuth 同意页图片仅回 `path`；建/改 OAuth app 时图片须为本组织媒体（存量图片行不迁移，下次编辑保存时校验）；`approved-apps` 改字段白名单 `select`（前端不消费被删 token/clientSecret 字段，无可见变化）。
- **Q6（S-V10）采用上游早退分支 ADMIN 例外，保留 fork `channelLimit`**：无 billing 时请求 ADMIN section 的非管理员不再默认授予。CHANNEL 判定保留 fork 现行 `channelLimit` 重构原样（本文件内唯一 fork 定制 hunk，有额度测试覆盖），仅在其外叠加 Q3 的 AUTO_POST 分支与本项例外，实施时逐 hunk 核对、不得信任自动合并。当前生产未配 Stripe，该例外实际生效：USER 成员失去 ADMIN 类入口，商户共享账户（SUPERADMIN）不受影响；配 Stripe 后该分支惰性。

与 [04 身份票](04-identity-and-session.md) 在 `permissions.service.ts`、`users.repository.ts` 上存在次归属交叉，实施时按两票结论合并同一文件；本票无新增外部待验项、无 schema 变更。
