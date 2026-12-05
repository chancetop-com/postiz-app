# 04: 普通登录、组织邀请与旧改密链接

**What to build:** 已有用户可以登录 Postiz、在受邀标签页按指定角色加入组织，并使用尚在有效期内的历史链接完成改密。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer)

- [x] 从独立窗口走已有账户的邮箱、标准 OAuth 登录和既有激活流程。公开自注册继续关闭，商户 SSO 的既有开户路径独立工作。
- [x] 从邀请链接分别用密码、OAuth 和已有会话接受。核对收件邮箱、邀请有效期、角色、目标组织、实际成员行及另一页的组织。重复接受不重复建成员，失效邀请不改变归属。
- [x] 用当前和历史改密链接核对有效期内、到期边界及过期的结果，验证改密凭据只用于改密、合法登录会话仍可用。记录正常入口的用户反馈和凭据用途判定。

## Answer

### 发现与修复

1. **改密入口反馈缺陷（`apps/frontend/src/components/auth/forgot-return.tsx`）**：`ForgotReturn.onSubmit` 在判断 `if (!reset)` 前就调用了 `setState(true)`，导致过期或无效改密链接返回 `{ reset: false }` 时界面切换到成功文案（`We successfully reset your password...`），且未重置 `loading`。已调整为仅在 `reset` 为真时切换成功状态，失败时保持表单并显示 `Your password reset link has expired. Please try again.`，同时 `setLoading(false)`。新增组件测试 `tests/forgot-return.test.tsx`（先红后绿）。
2. **标准登录与 OAuth 交接测试适配（`tests/auth-standard-routes.test.ts`）**：
   - `AuthController.login` 与 `AuthController.register` 在异常时按 `PSA-2026-X4710P` 显式调用 `.type('text/plain')`，更新了测试的 `recordedResponse()` 桩并断言 `state.contentType === 'text/plain'`。
   - `AuthService.loginOrRegisterProvider` 按 `PSA-2026-6B4FK5` 从 `ioRedis` 读取 `providerToken:<provider>:<id>` 1 小时交接凭据，测试补充了 `ioRedis` 内存替身并新增 `rejects a provider login whose Redis handoff token is missing or expired` 用例。

### 契约核对与测试证据

- **普通登录、标准 OAuth、激活与公开自注册关闭**：`SELF_REGISTRATION_ENABLED = false` 继续关闭公开 `LOCAL` / `GENERIC` 自注册（403 `text/plain`）；已有账户邮箱登录、OAuth `state` + `oauth-state-token` 往返与 `providerToken` Redis 交接、账户激活与商户 `/auth/sso` 独立工作（`tests/auth-standard-routes.test.ts`、`tests/oauth-session-roundtrip.test.ts`、`tests/merchant-sso-routes.test.ts`）。
- **组织邀请接受**：密码登录、标准 OAuth 登录与已有会话（`/user/join-org`）均校验签名、有效期与收件邮箱（大小写不敏感，不匹配/缺失/过期/无效不建成员），按邀请角色加入目标组织并在当前标签页返回 `showorg`，重复接受不重复建成员，另一标签页的 `sessionStorage` 隔离不受影响（`tests/auth-standard-routes.test.ts`、`tests/session-org-invite.test.tsx`；数据库层 `tests/accepted-invitations.test.ts` 需 `DATABASE_URL`）。
- **改密凭据用途隔离与新旧链接**：当前 20 分钟专用重置令牌（`purpose: 'password-reset'` + 派生密钥）与未过期的历史改密链接均可在有效期内完成改密并在到期边界拒绝；改密令牌（即使携带用户形态字段）被 `AuthService.verifySessionJWT` 拒绝，无法建立登录会话，而合法登录会话与管理员代入仍可用（`tests/password-reset-token.test.ts`、`tests/forgot-return.test.tsx`）。

### 验证命令与结果

- `NOT_SECURED= pnpm exec vitest run tests/auth-standard-routes.test.ts tests/oauth-session-roundtrip.test.ts tests/password-reset-token.test.ts tests/session-org-invite.test.tsx tests/forgot-return.test.tsx tests/merchant-sso-routes.test.ts` -> **6 files, 125 passed, 0 failed** (exit 0)
- `pnpm typecheck` (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`) -> **passed** (exit 0)
