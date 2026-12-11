# 工程规范审查

审查基线为 `9092d90cc`。两项仓库规范偏差和四项维护性意见均已修复。产品提交为 `1e107ba2d0a15d6f1c4c3be855384a6363f21169`，验证提交为 `3aa4e3fd168452b400ef3874ff98ea846856571d`。

| 原发现与基线位置 | 已实施的修改 | 验证 |
| --- | --- | --- |
| 1. 回调控制器在第 112、439、489 行直接读写 Redis，绕过服务和仓储。 | 控制器调用 IntegrationService 验证 provider 和签发组织、准备回调并清理状态；ConnectLinkRepository 负责 Redis 操作。保存成功后才消费自定义字段凭据。 | [服务](../../../libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts#L862) · [仓储](../../../libraries/nestjs-libraries/src/database/prisma/integrations/connect.link.repository.ts#L26) · [历史授权、失败重试和归属检查](../../../tests/channel-authorization-storage.test.ts) · [原始结果](../evidence/review/regressions.log) |
| 2. 额度面板第 1174 行的未选中标签使用了弃用的 `--color-custom18`。 | 改用 `text-btnText`，由浅色和深色主题分别定义按钮文字颜色。 | [面板](../../../apps/frontend/src/components/layout/impersonate.tsx#L1174) · [主题映射](../../../apps/frontend/tailwind.config.cjs#L89) · [两个组织的 Chromium 面板检查](../evidence/review/credits-panel.log) |
| 3. 两个选择器重复请求渠道列表和计算已用额度。 | 复用独立的 SWR hook 与同一个筛选函数；登录行保留一个名额，排除需要刷新和已绑定的渠道。匿名链接和其他组织继续使用签发方返回的页面。 | [选择器 hook](../../../apps/frontend/src/components/launches/helpers/use-picker-channels.ts#L11) · [接收方页面用例](../../../tests/channel-multistep-selection.test.tsx#L751) · [名额竞争](../evidence/review/connect-link.log) |
| 4. 公共和已登录追踪端点重复实现识别和事件派发。 | 两个路由调用 TrackService.trackBrowserEvent。已登录路由传入当前用户，两个路由都返回用于去重的同一个浏览器事件 ID。 | [服务](../../../libraries/nestjs-libraries/src/track/track.service.ts#L58) · [双路由与本地 X 接收端回归](../../../tests/first-payment-attribution.test.ts#L272) · [原始结果](../evidence/review/regressions.log) |
| 5. X 和 LinkedIn 组件重复探测 cookie 域名，前后端重复解析事件映射。 | 浏览器组件复用 cookie 域名写入函数，各平台保留自己的格式和有效期。前后端共用纯映射函数，调用方继续从各自的配置读取标识。 | [浏览器写入](../../../apps/frontend/src/components/layout/pixel-click-cookie.ts#L4) · [公共映射](../../../libraries/helpers/src/utils/pixel-event-id.ts#L1) · [浏览器事件](../../../tests/checkout-pixels.test.tsx) · [本地接收端](../evidence/review/regressions.log) |
| 6. 回调读取历史分支和上游均无写入方的 `singlePage` 键。 | 移除此读取。链接只有显式保存 `allowMultiple: true` 时才开启多选；签发时未带标志的历史链接仍只能确认一页。 | [链接回调](../../../apps/backend/src/api/routes/no.auth.integrations.controller.ts#L278) · [历史、显式及默认单选](../../../tests/connect-link-page-batch.test.ts#L374) · [真实 PostgreSQL、Redis 结果](../evidence/review/connect-link.log) |

两个提交分别通过 v2.26.2 策略与授权 16/16 项、Chromium 6/6 项及上一版安全回归 15/15 项。每份摘要的同目录保留三份原始日志和测试文件校验和。[产品提交](../evidence/security/1e107ba2d0a15d6f1c4c3be855384a6363f21169/summary.txt) · [验证提交](../evidence/security/3aa4e3fd168452b400ef3874ff98ea846856571d/summary.txt) · [类型检查](../evidence/review/typecheck.log)

[本地复验命令与测试范围](../evidence/review/commands.md)
