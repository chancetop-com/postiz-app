# 19: 外部环境与真实平台待验清单

**对应交付提交（`F'`）：** `d44e384885ad003731cd08089b62433a6b79a142`（`tree 93933f8732fff3be441773d7839167e157622167`）  
**产品代码差异核验：** `git diff d44e384885ad003731cd08089b62433a6b79a142 HEAD -- . ':!.scratch'` 为空（`0` 变更）。  
**外部实测总览：** 所有需真实父应用、真实浏览器设备、真实第三方 OAuth/云服务及真实 Instagram 发布授权的项目均无可用外部条件，**全部如实记为 `外部待验`**（无任何伪造通过）；**Instagram Story AI 标签实测完成 `0/4` 组**。

---

## 一、真实父应用、Safari 与六种渠道 OAuth / 重连

| 检查项 | 状态 | 缺失外部条件 | 本地已覆盖部分（关联票据） | 剩余影响 |
| --- | --- | --- | --- | --- |
| 真实父应用商户 SSO | 外部待验 | 无真实测试租户/商户账户，未获准操作父应用；缺少真实父页宿主、线上 CSP 与真实一次性 SSO 凭据兑换接口 | [Ticket 03](../issues/03-merchant-session-recovery.md)（10 文件 / 100 用例通过：`/auth/sso`、本地合成父页、`sessionStorage` 隔离、403+reload 恢复）；[Ticket 04](../issues/04-login-invite-reset.md)（6 文件 / 125 用例通过） | 真实父页握手协议、线上 CSP (`frame-ancestors`) 与真实 SSO 令牌兑换链路未实测 |
| Safari 跨站会话与 OAuth 弹窗 | 外部待验 | 无真实 Safari 浏览器及 macOS/iOS 设备自动化环境 | [Ticket 03](../issues/03-merchant-session-recovery.md)（`sessionStorage` 隔离与迟到响应不覆写）；[Ticket 05](../issues/05-dashboard-channel-reconnect.md)（jsdom iframe `/channel-relay` 弹窗与 `CHANNEL_UPDATED`）；[Ticket 13](../issues/13-meta-automation.md)（`ReconnectBanner` 弹窗重连） | Safari ITP 下第三方上下文 `sessionStorage` 分区、Cookie 限制与 `/channel-relay` 弹窗通信未实测 |
| YouTube 真实授权与重连 | 外部待验 | 无 Google OAuth 客户端凭据、测试 Google 账号及真实 YouTube 频道（含零频道与历史待选账号） | [Ticket 05](../issues/05-dashboard-channel-reconnect.md)（零频道 409 不写库不占名额、待选旧行兼容、重连保留原 ID 及并发刷新保护）；[Ticket 06](../issues/06-public-connect-organization.md)（公开 Connect Link）；[Ticket 12](../issues/12-inflight-workflow-receipts.md)（`processingDetails` 轮询） | 真实 Google consent、真实零频道响应与历史未选频道实际发帖落点未验证 |
| LinkedIn 真实授权与重连 | 外部待验 | 无 LinkedIn 开发者应用客户端凭据及测试账号/主页 | [Ticket 05](../issues/05-dashboard-channel-reconnect.md) & [Ticket 06](../issues/06-public-connect-organization.md)（仪表盘弹窗/独立窗口回调、公开链接跨组织绑定、重连保留 ID） | 真实 LinkedIn OAuth consent 与线上 token 刷新未实测 |
| TikTok 真实授权与重连 | 外部待验 | 无 TikTok 开发者应用凭据及测试 TikTok / TikTok Business 账号 | [Ticket 05](../issues/05-dashboard-channel-reconnect.md)、[Ticket 06](../issues/06-public-connect-organization.md)、[Ticket 12](../issues/12-inflight-workflow-receipts.md)（`SEND_TO_USER_INBOX`）、[Ticket 21](../issues/21-unify-made-with-ai.md)（`made_with_ai` 迁移与 `is_aigc`/`is_ai_generated` 契约） | 真实 TikTok OAuth、真实视频上传与收件箱草稿状态未实测 |
| Facebook Page 真实授权与重连 | 外部待验 | 无 Meta 开发者应用、测试 Facebook 账号与真实 Facebook Page | [Ticket 05](../issues/05-dashboard-channel-reconnect.md)、[Ticket 06](../issues/06-public-connect-organization.md)（二步选页与最后名额 `FOR UPDATE` 并发锁）、[Ticket 13](../issues/13-meta-automation.md)（`scopes: null` 24h 异步探测与 `ReconnectBanner` 重连） | 真实 Meta Graph 选页、权限回填与真实 Page 评论 Webhook 未实测 |
| Instagram（Facebook Login）真实授权与重连 | 外部待验 | 无 Meta 开发者应用、绑定 Facebook Page 的测试 Instagram 业务账号 | [Ticket 05](../issues/05-dashboard-channel-reconnect.md)、[Ticket 06](../issues/06-public-connect-organization.md)、[Ticket 07](../issues/07-instagram-ai-and-carousel.md)（旧 AI 字段兼容、轮播恢复、地点保留）、[Ticket 13](../issues/13-meta-automation.md)、[Ticket 21](../issues/21-unify-made-with-ai.md) | 真实 Facebook Login 多步授权、权限回填与真实 IG Graph 发布未实测 |
| Instagram Standalone（Instagram Login）真实授权与重连 | 外部待验 | 无 Instagram Login 应用凭据及独立授权测试 IG 账号 | [Ticket 05](../issues/05-dashboard-channel-reconnect.md)、[Ticket 06](../issues/06-public-connect-organization.md)、[Ticket 07](../issues/07-instagram-ai-and-carousel.md)（`location_id` 省略防护）、[Ticket 13](../issues/13-meta-automation.md)（私信权限重连保存）、[Ticket 21](../issues/21-unify-made-with-ai.md) | 真实 Instagram Login OAuth、私信权限授权与真实 IG Graph 发布未实测 |

