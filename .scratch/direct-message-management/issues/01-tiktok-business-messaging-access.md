# 01: TikTok Business Messaging 准入核实与申请路径

Type: research
Label: wayfinder:research
Status: resolved
Blocked by:

## Question

Postiz 现有 TikTok Business 开发者应用（`TIKTOK_BUSINESS_CLIENT_ID`，`tiktok.business.provider.ts` 的 `tt_user` OAuth＋发布 scope）要调用 Business Messaging API 还差哪些准入？逐项以官方一手文档定清：

1. 开发者侧：data security & privacy review（及美国账号适用的 US data security review）的门槛、材料、与 Business Messaging API access 的关系（是否取得 access 后现有 token 即可调用 `/business/message/*`，还是需要重新授权或新应用）；
2. 账号侧：Advanced Access 与 Verified Business Account（VBA）的判定字段（`/business/get/` 的 `has_advanced_access` 等）、账号主年龄条件、Open Beta 地区与 EEA/瑞士/英国排除对渠道过滤的影响；
3. 授权侧：Business Messaging 的 Authorization 流程与现有 `tiktok.com/v2/auth/authorize`＋`tt_user/oauth2/token` 流程的异同，token 有效期与刷新对私信收发的含义。

结论形态：官方式依据表（每项 URL＋短引）＋ coding 后用户在门户要完成的申请步骤清单（顺序、材料、责任人），供「提审交付标准」票引用。门户内该应用的实际状态代码不可见，明确标注为用户确认项。

## Answer

2026-12-15 研究完成，结论见 [01-tiktok-business-messaging-access.md](../research/01-tiktok-business-messaging-access.md)：现有应用与 token 机制（同一 account-holder 授权、`tt_user/oauth2/token`、`open_id→business_id`）可复用、无需新应用；但须先在门户通过 DSPR（2–4 周，无例外；美国注册账号另须 USDSR 7–10 工作日＋USDS Addendum，受限辖区主体/UBO 及 >25% 聚合持股可能不具美国资格，须用户自评）取得 Business Messaging scope，再让已连接用户重新授权授予私信 scopes（旧 token 缺 scope 不可直接用、refresh 不假定扩 scope），新 token 才能调 `/business/message/*`。账号资格＝Advanced Access 或 VBA＋账号主年满 18＋非 EEA/瑞士/英国，以 `/business/get/` 的 `has_advanced_access||is_business_account` 判定（需 `user.account.type` scope，官方口径含糊）。token 1 天/refresh 1 年与现有 23 小时硬编码一致，收信走 app 级 Webhook 订阅。存疑：注册地与年龄无官方查询字段（渠道过滤无法连接时预判）、VBA 的 `has_advanced_access` 是否必真、私信人类权限名↔机器 scope 精确映射，须以测试账号实测为准；门户实际状态为用户确认项。
