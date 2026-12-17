# TikTok 私信准入现状核对指南

**交付时的申请状态与拟覆盖市场均未核实。** 门户权限、历史 intake、DSPR、USDSR、Addendum、申请人资格及账号实授权限也都未验证。请应用负责人在准备提交时按本页只读核对，决定下一步。本次没有访问门户或邮箱。

[状态决策](issues/11-tiktok-application-status.md) · [准入路径](issues/01-tiktok-business-messaging-access.md) · [提审手册](permission-requests.md)第 7、10 节

## 1. 门户持有人只读核对

进入 My Apps，打开与现用 `TIKTOK_BUSINESS_CLIENT_ID` 对应的 Business 应用。在应用详情和 Scope of permission 记录下列状态。不要复制应用 ID、密钥、令牌或真实回跳地址。核对时不编辑权限、不提交、不新建应用。

| 核对对象 | 可记录的结果 |
| --- | --- |
| 应用审批 / Verification Status | approved、pending、rejected、其他或未确认 |
| Business Messaging、TikTok Accounts | 分别填写已勾选、未勾选或未确认。另查是否已有对应批准 |
| Basic Information | logo 是否已上传，HTTPS 回跳地址是否与现有授权流程一致，包括末尾斜杠 |
| Accounts API Access Application Form | 已被要求补交、已完成、未触发或未确认。不要为了检查而提交一次权限变更 |

## 2. 原申请联系人核对邮件

由当时填写 intake 的联系人查找最新一轮来往。若找不到邮箱或记录，填「未查到」，保留申请状态未知。不要推断为未申请，也不要转发邮件正文或问卷。

- DSPR DDQ 可搜索 `TikTok/ByteDance Third-Party Due Diligence Questionnaire`。
- USDS VAQ 可搜索 `A questionnaire request from TikTok U.S. Data Security Inc.`。
- 补查 `Business Messaging`、`DSPR`、`USDSR` 与 `Addendum`。

分开记录 intake、两套问卷与各自批准通知的日期、待提交期限或当前补件类别。协议另记待签、已签日期或未确认。收到问卷不代表通过审核。

## 3. 业务和合规负责人确定市场

选择仅非美国、包含美国注册账号或待定。本批次排除 EEA、瑞士和英国注册账号。美国范围未确认时保持关闭。非美路径需确认 DSPR，含美路径还需另查美国申请资格、USDSR 与 USDS Addendum。

如拟含美国，合规负责人按提交时有效的适用规则自行核对下列问题。仅记录结论，不提供股权表、证件、问卷或个人资料。

1. 开发主体是否位于受限辖区或受其法律管辖？
2. 最终受益人（UBO）是否涉及受限辖区？
3. 涉及受限辖区的聚合持股是否超过 25%？

命中风险项时先核实资格。内部结论可填「可继续美国审核」「仅非美」或「尚待核实」。自评不能代替平台核准。

## 4. 核对记录

| 项目 | 2026-12-16 交接状态 |
| --- | --- |
| 核对日期、责任人 | 待持有人填写 |
| 应用审批、logo 与回跳地址 | 未核实 |
| Business Messaging、TikTok Accounts、Accounts API 表单 | 未核实 |
| intake、DSPR DDQ 最新状态与期限 | 未核实 |
| 拟覆盖市场、美国申请人资格 | 未核实 |
| USDSR、VAQ、Addendum 各自状态 | 未核实 |
| 授权测试与实授权限核对 | 未执行 |
| 下一步与负责角色 | 应用负责人召集持有人完成只读核对，之后再决定是否提交 |

## 5. 按已核实的状态决定后续动作

| 结果 | 对应安排 |
| --- | --- |
| 应用尚未批准 | 先核对应用本身的审核要求 |
| 已批准且明确从未提交 intake | 市场决策完成后准备 DSPR 首次申请 |
| 已提交 intake，问卷或补件未完成 | 继续原轮次，按通知期限处理 |
| DSPR 已通过，尚缺 Business Messaging 权限 | 核实 Accounts API 表单与所需权限，按实际功能准备申请 |
| 后续增加美国账号 | 重新核实申请资格，增补市场并核对 USDSR 和协议签署 |
| 对应市场、应用和权限均获批准 | 按[提审手册](permission-requests.md)第 7.4 节在完整模式下重授权，核对用户同意与 `token_info` 返回的有效权限及实际收发 |

## 提交前复核的官方资料

- [Business Messaging 准入与地区要求](https://business-api.tiktok.com/portal/docs/access-to-business-messaging-api/v1.3)
- [应用权限](https://business-api.tiktok.com/portal/docs/app-permissions/v1.3)
- [DSPR](https://business-api.tiktok.com/portal/docs/data-security-and-privacy-review/v1.3)
- [美国申请资格、USDSR 与 Addendum](https://business-api.tiktok.com/portal/docs/us-data-security-review/v1.3)
- [账号资料及 Accounts API 申请条件](https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3)
