# 03: 商户登录与失效标签页恢复

**What to build:** 商户从父应用进入原共享账户，两个标签页可以分别使用不同组织。失效的组织选择或管理员代入能在发起页自动恢复。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** ready-for-agent

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [决定已选组织失效时商户怎样回到工作区](../../postiz-v2.26.1-wayfinder/issues/12-stale-organization.md#answer) · [决定代入目标失效后管理员怎样返回自己的身份](../../postiz-v2.26.1-wayfinder/issues/15-stale-impersonation.md#answer)

- [ ] 从受限第三方 Cookie 的嵌入页验证首次和再次 SSO、登录复用、标签页选择优先于旧 Cookie、无显式选择时使用首个有效成员组织。兑换失败保留既有会话。
- [ ] 令一页显式选择的组织失效。原请求返回 403 并带 reload 响应头，刷新或跳转前仅清除该页仍指向失效组织的选择并使对应旧 Cookie 过期。下一请求进入有效组织，被拒写入没有重发。
- [ ] 令代入成员失效。当前页自动回到管理员本人身份，清除失效代入和对应历史 Cookie。另一页的有效代入和登录继续使用。
- [ ] 覆盖只存标签页、只存旧 Cookie、两处并存及旧响应迟到的情形。以恢复后的页面、下一次实际请求及组织数据判定。
