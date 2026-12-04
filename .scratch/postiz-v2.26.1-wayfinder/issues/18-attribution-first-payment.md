# 决定既有归因配置是否同时上报首次付费

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-attribution-first-payment)
Blocked by: 06

## Question

同一实例配置了 Stripe 和 LeadJourney 注册回传。一个满足归因条件的试用客户完成首笔非零支付时，定制基线仅走原有的支付转化逻辑；新版还会向已配置的 LeadJourney 地址投递 `WonClient` 事件，数据包含邮箱和付款金额。商户 SSO 的邮箱可能是由商户标识生成的内部地址。现网是否启用这一配置、是否有此类交易尚待核实。

已有注册回传配置是否应自动涵盖首次付费事件与这些字段？或应另外启用首次付费回传，并明确哪些身份适合发送？需记录普通邮箱、商户共享账户、零元交易与续费的预期结果，并用模拟接收端验收。

## Answer

用户决定沿用官方 v2.26.1。实例已配置 LeadJourney 注册回传地址和密钥时，Stripe 首次实付也复用这组配置。付款回传无需单独开启。每份 Postiz 订阅首次实付时，按订阅元数据中的结账用户查询其当前 Postiz 邮箱。普通邮箱和商户共享账户的内部邮箱都按同一规则处理。LeadJourney 收到事件类型 `WonClient`、邮箱 `email` 和金额 `revenue`，载荷中无币种。

这条规则也覆盖升级前已注册、升级后才从试用转为付费的账户。无需历史注册回传成功，也无需点击 ID。零元试用账单跳过，已有更早正额付款的普通续费跳过。现网是否启用了这组配置、是否有符合条件的交易，本轮未核实。[既有归因与商户邮箱的来源](../assets/upstream-surfaces.md) · [官方首次付费筛选与原支付转化调用](https://github.com/gitroomhq/postiz-app/blob/v2.26.1/libraries/nestjs-libraries/src/services/stripe.service.ts#L1562-L1615) · [官方 LeadJourney 配置与载荷](https://github.com/gitroomhq/postiz-app/blob/v2.26.1/libraries/nestjs-libraries/src/services/attribution/providers/leadjourney.provider.ts#L22-L59)

### 模拟接收端结果

用同一组合成账单分别执行定制基线 `8ee3daf4` 和官方 `12e34e52` 的首次付款筛选方法。模拟 Stripe 订阅、已付发票和 Postiz 用户查询；用内存接收端捕获官方回传方法发出的 POST。下列每个场景均输入一次付款成功事件对应的发票。首付金额为 12.34 美元，先前只有一张零元账单。

| 场景 | 定制基线的 LeadJourney 回传 | 官方 v2.26.1 的 LeadJourney 回传 |
| --- | --- | --- |
| 普通邮箱首次实付 | 0 条 | 1 条，`WonClient`、`buyer@example.test`、`12.34` |
| 商户共享账户首次实付 | 0 条 | 1 条，`WonClient`、`demo@sso.merchant`、`12.34` |
| 零元试用账单 | 0 条 | 0 条 |
| 同一订阅已有正额付款，本期续费 | 0 条 | 0 条 |
| 未配置 LeadJourney，普通邮箱首次实付 | 0 条 | 0 条 |

两版的原支付转化在三个首次实付场景均调用一次，在零元和续费场景均跳过。实施阶段用候选合并提交经 Stripe webhook 入口重跑同一矩阵，把结果交给[确定候选版本的回归证据与放行条件](08-acceptance.md)。
