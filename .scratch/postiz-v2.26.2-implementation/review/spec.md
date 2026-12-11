# 规格符合性审查

审查基线为 `9092d90cc`。六项发现均已修复。产品提交为 `1e107ba2d0a15d6f1c4c3be855384a6363f21169`，验证提交为 `3aa4e3fd168452b400ef3874ff98ea846856571d`。

| 原发现与基线位置 | 处置与本地观察 | 回归证据 |
| --- | --- | --- |
| 1. PostsService 在提交改期后才发信号，初始定时器到期时没有复核日期。 | 到期时通过带版本标记的活动读取已提交日期。读取与排期更新使用同一帖子行的锁，进行中的写入可先提交。阻止信号到达两个截止时间时，V112 在旧时间零提交，新时间 13:44:55.444 UTC 后于 13:44:55.485 提交一次；V102 也等到新时间。等待供应商回执时两次编辑沿用原工作流，显式重新发布才产生第二次提交。历史回放 16/16 加 5/5。 | [原先提前提交](../evidence/review/timer-red.log) · [计时器与回放版本](../../../apps/orchestrator/src/workflows/post-workflows/wait-for-publish-date.ts#L26) · [HTTP 与 Temporal 检查](../../../tests/browser-publishing-http.test.ts#L283) · [原始时间](../evidence/review/timer.log) · [历史回放](../evidence/review/replay.log) |
| 2. 设计器第 19 行收集所有页面额度，但 Polotno 默认只导出第一页。 | 绑定第一页的 ID，只遍历该页的元素树。真实双页 Polotno 在 Chromium 生成 80×60 PNG，额度列表仅含 `exported`，宽 120 的第二页不计入。普通上传和 Azure 确认回归继续通过。 | [修复前的额外额度](../evidence/review/designer-red.log) · [导出](../../../apps/frontend/src/components/launches/polonto/save.design.ts#L22) · [双页检查](../../../tests/designer-azure-credits.test.ts#L119) · [原始结果](../evidence/review/regressions.log) |
| 3. 搜索在移除 HTML 前进行整串预筛，遗漏跨标签的可见文字。 | PostgreSQL 按同序字母和数字筛选候选，保留组织、日期、渠道及每页扫描上限。解码后的正文负责精确匹配；在回复中穿过两个标签的 `spring sale` 返回本组织的根帖子，其他组织不返回结果。 | [修复前的空结果](../evidence/review/search-red.log) · [仓储](../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L673) · [HTTP 检查](../../../tests/calendar-thread-search.test.ts#L190) · [原始结果](../evidence/review/regressions.log) |
| 4. 保存后重置游标，后续页的结果消失。 | 使用 SWR 的多页缓存，保存时按前一页的新游标重新验证已展开的各页。Chromium 在第一页为空时继续翻页、编辑并保存，返回后第二页直接显示新正文。 | [原先丢失第二页](../evidence/review/later-page-red.log) · [多页 hook](../../../apps/frontend/src/components/launches/search.posts.modal.tsx#L29) · [浏览器检查](../../../tests/calendar-thread-search.test.ts#L377) · [原始结果](../evidence/review/regressions.log) |
| 5. 评价邀请只用上次邀请时间作为写入条件，读取资格后退出的用户仍可能收到邀请。 | PostgreSQL 条件更新同时要求用户有效、未点击、未退出、上次邀请时间相符。在读取与写入之间让用户退出，最终未生成邀请，邀请次数为零。关闭日历横幅仍只影响横幅。 | [修复前仍生成邮件片段](../evidence/review/opt-out-red.log) · [仓储](../../../libraries/nestjs-libraries/src/database/prisma/users/users.repository.ts#L332) · [并发检查](../../../tests/digest-review-invitations.test.ts#L223) · [原始结果](../evidence/review/regressions.log) |
| 6. 两份 19 号验收资料跟踪了生成的回放 JSON。 | 从 Git 索引移除两个副本，更新两份验收汇总、覆盖报告生成器及交接链接。每次历史验收保留手写 SHA、通过数和原始控制台日志。`pnpm test:replay` 将详情输出到 Git 忽略的目录，证据目录也忽略生成的副本。 | [证据忽略规则](../evidence/.gitignore) · [回放输出规则](../../../tests/replay/.gitignore) · [最终提交的回放控制台](../evidence/review/replay.log) |

增强测试在初次修复提交上额外等待至新截止时间，随后的旧断言仍期望零次提交。把零次断言保留在旧截止时间后，V112 与 V102 均通过。验证提交只修改这项测试和保留契约的相应行号。[初次验证日志](../evidence/review/tracer-first-run.log) · [修正后的结果](../evidence/review/timer.log)

[本地复验命令与测试范围](../evidence/review/commands.md)
