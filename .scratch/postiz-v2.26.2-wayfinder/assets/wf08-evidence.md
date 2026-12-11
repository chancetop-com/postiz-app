#工单08取证：排队帖改期重新武装 vs定制 changeDate

在隔离克隆 `/tmp/postiz-wf08`（由 `01`的试算树 `/tmp/postiz-wf01`本地克隆）完成，未改动 `main`。
构造：`origin/trial/projection`（= `main@0969bbe39`的树、父为 `v2.26.1`）+合并 `v2.26.2`（提交 `4a398a46`）。
26条冲突中，非本票路径一律取定制侧；`posts.repository.ts`的冲突是「定制 `lockEditable`方法」对「上游 `searchPosts`方法」，按并集收下两个方法（该方法块在 `deletePost`中间截断，需补回 `deletePost`的收尾 `}`）。`posts.service.ts`的 `updateMedia`/`searchPosts`冲突取定制侧，因此本试算树缺上游 `searchPosts`，**这张树的 typecheck不是交付物**（属工单09）；本票所有结论只涉及 `changeDate`及其调用链。

##一、合并后的 `changeDate`形态（双方逐行合成）

-上游新增的「排队帖不可改到过去」守卫在合并树上是保留的：`queued && action !== 'schedule' && date < now` → `400 BadRequestException`，文案 `A scheduled post cannot be moved to a date that already passed`。
-上游把重新武装条件从 `action === 'schedule'`放宽为 `action === 'schedule' || queued`；定制侧在函数尾把调用改成 `if (startWorkflow)`，其中仓储返回 `startWorkflow = action === 'schedule' || (!!post.browserWorkflowId && post.state === 'QUEUE')`。
-因此**唯一有分歧的格子**是：**普通渠道（非浏览器）的 `QUEUE`帖 + `action=update`**。浏览器（SAU）帖在定制仓储里本来就返回 `startWorkflow=true`，两版一致。

##二、逐格实测（合并树，可控平台替身 +内存库）

测试：`tests/wf08-change-date.test.ts`（12格，直接打 `PUT /posts/:id/date`，`startWorkflow`被 spy）。

| # |输入 |定制条件 `if (startWorkflow)` |上游条件 `if (startWorkflow \|\| queued)` |
| --- | --- | --- | --- |
| A1 |普通 `QUEUE`，`action=update` →未来 |200，**0次启动**，日期已写入 |200，**1次启动** |
| A2 |普通 `QUEUE`，不传 action（默认 update）→未来 |200，**0次启动** |200，**1次启动** |
| A3 |普通 `QUEUE`，`action=update` →过去 |400，文案同上，行未改，0次启动 |同左 |
| A4 |普通 `QUEUE`，`action=schedule` →未来 |200，1次启动 |同左 |
| B1 | SAU `QUEUE`，`action=update` →未来 |200，1次启动；`browserWorkflowId`轮换为新值，`browserDueAt`更新 |同左 |
| B2 | SAU上传中（`QUEUE` + `browserLocked=true`） | update/schedule均409；workflowId不变，0次启动 |同左 |
| B3 | SAU待复核（`ERROR` + `browserLocked=true`） | update/schedule均409；行完全不变 |同左 |
| C1 |已发布普通帖，`action=update` |200，保持 `PUBLISHED`，`releaseId/URL`保留，0次启动 |同左（`queued=false`） |
| C2 |已发布普通帖，`action=schedule` |200，转 `QUEUE`，`releaseId/URL`清空，1次启动 |同左 |
| C3 |已发布 SAU，`action=schedule` |200，转 `QUEUE`，release清空，workflowId轮换，1次启动 |同左 |
| D1 |循环帖 `QUEUE`，改期带毫秒 |200，`intervalInDays`保留，毫秒 `.123`保留 |同左 |
| E1 |未知帖 id，`action=update` | **500 Internal server error** |同左 |

E1的500不是本票冲突的取舍结果，而是合成顺序：合并树把上游的 `const queued = getPostById.state === 'QUEUE'`放在了定制已有的 `if (!getPostById) throw NotFoundException`之前。定制 `main`上同一输入是404；上游自己也是500。实施时把空值检查移到 `queued`之前即可，不影响任何决策。

##三、工作流级实证：不重新武装 =仍按旧日期发布

环境：`@temporalio/testing`的真实 Temporal测试服务器（真实时钟），跑生产用的 `postWorkflowV112`，平台替身记录提交时刻。
测试：`tests/wf08-workflow-date.test.ts`。

```
WF ROW no-rearm {"submissions":1,"submittedAt":"2026-12-10T08:47:42.152Z","old":"2026-12-10T08:47:42.113Z","new":"2026-12-13T08:47:37.113Z"}
WF ROW rearm {"submissions":1,"submittedAt":"2026-12-10T08:47:47.229Z","old":"2026-12-13T08:47:42.194Z","new":"2026-12-10T08:47:47.194Z"}
```

-不重新武装：库里日期已改成3天后，工作流仍在**旧日期**（08:47:42）提交一次。
-重新武装（terminate +重新 start）：只在**新日期**（08:47:47）提交一次。

机理在代码里可见：`post.workflow.v1.1.2.ts:158-178`在启动时读一次 `publishDate`然后 `sleep`到该时刻；改库不会移动已 sleep的计时器。定制 `startWorkflow`（`posts.service.ts:1126-1168`）对非浏览器渠道会先 terminate该帖所有 Running工作流再以 `post_${postId}` + `TERMINATE_EXISTING`重启，所以 `queued`重新武装确实能修掉旧计时器。上游这条修复的提交信息（`5c2a1a8f9`）自述的正是这个缺陷，且**上游没有配测试**。

