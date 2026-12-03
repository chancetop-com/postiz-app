# 核对商户身份、邀请与渠道回调在新版中的组织归属

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Codex
Blocked by: 02

## Question

绘出旧版和目标版从父应用 SSO、普通登录、接受邀请、公开 Connect Link 到保存和重连渠道的组织选择。用同一商户两个标签页、过期的组织选择、已连及待选主页渠道等具体输入核对结果。定位认证回调、渠道配额、凭证刷新和权限回填在哪一步生效，同时检查禁公开自注册、密码重置用途隔离与品牌回调地址。有行为分歧时记录最小业务例子供用户决定。

以[商户登录](../../../tests/merchant-sso-routes.test.ts)、[邀请](../../../tests/session-org-invite.test.tsx)、[公开绑定](../../../tests/channel-public-connect-link.test.ts)及[历史凭证](../../../tests/channel-credentials.test.ts)为现有证据。

## Answer

从两个固定修订核对了父应用 SSO、邮箱及 OAuth 登录、组织邀请、第三方应用同意、仪表盘和公开链接的渠道归属。普通页面在当前请求解析成员组织；仪表盘回调和公开链接分别取发起授权、签发链接时的组织。定制版公开选页在确认时才写入签发组织。证据记录了品牌回调、渠道配额、重连和旧令牌权限补录各自的检查时点。[两版入口、旧行与验收证据](../assets/identity-channels.md)

在定制基线运行 7 个文件中的 19 个具名用例，全部通过。另在相同替身输入下执行两版的组织选择、渠道列表和 YouTube 回调代码，确认了四项需要分别讨论的交互。[决定已选组织失效时商户怎样回到工作区](12-stale-organization.md) · [决定新连 YouTube 时没有频道应保留什么](13-youtube-empty-account.md) · [决定历史 YouTube 待选渠道怎样继续选择](14-youtube-pending-selection.md) · [决定代入目标失效后管理员怎样返回自己的身份](15-stale-impersonation.md)

旧库受影响数量、真实父应用和第三方授权、最终合并提交的安全回归仍待实施阶段验证。[候选版本的放行条件](08-acceptance.md)
