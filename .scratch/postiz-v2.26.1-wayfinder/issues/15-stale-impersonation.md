# 决定代入目标失效后管理员怎样返回自己的身份

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-stale-impersonation)
Blocked by: 04

## Question

全局管理员正在代入一名成员，随后该成员关系被删除。管理员回到仍开着的标签页读取渠道列表，定制版以管理员自己的身份选择可用组织并继续；官方 v2.26.1 返回 403、清除代入 cookie 并要求重新加载。定制版还可能在当前标签页保有原代入值。

本次访问要如何提示管理员身份已改变？是在清除失效选择后明确提示并返回管理员工作区，还是停在提示页，待管理员确认或重选后再进入？请确定旧标签页及历史 cookie 的恢复方式。此处是临时代入已有成员的界面，与永久交换登录身份的隐藏入口无关。[已结束代入的对照](../assets/identity-channels.md#同一个商户的两个标签页)

## Answer

本次合并跟随官方 v2.26.1 的交互。管理员代入的成员关系被删除后，旧标签页读取渠道列表时，服务端以 `403` 结束本次请求并返回 `reload` 响应头。页面直接自动刷新，跳过专门的「代入已结束」提示和确认步骤。刷新后的新请求使用管理员本人的登录身份和该身份可访问的组织。[官方失效处理](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/services/auth/auth.middleware.ts#L28-L45) · [官方页面刷新](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/frontend/src/components/layout/layout.context.tsx#L80-L89)

定制版在刷新前清除发起请求的标签页中失效的 `sessionStorage.impersonate`。浏览器若还保有指向失效目标的历史 `impersonate` cookie，也要使其过期，以免下一次请求再次读到同一目标。管理员的登录会话保留，其他标签页各自保存的有效代入继续生效。

候选版本验收时，分别用标签页保存代入、仅有历史 cookie、两者均指向同一失效成员三种会话读取渠道列表。检查首次请求返回 403，随后无需操作即可刷新，下一次渠道读取属于管理员本人且页面能正常停留；另一个标签页仍能读取其有效代入目标的渠道。以上场景待候选版本实测。
