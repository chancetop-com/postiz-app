# 私信展示与 Messenger 客户评价审查记录

2026-12-31 · 基线 `e7500a4456dc465e8850c3bdb6cc145b8d89dd68` · [本期方案](message-display-plan.md) · [原型 A](prototype/message-display.html)

基线至 HEAD 没有新增提交。审查覆盖工作区内本期私信实现、未跟踪的新源码和测试。与本期无关的文件未纳入。两项审查分别进行，行号指首次审查时的版本，修复后有位移。下表把原始发现和修复结果并列，测试结果另记。

## Standards

**文档与术语**

[领域文档](../../docs/agents/domain.md)要求沿用[词表](../../GLOSSARY.md)中的领域词汇。`thread` 指平台会话标识。[entry.repository.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/entry.repository.ts) 第 25–31 行、[message.change.repository.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/message.change.repository.ts) 第 173 行及 [direct-message.repository.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/direct-message.repository.ts) 第 1166 行都用它指本地会话。规则对内部变量的适用范围有解释空间。已将本地变量改为 `conversation` 或 `conversations`。未发现其他明确违规。

**重构建议，均为判断项**

| 首次审查发现 | 处理 |
| --- | --- |
| [direct-message-content.ts](../../libraries/nestjs-libraries/src/integrations/social/direct-message-content.ts) 第 162–184 行对按钮和选项标识分别执行标题清理。 | 已只过滤一次，从同一份 `choices` 生成两列。 |
| [meta.media.ts](../../libraries/nestjs-libraries/src/integrations/social/meta.media.ts) 第 200 行和 [media.filename.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/media.filename.ts) 第 8 行重复校验文件名。 | 已共用 `inboundAttachmentName`，保留下载时的 MIME 校验。 |
| `message.change.repository.ts` 第 98–105、136–143 行重复组装工作区、渠道、绑定、对话人、消息编号及方向六个字段。 | 已用 `pendingKey` 统一待匹配变更的写入和消费范围。 |
| [message.context.tsx](../../apps/frontend/src/components/direct-messages/message.context.tsx) 第 45–75 行分别按状态选择预约文案和颜色。 | 已在 `bookingStatus` 中按状态统一返回。 |
| 同一组件第 229 行用 `d` 指代贯穿数十行的展示数据。 | 已解构并使用 `display`。 |

## Spec

**缺失或部分实现**

| 方案要求与首次发现 | 处理 |
| --- | --- |
| 第 46 行「展示已返回的来源、快速回复、按钮回传」。原型第 3103 行要求并存。[conversation.drawer.tsx](../../apps/frontend/src/components/direct-messages/conversation.drawer.tsx) 第 244–254 行用广告标签覆盖快捷回复或按钮。 | 已拆开来源和交互标签，可同时展示。 |
| 第 53 行「有正文就保留正文」「分别提示」。`direct-message-content.ts` 第 764–831 行丢弃 TikTok 模板等附带正文，缺媒体编号时没有提示。[media.service.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/media.service.ts) 第 226–246 行和 [message.attachments.tsx](../../apps/frontend/src/components/direct-messages/message.attachments.tsx) 第 550 行无法区分 IG 未知格式和过期链接。 | 已保留附带正文，按序号提示缺失项。未知格式、过期、不可用和平台限制有独立展示。 |

**范围外行为**

第 76 行「新增识别的 Facebook 入站消息不触发额外姓名或头像查询」。[meta.postback.ts](../../libraries/nestjs-libraries/src/integrations/social/meta.postback.ts) 第 37 行新增 `changes.messages`，而 [facebook.provider.ts](../../libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts) 第 3288 行仅对预约跳过查询。现对新增入口和预约均设置 `skipProfile`，保留原有消息的资料策略。

**实现有误**

| 方案要求与首次发现 | 处理 |
| --- | --- |
| **高风险**。第 53 行「不补抓私密或阅后即焚内容」。[message.context.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/message.context.ts) 第 163–176 行清除限制，`direct-message.repository.ts` 第 1315–1328 行允许回补恢复附件。反向顺序也会保留旧附件。 | 限制优先于回补，单项按序号屏蔽，整条受限时覆盖所有附件。先可见后受限会撤销访问并交给清理流程。补了两种到达顺序、重复回补、其他可见附件和原访问地址的用例。 |
| 第 51 行「不重复生成气泡」。[reply.composer.tsx](../../apps/frontend/src/components/direct-messages/reply.composer.tsx) 第 607–620、813–828 行发生发送结果不明及引用撤回时，自动清除引用可能产生新幂等键。 | 已隐藏被撤回的引用内容，保留草稿并禁止直接重发，直到操作者主动取消或更换引用。 |
| 第 43 行「只有确认匹配时才标出选择」。`direct-message-content.ts` 第 445–467 行独立合并按钮和编号，重排时可能错标。 | 文案顺序一致时才补全编号，引用和选项能唯一匹配才选中。 |
| 第 45 行「媒体摘要」。[media.repository.ts](../../libraries/nestjs-libraries/src/database/prisma/direct-messages/media.repository.ts) 第 486–497 行更新媒体类型时未更新引用行。 | 识别出实际类型后同步更新引用行版本，供已打开的会话刷新。 |

## 验证与发布边界

- 隔离的 PostgreSQL、Redis、Temporal 和 Chrome 环境中，私信、Meta 自动化、Meta 订阅 39 个测试文件的 661 个用例全部通过。随后补充了 4 个英文评价标签、1 个 TikTok 外层时钟为空、1 个删除未匹配记录的用例。相关的两轮定向回归分别通过 89 和 99 个用例，两轮有重叠。合计覆盖 667 个不同用例。
- 后端、编排服务和前端均通过 TypeScript 检查。改动的 TS 和 TSX 文件 ESLint 为 0 错误，基线已有的 `facebook.provider.ts` 无效禁用注释仍有 1 条警告。根目录执行时另有 Next.js 页面目录提示。基线差异已通过 `git diff --check`。

- 使用真实收件箱组件和模拟数据，在 Chrome 中检查了 Messenger 浅色桌面、Instagram 浅色手机和 TikTok 深色手机。三组会话分别为 880、390、390 像素宽，均未横向溢出。
- 账号已具备所需字段时只作原有检查。合并安装首次成功通常多一次写入和一次回读。明确拒绝可选字段时保留可用功能，网络超时不触发缩减字段的二次写入。额外重试和媒体转存另计，未测生产流量。
- Messenger 单条评价采用 `response_feedback.mid` 与反馈值匹配本渠道的商户原回复，兼容[Meta 更新说明](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/)中列出的英文按钮写法。测试载荷为模拟数据。真实字段值、账号订阅、权限与投递须按[验收手册](manual-verification.md)复核。上次提供的 Page 配置显示 `response_feedback` 未订阅。
- 本地在隔离库同步了 Prisma 结构。部署时通过项目现有的 `pnpm run prisma-generate` 和 `pnpm run prisma-db-push` 流程同步客户端及数据库，先完成结构更新再启动使用新字段的进程。未操作线上数据库、授权、Webhook 或生产发布。

Standards 共 6 项，最值得关注的是问答按钮与标识的重复过滤。Spec 共 7 项，最高风险是历史回补恢复受限附件。以上均已处理。
