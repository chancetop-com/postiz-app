# 15: LeadJourney 订阅首次实付归因

**What to build:** 使用既有 LeadJourney 配置的运营人员能收到订阅首次正额实付的归因事件，并区分试用与普通续费。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [决定既有归因配置是否同时上报首次付费](../../postiz-v2.26.1-wayfinder/issues/18-attribution-first-payment.md#answer)

- [x] 通过受控 Stripe webhook 和本地接收端，核对已配置的普通账户与商户共享账户各自首次实付时的 WonClient、结账用户当前邮箱和金额，载荷省略币种。
- [x] 覆盖升级前注册、升级后从零元试用转为付费的订阅。首次实付沿用既有地址与密钥，各输入的原有支付转化按既定规则处理。
- [x] 对零元试用、已经有正额付款的续费和未配置 LeadJourney 的场景核对接收次数为零。结果可由脱敏事件和接收记录对应。

## Answer

沿用基线 `4af8e02e` 中已合入的官方 v2.26.1 归因实现（`libraries/nestjs-libraries/src/services/stripe.service.ts` 中的 `trackConversion` / `attributePurchase`，以及 `libraries/nestjs-libraries/src/services/attribution/providers/leadjourney.provider.ts` 中的 `LeadJourneyProvider.purchase`），并在 `tests/first-payment-attribution.test.ts` 通过受控 `POST /stripe`（`StripeController` -> `PaymentService` -> `StripeService` -> `AttributionService` -> `LeadJourneyProvider`）与本地 HTTP 接收端（`127.0.0.1`）完成 5 项场景回归：

1. **普通账户首次实付**（`buyer@example.test`、`amount_paid: 1234`）：本地接收端收到 1 条 `POST`（`Authorization: Bearer lj-secret-ticket15`、`{"type":"WonClient","email":"buyer@example.test","revenue":12.34}`，无 `currency` 字段），`TrackService.track` 调用 1 次（`TrackEnum.Purchase`）。
2. **商户共享账户升级前 `$0` 试用转首次实付**（`demo@sso.merchant`、已有 `$0` `in_merchant_trial_0`）：本地接收端收到 1 条 `POST`（`{"type":"WonClient","email":"demo@sso.merchant","revenue":12.34}`，无 `currency` 字段），`TrackService.track` 调用 1 次。
3. **零元试用账单**（`amount_paid: 0`）：本地接收端收到 0 条，`TrackService.track` 调用 0 次。
4. **已有正额付款后的续费账单**（`in_first_paid` 在前、`in_renewal_2` 在后）：本地接收端收到 0 条，`TrackService.track` 调用 0 次。
5. **未配置 LeadJourney 的首次实付**（未设置 `LEADJOURNEY_POSTBACK_URL` / `LEADJOURNEY_POSTBACK_SECRET`）：本地接收端收到 0 条，`TrackService.track` 仍调用 1 次。

验证命令与结果：
- `NOT_SECURED= pnpm exec vitest run tests/first-payment-attribution.test.ts`：exit 0，1 test file / 5 passed。
- `pnpm typecheck`（frontend + backend + orchestrator）：exit 0。