---

## 二、真实 Azure、SAU Gateway／桌面与第三方线上服务

| 服务 / 场景 | 状态 | 缺失外部条件 | 本地已覆盖部分（关联票据） | 剩余影响 |
| --- | --- | --- | --- | --- |
| 真实 Azure Blob Storage | 外部待验 | 无真实 Azure Storage 连接串与测试容器 | [Ticket 08](../issues/08-azure-media-and-mov.md)（旧 Blob URL 读取、Azure 下禁用 `image-text-slides` 旁白生成）、[Ticket 09](../issues/09-replace-scheduled-attachments.md)（公共 API 上传与组织作用域读取）、[Ticket 12](../issues/12-inflight-workflow-receipts.md) | 真实 Azure Blob 上传签名、CDN 读取与跨域/生命周期策略未实测 |
| SAU Gateway / 桌面客户端 | 外部待验 | 无真实 SAU Gateway 服务、授权桌面客户端及浏览器自动化环境（且当前工作树未配置 `BROWSER_CHANNEL_TEST_DATABASE_URL`） | [Ticket 09](../issues/09-replace-scheduled-attachments.md)（预下载后换图 `412` 重核、加锁 `409` 拒绝）、[Ticket 10](../issues/10-republish-and-review.md)（已发布 SAU 帖显式重新排期与 `needs_review` 锁）、[Ticket 12](../issues/12-inflight-workflow-receipts.md)（同 `workflowId` 发生次与迟到回执归并） | 真实桌面预下载、开传 `412` 重新准备与真实浏览器发布回执未实测 |
| RunPod / Transloadit | 外部待验 | 无真实 RunPod serverless 端点/密钥与真实 Transloadit 账号/模板 | [Ticket 08](../issues/08-azure-media-and-mov.md)（无 RunPod 时拖放/粘贴/选择拦截 `video/quicktime` 并复用旧 MP4 成品；启用 RunPod 时允许 MOV 并轮询 `WaitForMediaProcessing`） | 真实 MOV 转码耗时、Webhook 回调与转码成品质量未实测 |
| Stripe / LeadJourney 线上服务 | 外部待验 | 无真实 Stripe 测试商户/Webhook 签名密钥与真实 LeadJourney 接收端/密钥 | [Ticket 15](../issues/15-first-payment-attribution.md)（5 用例通过：通过 `POST /stripe` 与本地 `127.0.0.1` 接收端验证首次实付、`$0` 试用转实付、零元跳过、续费跳过与未配置跳过） | 真实 Stripe Webhook 签名验证与 LeadJourney 线上接口响应未实测 |

