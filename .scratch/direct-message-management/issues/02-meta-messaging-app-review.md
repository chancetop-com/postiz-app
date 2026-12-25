# 02: Meta 消息权限提审要求与演示标准

Type: research
Label: wayfinder:research
Status: resolved
Blocked by:

## Question

私信收件箱＋私信自动化（欢迎语/关键词）在 Meta 三列（Facebook Page、Instagram Facebook Login、Instagram Instagram Login）各需申请哪些权限/功能，审核如何判定通过？以官方一手文档定清：

1. 权限清单与归属：`pages_messaging`、`instagram_manage_messages`、`instagram_business_manage_messages`、`pages_manage_metadata`（现有自动化动作绑定）是否必需；展示发信人资料若需 Business Asset User Profile Access 功能，其申请条件与之关系；
2. 前置条件：Business Verification、Advanced Access、App 模式与演示资产（App 角色账号、测试 Page/专业账号）要求；结合本仓 12-07 手册（`META_WEBHOOK_VERIFY_TOKEN` 留空时四条消息权限不申请、填上即须再过一轮 App Review；上一轮驳回主因是演示不合格）的现状，指出 coding 交付时须满足的技术前提（环境变量两段式、按已授 scope 门控功能）；
3. 演示与文案：每条权限的用途说明写法（接口→不做什么→视频看什么）、录屏步骤应覆盖的真实用户旅程（授权→连接→外部发私信→收件箱实时出现→窗口内回复送达；自动化的欢迎/关键词触发演示）；
4. 数据合规：Data Handling 问卷对私信内容/发信人 ID/媒体须声明的事项、数据删除义务与回调、Human Agent 功能的 App Review 前提与「禁自动化」红线在代码中的强制点。

结论形态：分渠道权限表＋演示脚本要点＋coding 验收前提清单，供「提审交付标准」票引用。

## Answer

2026-12-15 研究完成，结论见 [02-meta-messaging-app-review.md](../research/02-meta-messaging-app-review.md)：三列消息权限与现有代码 `optionalScopes` 分列完全对齐（FB Page 必需 `pages_manage_metadata` 三重依赖；IG(Facebook Login) 必需 `instagram_manage_messages`＋`pages_manage_metadata`；IG(Instagram Login) 仅 `instagram_business_manage_messages`，不应申请 `pages_manage_metadata`）。对外服务须逐条 Advanced Access＋Business Verification；头像展示走 User Profile API 另需 BAUPA 功能（仅显用户名/姓名＋scoped ID 可不提）。提审成败在一镜到底真人旅程录屏（授权→连接→外部发信→实时出现→窗内回复送达，自动化 30 秒内响应），human_agent 标签仅真人、自动化禁用须代码级门控；Data Handling 问卷、年度 Checkup 与 HTTPS 删除回调为必备。仅验证回调时启用 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY`，私信保持关闭或只收。任一功能进入完整模式都会请求对应的 Meta 消息权限，详见[部署手册](../deployment.md)。存疑项（BAUPA 对客户 Page 覆盖、删除回调 ID 映射等）见研究文件文末。
