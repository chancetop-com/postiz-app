# 核对官方安全修复在定制流程中的覆盖

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Codex (wayfinder-security)

## Question

[官方 v2.26.1 发布说明](https://github.com/gitroomhq/postiz-app/releases/tag/v2.26.1)列出九项安全公告。逐项将官方修复对应到固定提交、定制版的同一业务操作和预期保护。重点核对商户与组织归属、普通登录与渠道授权的区别、富文本预览和安全的外部媒体读取。不同实现经过同一处保护时只需给出一份调用依据。

哪些保护沿用上游即可，哪些在定制入口需要专门验收？为每项记录受保护的入口、预期结果和已有或待补的防御性回归证据，供候选版本放行时复核。

## 最终合并提交的安全验收

以[官方 v2.26.1 发布说明](https://github.com/gitroomhq/postiz-app/releases/tag/v2.26.1)的 Important 段为清单。下表的“待验”指本定制版的最终合并提交。实施者在该提交上通过正常产品入口、隔离的测试组织及模拟第三方服务运行防御性回归，并逐行补齐证据。

| 官方公告 | 受影响流程 | 合并后必须成立的行为 | 最终提交上的结果及证据 |
| --- | --- | --- | --- |
| [PSA-2026-AD91TP](https://gadvisory.org/advisories/PSA-2026-AD91TP) | WordPress 发布 | 只能选择已连接站点声明且允许发布的文章类型，正常文章仍能排期。 | 待验 |
| [PSA-2026-X4710P](https://gadvisory.org/advisories/PSA-2026-X4710P) | 登录和注册错误 | 普通登录、注册在失败时返回纯文本错误，浏览器将错误内容作为文本处理。 | 待验 |
| [PSA-2026-6B4FK5](https://gadvisory.org/advisories/PSA-2026-6B4FK5) | 第三方账号登录 | 只有本应用授权流程产生、由服务端验证的登录凭据能建立会话，正常 OAuth 登录及商户 SSO 各走既定流程。 | 待验 |
| [PSA-2026-5N2BTF](https://gadvisory.org/advisories/PSA-2026-5N2BTF) | 公开帖子预览 | 匿名查看已保存的草稿预览时，仅保留产品允许的富文本属性，正常排版与公开分享仍可用。 | 待验 |
| [PSA-2026-W6DCQ0](https://gadvisory.org/advisories/PSA-2026-W6DCQ0) | 编辑器内预览 | 从已保存草稿或自动导入内容打开编辑器时，编码后的文字仍按文字呈现，覆盖实际使用的渠道预览组件。 | 待验 |
| [PSA-2026-2EAZAA](https://gadvisory.org/advisories/PSA-2026-2EAZAA) | Telegram 渠道绑定 | 新绑定的目标聊天必须与服务端确认的本次配对一致，其他组织的聊天不能成为该渠道的发布目标。 | 待验 |
| [PSA-2026-XG31KA](https://gadvisory.org/advisories/PSA-2026-XG31KA) | Discord 渠道发布 | 发布目标属于该组织所连接的 Discord 服务器，正常发帖仍由同一条授权路径完成。 | 待验 |
| [PSA-2026-6DAJ4T](https://gadvisory.org/advisories/PSA-2026-6DAJ4T) | 工作区标签 | 组织可以更新自己的标签，其他组织的标签在更新操作后保持原值。 | 待验 |
| [PSA-2026-AE19ST](https://gadvisory.org/advisories/PSA-2026-AE19ST) | AI 图片月度额度 | 同一付费组织的并发生成请求合计不得超过剩余额度，额度耗尽时不再启动新的计费生成任务。 | 待验 |

每项记录上游修复提交、候选版本对应的保护位置、覆盖的入口、测试名称或命令及运行结果。对有定制实现的入口，记录它连接到同一保护逻辑的依据，或补充单独的行为验证。放行记录写明完整合并提交 SHA，并让每行链接到该 SHA 的实际测试输出。失败、跳过和因环境缺失而未执行的项目分别记录原因，保持待验，直至最终提交上九项全部通过。

## Answer

[九项公告的定制流程覆盖](../assets/security-coverage.md)逐项给出固定上游合入提交、定制调用路径、可复用的正常行为测试，以及最终提交需要补验的保护。WordPress 文章类型和公开预览清洗可复用同一处保护。Discord 需同时保留服务器归属检查与原讨论串，Telegram 需验服务端配对，标签更新需贯穿标签页组织选择。标准登录、父应用 SSO、浏览器渠道预览和计费图片生成各有单独的入口证据。

在固定定制基线执行了 12 项正常行为回归，全部通过。最终合并提交尚未产生，表中九项均待验。图片额度事务的候选验收须覆盖仪表盘与 MCP，帖子生成器和 RSS 配图有独立调用路径，现有结果不能代表其额度行为。