---

## 三、Instagram Story AI 标签真实发布核查（`09-story-ai-publish-check.md`）

**实际完成组数：`0/4` 组**（共 4 组 / 8 条测试 Story，全部 `外部待验`）。

| # | 测试渠道 | 媒体类型 | 勾选 `made_with_ai` | 省略声明对照 | 关联字段（媒体 ID / `is_ai_generated` 读回 / 观看者端观察） | 缺失条件 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Facebook Login (`instagram`) | 图片 Story | 外部待验 | 外部待验 | 均待实测（无真实媒体 ID） | 缺获准使用的 Meta 测试环境、Facebook Login 测试账号、获准发布的图片素材及独立观看者账号 |
| 2 | Facebook Login (`instagram`) | 视频 Story | 外部待验 | 外部待验 | 均待实测（无真实媒体 ID） | 缺获准使用的 Meta 测试环境、Facebook Login 测试账号、获准发布的视频素材及独立观看者账号 |
| 3 | Instagram Standalone (`instagram-standalone`) | 图片 Story | 外部待验 | 外部待验 | 均待实测（无真实媒体 ID） | 缺获准使用的 Instagram Login 测试账号、获准发布的图片素材及独立观看者账号 |
| 4 | Instagram Standalone (`instagram-standalone`) | 视频 Story | 外部待验 | 外部待验 | 均待实测（无真实媒体 ID） | 缺获准使用的 Instagram Login 测试账号、获准发布的视频素材及独立观看者账号 |

- **本地已覆盖部分**：[Ticket 21](../issues/21-unify-made-with-ai.md) 与 [Ticket 07](../issues/07-instagram-ai-and-carousel.md) 已在 `tests/instagram-ai-disclosure.test.ts`、`tests/instagram-ai-settings.test.tsx`、`tests/publish-options-public-api.test.ts` 中验证编辑器开关、公共 API/MCP `made_with_ai` 契约、历史 `is_ai_generated` 兼容以及模拟 Meta Graph 请求在图片/视频 Story 下发送 `is_ai_generated=true`（省略时不发送）。
- **剩余影响**：Meta 真实发布接口对图片/视频 Story 保留 `is_ai_generated=true` 的实际行为、通过已发布媒体 ID 查询 `is_ai_generated` 的真实读回值，以及观看者端播放页/菜单展示（及平台是否对对照素材自动标记）仍待获准后按 [09-story-ai-publish-check.md](../../postiz-v2.26.1-wayfinder/issues/09-story-ai-publish-check.md) 补测。

---

## 四、向 Ticket 20（候选交付）交接结论

- **交付 SHA `F'`**：`d44e384885ad003731cd08089b62433a6b79a142`（产品代码与 `F'` 完全一致，0 差异）。
- **四组 Story 实际完成数**：`0/4`。
- **外部验证结论**：未观察到已知外部失败；所有外部环境项均因缺少测试账号、应用凭据、Safari 设备、SAU 桌面及发布授权而记为 `外部待验`。依据 [spec.md](../../postiz-v2.26.1-wayfinder/spec.md) 与 [08-acceptance.md](../../postiz-v2.26.1-wayfinder/issues/08-acceptance.md#answer)，仅缺外部条件时不阻塞候选交付判定（待 Ticket 17 九项安全验收与 Ticket 18 本地回归/镜像/旧库演练全部通过后，交付报告按「代码合并完成、本地验收通过、外部验证待补」处理）。
