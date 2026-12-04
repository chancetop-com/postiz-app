# 决定历史 YouTube 待选渠道怎样继续选择

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Assignee: Codex (wayfinder-youtube-pending-selection)
Blocked by: 04

## Question

升级前 Google 已返回可选频道，商户关闭了选页窗口。旧行仍标记为待选，保存的是 Google 登录账号 ID。升级后打开日历，定制版会显示「继续选择」，发帖选择器会排除该行；官方 v2.26.1 的渠道列表把这条 YouTube 记录列为非待选，日历不再提供该入口。这里有可选频道，与 Google 返回零个频道的情形不同。

是否继续要求商户在原记录上完成选择，或允许在明确展示当前发布目标后使用该绑定？如果需要重新授权，请明确怎样保留原渠道 ID 及关联排期。库中实际有多少此类行、旧凭证能发布到哪个频道尚待核实。[列表对照与入口](../assets/identity-channels.md#待选主页的同输入对照)

## Answer

用户选择沿用官方 v2.26.1。商户曾在仪表盘授权 YouTube，Google 已返回可选频道，但商户在选定前关掉了窗口。升级后重新打开日历时，渠道列表把这条旧绑定作为非待选渠道返回，日历不显示「继续选择」。发帖时，未禁用的绑定可以被选中。若渠道另有需要重连的标记，日历照常提供重连入口。

列表读取沿用原 Postiz 渠道 ID 和已有排期关联，无需迁移旧行、重写 Google 账号 ID 或因历史待选标记强制重新授权。发帖选择器显示绑定已有的名称和头像。候选版本验收时，用代表性旧记录核对日历入口、发帖可选状态及排期引用；受影响的旧行数量和旧凭据实际发布到哪个 YouTube 频道仍待核实。

[同一条旧记录的两版对照](../assets/identity-channels.md#待选主页的同输入对照) · [官方渠道列表](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/apps/backend/src/api/routes/integrations.controller.ts#L114-L150) · [官方待选状态判定](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts#L260-L273)
