# 10: Facebook 主页的 Messenger 入口配置与按钮回传

Type: grilling
Label: wayfinder:grilling
Status: resolved
Blocked by: 03, 04, 05, 06

## Question

首期是否允许商户在 Postiz 中查看或修改 Facebook 主页的「开始使用」（Get Started）、破冰问题（Ice Breakers）、常驻菜单和问候语？如果这些入口由商户在平台侧维护，私信收件箱如何处理平台实际投递的按钮回传（postback）？

区分两种场景：对话人点击主页已有的「开始使用」，以及对话人点击商户在私信中人工发送的模板按钮。明确对会话展示、回复窗口和 Webhook 订阅的影响。

参考[私信收件箱界面原型](03-dm-inbox-ui-prototype.md)、[窗口状态机精确规则（Meta 与 TikTok）](04-window-state-machine.md)、[会话与消息数据模型（本地自建层）](05-conversation-message-data-model.md)中的配置同步备选方案和消息归档约定，以及[私信自动化语义（欢迎语/关键词）](06-dm-automation-semantics.md)的首期边界。结论需核对[部署手册](../deployment.md)第 5 节。

## Answer

2026-12-16，用户确认首期由商户在 Meta 管理 Messenger 入口，Postiz 保留两类实际收到的按钮回传。

- **入口设置**。问候语、「开始使用」、破冰问题和常驻菜单由商户在 Meta 侧维护。Postiz 不读取、展示、编辑或同步这些设置，连接、重新授权和解绑都不改动它们。无需为此建立配置快照或做定期对账。商户仍能在 Postiz 编辑和手动发送自己的消息模板。
- **点击如何呈现**。对话人点击平台已有的「开始使用」，或点击商户手动发出的模板回传按钮，两种情况都以平台实际投递的 postback 为准。按[会话与消息数据模型（本地自建层）](05-conversation-message-data-model.md)归入对应私信会话，展示按钮文字，单独保存 payload，同一事件重投不重复显示。普通外链跳转、打开聊天或仅看到问候语都不推定为点击。
- **回复边界**。按[窗口状态机精确规则（Meta 与 TikTok）](04-window-state-machine.md)判断动作资格。符合条件的「开始使用」等动作按发生时间更新回复窗口，不能只因收到 postback 就延长时限。Postiz 不据此自动发送消息。
- **订阅与验证**。Facebook Page 收件箱须在应用和主页两级核对 `messaging_postbacks`，与是否管理入口设置无关。现有 `facebook.provider.ts` 只主动请求 `feed`、`messages`，文本私信解析也不会处理单独的 postback。补订阅与解析属于后续开发。见[提审清单](../permission-requests.md)第 1、2 节和[部署手册](../deployment.md)第 6 节和[手动验证清单](../manual-verification.md)。
