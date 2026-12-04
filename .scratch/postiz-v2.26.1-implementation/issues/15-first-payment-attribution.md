# 15: LeadJourney 订阅首次实付归因

**What to build:** 使用既有 LeadJourney 配置的运营人员能收到订阅首次正额实付的归因事件，并区分试用与普通续费。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [决定既有归因配置是否同时上报首次付费](../../postiz-v2.26.1-wayfinder/issues/18-attribution-first-payment.md#answer)

- [ ] 通过受控 Stripe webhook 和本地接收端，核对已配置的普通账户与商户共享账户各自首次实付时的 WonClient、结账用户当前邮箱和金额，载荷省略币种。
- [ ] 覆盖升级前注册、升级后从零元试用转为付费的订阅。首次实付沿用既有地址与密钥，各输入的原有支付转化按既定规则处理。
- [ ] 对零元试用、已经有正额付款的续费和未配置 LeadJourney 的场景核对接收次数为零。结果可由脱敏事件和接收记录对应。
