# 决定新连 YouTube 时没有频道应保留什么

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-youtube-empty-account)
Blocked by: 04

## Question

商户从仪表盘添加 YouTube，Google 登录成功，平台正常返回零个频道。定制版保存一行待选渠道并显示空列表；官方 v2.26.1 提示先创建频道或换一个账号，回调没有写渠道。当前版本随后统计渠道名额时会计入这条未标记为需重连的行。

应该保留可在日历续办的记录，还是在商户具备可选频道后再建立渠道？请确定占用名额的时点及商户补建频道后从哪里重试。此题针对新发起的仪表盘授权，升级前已有待选记录另行决定。[新授权实测与历史行对照](../assets/identity-channels.md#待选主页的同输入对照)

## Answer

用户选择官方 v2.26.1 的处理。商户从仪表盘添加 YouTube，若 Google 授权成功但返回零个频道，回调提示先创建 YouTube 频道或换一个有频道的 Google 账号。此次授权不写入待选渠道，不占用套餐名额。

商户准备好频道后，从仪表盘再次点「添加 YouTube」重新授权，成功新增渠道时才占用名额。升级前已有待选记录的续办方式见[决定历史 YouTube 待选渠道怎样继续选择](14-youtube-pending-selection.md)。
