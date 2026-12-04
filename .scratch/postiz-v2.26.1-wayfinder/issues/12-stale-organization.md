# 决定已选组织失效时商户怎样回到工作区

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-stale-organization)
Blocked by: 04

## Question

一个商户共享账户仍是 A、B 的成员。旧标签页停在刚被移除的 C；另一个标签页正在 B 工作。旧页刷新日历并读取渠道列表时，定制版在首个有效组织 A 继续，官方 v2.26.1 拒绝该次请求并要求重新加载。若 C 存在 sessionStorage，单独过期 cookie 后再加载仍会带上 C。

此次升级应怎样向商户呈现这次切换？可以显示「组织已失效」并让该标签页重选，或提示后按原有默认规则进入可用组织。需要明确当前请求何时停止、何时以新组织发起下一次请求，以及另一页和未提交编辑怎样处理。影响的是旧会话里已经失效的选择；从未选择组织时的既有默认规则已有约定。[同输入对照](../assets/identity-channels.md#同一个商户的两个标签页)

## Answer

组织选择失效时采用 v2.26.1 的自动恢复交互。商户在旧标签页请求组织 C 的日历或渠道时，服务端确认成员资格已失效，即以 `403` 结束原请求，返回 `reload: true` 并使旧的 `showorg` cookie 过期。页面依官方流程自动刷新；已有返回地址时直接前往该地址。商户无需确认或重选组织。[官方鉴权中间件](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/services/auth/auth.middleware.ts) · [官方页面响应处理](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/frontend/src/components/layout/layout.context.tsx)

刷新或跳转前，发起请求的标签页清除 `sessionStorage.showorg` 中仍指向 C 的值。清理仅针对这次被拒绝的组织选择；普通权限拒绝、代入失效或迟到的旧响应都应保留当前有效的组织选择。保留标签页的登录凭据和其他会话状态。[定制版请求头来源](https://github.com/chancetop-com/postiz-app/blob/8ee3daf4ae7fb671e371169478bb6ecde8410889/libraries/helpers/src/utils/custom.fetch.func.ts) · [代入目标失效的独立约定](15-stale-impersonation.md#answer)

重新载入后，由新请求按既有组织选择规则读取数据。例中 C 已清除，且没有其他显式选择，当前页进入首个有效组织 A；另一页仍使用自己选定的 B。未提交的编辑按普通页面刷新处理，原写入请求不会在恢复后的组织自动重发。[既有组织与会话约定](../../postiz-stable-merge/issues/03-sso-auth-contract.md#answer)

候选版本验收时，分别用仅在当前页保存 C、仅有旧 cookie C、两处都保存 C 的会话发起请求。检查首次请求以 403 结束，页面自动恢复，下一次请求不再携带 C、能读到 A 的渠道并稳定停留。另验返回地址分支也在跳转前清理、另一标签页仍读取 B，以及被拒绝的保存操作没有写入 A。以上场景待候选版本实测。
