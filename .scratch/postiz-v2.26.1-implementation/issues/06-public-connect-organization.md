# 06: 公开 Connect Link 跨组织绑定

**What to build:** 组织 A 发出公开渠道授权链接后，匿名收件人或正在使用组织 B 的收件人均可授权给 A，并在多步流程中确认具体主页。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer)

- [x] 通过支持的公共 API 和 MCP 入口签发链接。从同意页分别验证继续、取消、重试、过期和返回原站点的行为。
- [x] 分别走单步及多步授权。多步在确认选择前不落绑定，放弃后渠道数保持原值。确认后只在签发组织 A 查到选中的平台账户，B 的原标签页仍可使用。
- [x] 在最终保存处核对现有绑定、重连与最后一个渠道名额。用两次并行确认核对实际占用，记录拒绝或重试后的页面反馈及双方组织的最终记录。

## Answer

Verified and fixed public Connect Link cross-organization binding on `2.26.1` (`07f1008a32bd26012ee0c4d5ae3806b70fbe6fc5`):

- **Public API & MCP issuance + consent page (`ConnectLink`)**:
  - `PublicIntegrationsController.createConnectLink` and `IntegrationConnectTool` issue 1-hour links (`connectLink:<token>` in Redis) for eligible platforms (including outside-6 platforms) and reject unsupported platforms and invalid/fragment `redirectUrl`s.
  - `ConnectLink` renders the read-only consent view (`redirectTo` host notice, close-to-cancel notice), handles continue (`POST /integrations/public/connect/:token`), plan-limit retry, and expired tokens (initial 404 or 404 on continue via `mutate()`).
- **Single-step & multi-step authorization (`NoAuthIntegrationsController`, `IntegrationService`, `ContinueIntegration`)**:
  - Fixed `tests/channel-public-connect-link.test.ts` test double for `NoAuthIntegrationsController.finishOAuth` (`getIntegrationByInternalId` + `permissionsService.check` / `channelLimit` introduced in the v2.26.1 merge).
  - Multi-step authorization (`stageConnectLinkPages`) stages candidate pages in Redis (`connectSelection:<state>:<id>`) without writing to DB until `completeConnectLinkPage` is confirmed; abandoning leaves 0 channels and allows restart/retry.
  - Both anonymous recipients and recipients signed into Org B (`sessionStorage.auth` / `sessionStorage.showorg = 'org-b'`) bind the selected account solely to issuing Org A (`link.org`), while Org B's `sessionStorage` remains intact and `returnURL` query parameters are preserved on redirect/cancel.
- **Final save, reconnect, and last-slot concurrency (`IntegrationRepository.createOrUpdateIntegration` + `ContinueIntegration`)**:
  - Verified existing integration / reconnect bypasses new-slot consumption when at `channelLimit`, while new bindings serialize on `SELECT ... FROM "Organization" ... FOR UPDATE` and enforce `channelLimit`.
  - Concurrent multi-step confirmations racing for the last slot (`channelLimit = 1`) result in 1 fulfillment in Org A, 1 rejection (`400`, `This workspace has reached its channel limit`) with Redis selection restored for retry, and 0 channels in Org B.
  - `ContinueIntegration` displays `role="alert"` feedback and keeps the chooser open for retry when no `returnURL` is present, or redirects to `returnURL` with `msg=...` when present, leaving Org B's session intact.

### Verification Commands & Results
- `NOT_SECURED= pnpm exec vitest run tests/channel-public-connect-link.test.ts tests/channel-multistep-binding.test.ts tests/channel-multistep-selection.test.tsx tests/channel-connect-consent.test.tsx tests/channel-connect-callback.test.tsx tests/channel-connect-timezone.test.tsx` -> **6 test files passed, 89 tests passed (0 failed)**.
- `pnpm typecheck` -> **exited with code 0** (`typecheck:frontend`, `typecheck:backend`, `typecheck:orchestrator`).