##四、重新武装的代价：发布已在进行时会产生第二次平台提交

Temporal的 terminate不会取消已经在运行的 activity。测试 `tests/wf08-inflight-rearm.test.ts`：

```
WF ROW inflight {"submissions":2,"at":["2026-12-10T08:50:02.276Z","2026-12-10T08:50:07.097Z"],"due":"2026-12-10T08:50:00.060Z","later":"2026-12-10T08:50:05.060Z"}
```

帖子到期、平台调用还在跑（替身里耗时2秒）时 terminate +按新日期重启：第一次提交由孤儿 activity完成，第二次由新工作流在新日期完成，**共2次**。真实链路上 `postSocialPending`的 `startToCloseTimeout`是30秒，`pending`分支的轮询预算可达 `90 ×20s`，窗口不是毫秒级。

这条风险的可达路径：日历对「`QUEUE`且 `publishDate`已过去」的帖弹窗，选「Just update the post details」→ `action=update`。选「Reschedule the post」→ `action=schedule`，**定制现状本来就会 terminate +重启**，所以该风险在 `schedule`路径上已存在，不是上游新引入的类别；上游的改动是把它扩展到 `update`。

SAU不受这条影响：仓储在改期时轮换 `browserWorkflowId`，旧工作流在 `browser-occurrence.repository.ts:59-93`的 `schedule()`因 `post.browserWorkflowId !== ref.workflowId`返回 `null`直接退出，不会 handoff；上传中/待复核则被 `lockEditable`（`posts.repository.ts:669-690`）挡成409（B2/B3）。

##五、已有测试的通过清单（合并树）

|套件 |定制条件 |上游条件 |
| --- | --- | --- |
| `tests/published-post-reschedule.test.ts` |2/2通过 |2/2通过 |
| `tests/browser-media-schedule.test.ts` |4/4通过 |4/4通过 |
| `tests/replace-scheduled-attachments.test.ts` |6/6通过 |6/6通过 |

结论：现有测试**没有**覆盖「普通 `QUEUE`帖 + `update`是否重新武装」这一格，两个方向都不会被现有回归拦住。
`tests/browser-publishing-http.test.ts`与 `tests/merchant-posting-access.test.ts`在本机因缺 `DATABASE_URL`整组跳过（39个），本票未能执行；这两套属实施验收阶段的必跑项。

##六、历史数据影响

-受影响的行 = `Post.state='QUEUE'`的全部帖；不新增/改动列，无迁移。
- `browserWorkflowId`非空的行（SAU队列）行为不变：轮换 +旧工作流自退 +锁定期409。
-普通渠道的 `QUEUE`行：重新武装会 terminate并重启 `post_${postId}`，工作流 ID不变；不重新武装则计时器停在启动时读到的日期。

##七、`action=schedule`路径：定制、v2.26.1、上游三者同形

`scheduled`改期是否 terminate并重启，**三方一致**，不是冲突项：

|版本 | `changeDate`尾部的启动条件 |
| --- | --- |
| v2.26.1（基线 `12e34e52`） | `if (action === 'schedule')` → `startWorkflow` |
| v2.26.2（`4a398a46`） | `if (action === 'schedule' \|\| queued)` → `startWorkflow` |
| 定制 `main@09696bbe39` | `if (startWorkflow)`，仓储对 `action==='schedule'`恒返回 `true` → 等价 |

`startWorkflow`本身：上游与定制的非浏览器分支都先 `workflow.list({postId=... AND ExecutionStatus="Running"})` 逐个 `terminate()`，再以 `post_${postId}` + `TERMINATE_EXISTING` 重启。定制仅在浏览器渠道多一条 `browserPostWorkflow` 分支，且用轮换后的 `browserWorkflowId` + `USE_EXISTING`。

**结论**：显式 `schedule`改期一个「已到期、平台上正在发布」的帖时，terminate-and-restart 与随之而来的第二次提交风险，在 v2.26.1、v2.26.2、定制三版都**已经存在**，且过去多个版本都如此。它不是本次合并引入的，也不会因本次取舍而改变（除非主动改这条既有路径）。

`update`路径上同风险的差异只有一个：v2.26.1与定制**不**触碰工作流（因此没有第二次提交风险，代价是旧计时器不被纠正）；v2.26.2第一次把 `update`也纳入 terminate-and-restart。选 A或 B 会把该风险**新引入**到 `update`；选 C 则 `update`保持零风险。

##八、待用户决定的三条路线


- **A全收上游**：`if (startWorkflow || queued)`。修掉 API/编辑器 `update`改期不生效；代价是「已到期且正在发布」的帖在 `update`时可能重复提交（第四节实测）。
- **B上游 +到期保护（折中）**：只在 `queued && publishDate > now`时补重新武装；已到期的帖不 terminate（它已经无法撤回，按旧时间发布）。窗口内的正常改期仍然生效；上游的过去时间守卫保留。代价：对已到期但工作流并未在跑（如 worker停过）的帖不重启，依赖既有缺失清扫。
- **C保留定制**：`update`永不重新武装。无新增重复提交风险，但 `update`改期依旧被旧计时器忽略（上游报告的缺陷保留）；上游的过去时间守卫可不收。

无论 A/B/C，实施时都要：把 `if (!getPostById)`移到 `const queued`之前（E1）；`startWorkflow`的返回结构、SAU轮换、锁定409保持不变；给 `published-post-reschedule.test.ts`增补「普通 `QUEUE` + `update`」一格作为回归。
