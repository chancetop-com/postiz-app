# 核对商户身份、邀请与渠道回调在新版中的组织归属

Type: task
Labels: wayfinder:task
Status: open
Blocked by: 02

## Question

绘出旧版和目标版从父应用 SSO、普通登录、接受邀请、公开 Connect Link 到保存和重连渠道的组织选择。用同一商户两个标签页、过期的组织选择、已连及待选主页渠道等具体输入核对结果。定位认证回调、渠道配额、凭证刷新和权限回填在哪一步生效，同时检查禁公开自注册、密码重置用途隔离与品牌回调地址。有行为分歧时记录最小业务例子供用户决定。

以[商户登录](../../../tests/merchant-sso-routes.test.ts)、[邀请](../../../tests/session-org-invite.test.tsx)、[公开绑定](../../../tests/channel-public-connect-link.test.ts)及[历史凭证](../../../tests/channel-credentials.test.ts)为现有证据。
