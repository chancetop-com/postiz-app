# 私信管理部署手册

**数据库只需候选版本的正常启动同步，无需手工建表或回填。** 这一结论已在隔离的 PostgreSQL 17 验证。首次启用还需要核对附件存储和访问权限、Temporal、回调及授权。先读[本地演练记录](../direct-message-management-implementation/rehearsals/26/README.md)，再按下文安排发布。真实环境尚未验证。

## 1. 交付状态与职责

**2026-12-17 更新**　Postiz `dm` 的复审基线为 `549e463cc`，schema 对象为 `d07359d34`。查看[修复和回归记录](../direct-message-management-implementation/review/resolution.md#review-of-549e463cc)。示例配置已列出 `DIRECT_MESSAGES_TEMPLATES_ENABLED=false`。FBR 的 `dm` 工作树也设为 `false`，这项改动尚未提交。部署前应以实际发布的配置为准。

**2026-12-16 交接记录**　应用负责人（用户）保管真实密钥，负责平台门户、首次应用清单和授权升档。运维负责差异审查、发布准备、健康检查与止损。商户只对自己的渠道操作。以下发布动作均待授权后执行。本次没有接入集群、申请权限、触发构建流水线或发布镜像。

| 对象 | 已提交 | 推送 | 应用 |
| --- | --- | --- | --- |
| Postiz | [本轮复审](../direct-message-management-implementation/review/resolution.md#follow-up-review)的候选代码为 `204cbcefa9aca6b7ef44b9440c3859bafbd219ac`，schema 文件 Git 对象为 `3e0c04343`，增量演练见第 2 节。前一版代码候选 `3c2211261`，见[复验记录](../direct-message-management-implementation/rehearsals/26/README.md)。初验候选 `558668f95`，初验记录 `5d86a2c54` | 本次未推送，未发布镜像 | 未应用。只在本机运行构建产物 |
| fbr-env-project | `dm` 本地提交 `1d5d4ab456b3ddd535573ee6d98044238330a471`，前版 `f80440783daffb2a46b66c6338afd7e3811a9dea` | 未推送。仅本地提交，无远端提交回执 | 未应用。没有执行 apply、rollout 或更改密钥，运行中配置未知 |

FBR 唯一改动为 `azure/dev/kube/resource/app/postiz/04-postiz.yml` 的 `dev/ConfigMap/postiz-config`。离线解析五个 YAML 对象，确认 `Deployment/postiz` 的 `envFrom` 引用和四个新增字符串。与父提交对照，移除新增键后对象完全一致。用同版运行期开关验证评论关闭、只收、执行三种设置，均未改变。未读取任何密钥覆盖项。

**交接时的 dev 配置文件采用只收模式。** 私信开启后，支持的渠道会在连接和刷新时探测实际授权。已有授权、资格与订阅且探测为 `ready` 的渠道可直接收件。只收模式不会补申请权限。TikTok 还需已有的应用级订阅登记。缺少授权时请按第 4 节在完整模式下重新授权。

运维可在该仓离线执行 `git show --stat 1d5d4ab4`，再用 `git diff --unified=0 f8044078 1d5d4ab4 -- azure/dev/kube/resource/app/postiz/04-postiz.yml` 核对。发布前分别登记最终 Postiz 提交、当前与候选镜像摘要、配置提交、备份恢复点。以后每次变更分栏登记 UTC 时间和负责人。推送证据取远端分支提交，应用证据取负责人操作记录、实际资源版本、Pod 镜像摘要与健康检查。只凭本地 SHA 无法确认后两项。

## 2. 数据库预检和失败处置

运维先确认可恢复备份、数据库连通性及既有表所有者权限。在受控的脱敏副本中，使用候选版本的 Prisma CLI 和已注入的副本连接执行只读差异检查。不要粘贴连接串或把结果直接作为 SQL 执行。

```sh
schema=libraries/nestjs-libraries/src/database/prisma/schema.prisma
pnpm exec prisma migrate diff --from-schema-datasource "$schema" --to-schema-datamodel "$schema" --script
```

预期为增量建表和加列。先盘点未管理对象、约束、同名表、索引与长事务。发现删除、重建、名称冲突或类型不符就停止，交数据库负责人审查。以同一组只读查询对照启动前后目录，另核对同一静止副本的原表行数和原列摘要。不要导出私信内容。

```sql
SELECT current_user, tablename, tableowner
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (table_name LIKE 'Direct%' OR table_name IN
       ('AutomationStopFingerprint','AutomationOptOutSource','AutomationRecipientAlias') OR column_name IN
       ('directMessageCleanup','directMessageUnlinkedAt','messageRuleName'))
ORDER BY table_name, ordinal_position;
SELECT conrelid::regclass, conname FROM pg_constraint
WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2;
SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2;
```

**模板图片增量**　从 schema 文件 `3e0c04343` 升级到 `d07359d34` 时，Prisma 双向差异检查确认正向新增 `DirectMessageTemplateImage`、3 个索引和 1 个外键，反向会删除整张表。下面的历史排练未覆盖这张表。回退应用时保留新表和待清理记录，避免运行会同步旧 schema 的入口。上线前在存量副本验证图片访问、解绑、存储故障重试以及同一渠道 ID 重新绑定。

[启动排练](../direct-message-management-implementation/rehearsals/26/schema.sh)从空库与 `03bb74383` 存量副本得到了相同目录。按本轮 schema 重新验证，新增 20 张表、16 个枚举、232 列、60 个索引、34 个约束。包括提前到达的表情操作表 `DirectPendingReaction` 与附件状态 `storyRemoval`。原 65 行的原列摘要不变。二次启动返回 `The database is already in sync with the Prisma schema.`

| 数据 | 表或列 |
| --- | --- |
| 新增沟通记录 | `DirectConversation`、`DirectMessage`、`DirectAdReferral`、`DirectMessageReceipt`、`DirectMessageReaction`、`DirectMessageDraft`、`DirectMessageAttachment` |
| 新增配置与进度 | `DirectMessageCapability`、`DirectMessageAppSubscription`、`DirectMessageSync`、`DirectMessageLabel`、`DirectConversationLabel`、`DirectMessageTemplate` |
| 新增清理记录 | `DirectMessageDeletion`、`DirectMessagePrivacyReceipt`、`DirectMessageTombstone` |
| 新增退订依据 | `AutomationOptOutSource` 将退订键与已验签的作用域指纹关联，可保留多个来源。按来源删除时保留其他有效来源。`AutomationStopFingerprint` 仅保留作用域内的单向指纹和时间，防止已删除的 STOP 被旧事件恢复。`AutomationRecipientAlias` 只存 Facebook 主页范围内评论人和私信收件人的单向指纹对 |
| 本轮新增字段 | `DirectMessageCapability.retryIntake` 默认为 false，仅表示临时中断需重投。`DirectMessage.reviewedAt`、`reviewedBy`、`reviewedSubjectId`、`reviewedEchoId` 初值均为 NULL。核对记录随原消息删除 |
| 既有表 | `Integration.directMessageCleanup` 为非空布尔值，默认 false。`Integration.directMessageUnlinkedAt` 为可空时间，`AutomationRun.messageRuleName` 为可空字符串，两者初始 NULL。保持初值，禁止臆填解绑时间、历史规则名、权限、历史活动或清理标记。共用 `AutomationOptOut` 结构不变 |

从 `593aa1971` 单独升级时，新增 3 张表、11 列、4 个约束和 5 个索引，无删减。隔离演练保留 68 行，包括在途人工回复。空库、存量升级、二次启动和中断恢复后目录相同。权限不足和 DDL 中断均阻止启动。该路径中断时已增加 4 列，须用同版入口恢复。前一版入口会尝试删掉 3 张表，演练已触发保护退出，禁止用于回退。

**历史退订范围**。新版只在验签成功的登录方式下记录 STOP，两种 Instagram 登录仍共享拦截判断。Facebook 在保存私信回执和清理 90 天运行日志时，按同一主页的回执保存评论人和收件人的指纹对。若升级前已有收件人的 STOP，系统同时为已有的收件人及对应评论人退订记录补记来源。即使 STOP 早于回执，清理后也继续拦截自动私信，保留公开回复。解绑后仍可按已验签的主页与收件人删除关联，保留其他有效退订来源。

升级前的退订行没有来源记录时，仅按同登录、同账号的已验证身份或尚存的回执处理。另一登录中的同名行、升级前就已丢失回执的历史别名均不能凭相同字符串判为同一人。若遇此类历史请求，由负责人单独核实来源并记录待处理范围。回调完成只覆盖已核实范围。不得批量扩删或回填推测的关联。

正常入口 `var/docker/entrypoint.sh` 先执行 `pnpm run prisma-db-push`。失败时 `[startup-sync] schema sync FAILED`、进程非零退出，应用未启动。运维暂停发布，在受控环境留存原始错误，对外交接只给脱敏分类、时间与退出码。

1. 连接或权限问题先核对网络、角色和所有权。低权限排练报 `permission denied for table AcceptedOrganizationInvite`，退出 1，目录未变。
2. 发现数据丢失警告立即停，复核镜像和差异，走前向修复。禁止 `--accept-data-loss`、`--force-reset`、删表删列、跳过入口或手工修改库来消除报错。
3. 锁等待或中断后先查阻塞与目录。取消 Integration 的 DDL 得到 `canceling statement due to user request`，退出 1，留下 16 个枚举和 1 列，原数据完整。解除阻塞并以表所有者正常重启后收敛。重复失败交数据库负责人，禁止无限重启。
4. 只有在确认同步尚未改变任何对象时才可退回原镜像。一旦已扩展或状态不明，保留现有 schema，按下文降档。旧版 Prisma 客户端能读取 9 个渠道、14 个帖子和 2 项退订，**旧版入口却计划删除 20 张表**，因 9 个非空清理标记和测试标签触发保护退出 1。不得启动旧版入口或绕过同步。旧二进制需单独评审兼容方案。

## 3. 运行配置

运维核对 API、前端服务器与 orchestrator 同版同配置。以下开关均来自进程环境。服务执行时读值，前端布局在服务端生成标志，注册逻辑仅在 backend 初始化时执行。清单通过环境注入，变更后由负责人安排整个 Pod 重启，重新载入页面。改这些开关无需重建前端。`dev` 为单副本 `Recreate`，须安排中断窗口。

| 设置 | dev 配置示例 | 生效条件与核对方法 |
| --- | --- | --- |
| `DIRECT_MESSAGES_ENABLED` | `"true"` | 默认关。关时菜单隐藏、直接访问回 Launches、列表与事件流返回 404。保留删除处理及独立评论路径 |
| `DIRECT_MESSAGES_WEBHOOKS_ONLY` | `"true"` | 两个开关都去空格、忽略大小写，未设、空、false、0 为关，其余非空为开。总开关开启后，本项开即只收。仅使用已有授权，查看不推进已读，禁止人工发送、输入提示、反应和写操作。撤除本项会进入完整模式 |
| `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED` | `"false"` | 默认关，仅去空格后 true（忽略大小写）或 1 开启。API 每次计算资格还检查渠道和拒绝记录 |
| `DIRECT_MESSAGES_TEMPLATES_ENABLED` | `"false"` | 控制消息模板管理和聊天输入框的模板入口。未配置时关闭。设为 `true`、启用完整私信模式且所选 Meta 渠道具有发送权限时才显示。此开关仅控制界面，不改变 API 授权。 |
| `DIRECT_MESSAGES_MEDIA_RETENTION_DAYS` | `"0"` | 未设、空、0、格式错误均不自动清理。正整数 N 从服务端收到或原始上传算起，满 N × 24 小时后，Postiz 附件接口立即拒绝读取。后台清理任务删除文件，保留文字与过期占位。若 Azure 允许匿名读取，持有 Blob 地址的人在对象删除前仍可直接读取。已清除文件不会因延长保留期恢复。未清扫行按当前策略判断 |
| `DIRECT_MESSAGES_FACEBOOK_PROFILE_ENABLED` | 未加 | API 在入站及资料访问时检查，只有字面量 `true` 生效。另获 BAUPA、确认所有适用 Page 覆盖且在完整模式收到合格发信人消息后，才开放 Messenger 资料读取 |
| `RUN_CRON` | 原值 `"true"` | 注册和执行条件见第 5 节。该设置还影响既有工作，禁止用它代替私信开关 |

**TikTok Business 授权。** 权限名已内置。升级时移除旧的 TikTok 私信权限映射配置，残留值会被忽略。原先使用空映射或部分映射的环境，升级前先核对应用审批范围。完整模式会在下次连接或重新授权时请求全部四项，详见[权限手册第 7.4 节](permission-requests.md)。

| 私信模式 | 对 TikTok Business 授权的影响 |
| --- | --- |
| 关闭 | 连接仅申请原发布权限，不启动私信探测 |
| 只收 | 不追加私信权限。只有原授权、资格及已有订阅均有效时可收件 |
| 完整 | 连接或重新授权时追加 `message.list.read`、`user.account.type`、`message.list.send`、`message.list.manage` |

重启只更新运行模式，刷新令牌无法扩大用户同意范围。已连接的渠道缺少私信权限时，由商户在完整模式下对原渠道重新授权。检查 `GET /api/integrations/list` 返回的 `directMessages`。缺读取或账号类型权限时为 `missing_consent`。状态为 `ready` 但 `send=false` 时，先确认是否只收，再检查发送授权和平台拒绝记录。不要用 `manage` 推断能否发送。

**评论独立。** `AUTOMATIONS_VERIFY_TOKEN` 是 Meta 共用握手值。设置该值后，只有 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY` 控制评论只收模式。未设、空、`false` 或 `0` 均允许执行评论自动化。**升级前**，原先依赖旧开关禁用评论执行的环境必须改用 `COMMENT_AUTOMATIONS_WEBHOOKS_ONLY=true`。仅为私信配置握手值时也要显式设置该项。核对配置来源，勿打印握手值。

**读取时机证据。** 本地同一构建重启后，收件段 `directMessages=true`、`directMessagesAutomations=false`，完整段两者为 true，关闭时均为 false。第二项只代表人工操作模式。浏览器包里的 `NEXT_PUBLIC_BACKEND_URL` 仍为构建值 `/api`，更改前端公开值必须重建。API 运行期另取同名变量作为外部回调基址，需绝对 HTTPS 地址，不带凭据、查询或片段。相对值在排练中产生配置警告。头像与渠道能力的门控由模拟 HTTP 用例核对。

## 4. 发布前的依赖与顺序

1. **负责人和运维**核对第 1、2 节，确认 PostgreSQL、Redis、Temporal 可用，代码与配置匹配。由负责人在安全渠道核验现有登录凭据和签名配置，只确认存在性及所属应用。禁止把凭据、授权头、回调原文或临时链接放进清单或报告。
2. **负责人和存储运维**确认 API 与 worker 使用相同的 `STORAGE_PROVIDER`，并能读写和删除同一批私信文件。核对网关允许 25 MiB 加 multipart 开销，保留存储账户生命周期设置。
   - `local` 使用绝对路径 `UPLOAD_DIRECTORY`。将该目录和路径末尾追加 `-dm` 的同级目录都挂载到持久存储。静态文件服务不得公开私信目录。
   - `cloudflare` 使用同一账户下名为 `<CLOUDFLARE_BUCKETNAME>-dm` 的独立私有 R2 桶，关闭该桶的所有公共域名。存储失败时不得回退到发布媒体库。
   - `azure` 通过 HTTPS 访问，API 与 worker 共用 `AZURE_CONNECTIONURL`、`AZURE_CONTAINER` 和 `AZURE_BASEPATH`。dev 沿用 `fbrdevstorage` 的 `postiz` 容器，在 `dev/dm/` 下存放私信文件。未配置基础路径时使用容器根目录下的 `dm/`。普通媒体继续使用原路径。
     - 会话附件和草稿使用 `dev/dm/<organizationId>/<conversationId>/<attachmentId>`。模板配图使用 `dev/dm/<organizationId>/<integrationId>/templates/<uuid>.<extension>`。
     - 首次上传后，Azure 会按对象路径显示 `dm/` 及子目录。私信文件与普通媒体沿用相同的 [Azure 默认存储加密](https://learn.microsoft.com/en-us/azure/storage/common/storage-service-encryption)，无需额外密钥、环境变量或数据库列。
     - dev 的 `postiz` 容器允许[按 Blob 地址匿名读取](https://learn.microsoft.com/en-us/azure/storage/blobs/anonymous-read-access-configure)。`dm/` 仅用于组织文件。知道完整 Blob 地址的人可绕过 Postiz 直接读取文件，包括草稿。不要在日志、前端返回值或排障材料中暴露地址。Postiz 的鉴权和链接撤销只作用于应用接口，清理时还须确认 Blob 已删除。
     - 如其他环境使用旧版独立容器，先排空在途及清理任务。迁移前确认目标容器的访问策略符合该环境要求。应用不会自动搬迁已有文件。
3. **运维**核对 API 与 worker 的 `TEMPORAL_ADDRESS`、`TEMPORAL_NAMESPACE` 一致。目标命名空间要有 `organizationId`、`postId` 两个 Text 搜索属性，或有足够空位和注册权限。本地默认空间曾出现 `Backend failed to start` 和 `3 INVALID_ARGUMENT: Unable to create search attributes`。先修正命名空间或容量，再正常启动。
4. **负责人**复核差异，按团队流程另行授权推送，处理真实密钥并执行首次应用。**运维**在获准窗口发布匹配的候选镜像，保持只收。核对实际启动日志包含 `[startup-sync] database schema is in sync`、`Backend started successfully` 和 `Orchestrator health check listening`，并验证登录页面与 API。任一缺失，暂停升档。
5. **运维**核实任务和流式链路。**负责人**按第 6 节在平台侧核对回调与订阅，按[权限指南](permission-requests.md)核实各登录方式的授权。完整模式会在连接或重新授权时请求所有受支持 Meta 登录方式各自的私信权限。测试角色专用演示环境与商户环境隔离。
6. **负责人批准、运维执行**。核实平台批准范围后，显式设置 `DIRECT_MESSAGES_ENABLED=true` 和 `DIRECT_MESSAGES_WEBHOOKS_ONLY=false` 并重启。**商户**对已有渠道重新授权。检查同一渠道保留历史、标签及模板，重新探测授权、订阅并排队回补。BAUPA、Human Agent 与正数保留天数分开评审、逐项变更。

## 5. 任务、实时链路与健康检查

运维在正确的命名空间查看运行中工作流、下一运行时间、启动历史、活动完成和队列 `main` 的 worker。可使用只读命令 `temporal workflow list --address "$TEMPORAL_ADDRESS" --namespace "$TEMPORAL_NAMESPACE"` 与相同参数的 `temporal workflow show --workflow-id <ID>`。在受控终端检查，勿复制完整历史。没有报错无法证明注册成功。

| 工作流 | 注册或触发条件 | 安全日志标记与判定 |
| --- | --- | --- |
| `directMessageReconciliationWorkflow` | backend 的 `InfiniteWorkflowRegister.onModuleInit` 在收件开启且 `RUN_CRON` 非空、不等于小写 false 或 0 时启动。固定 ID `direct-message-reconciliation`，每天 03:00 UTC | `directMessageReconciliation` 的 scanned、queued、failed 和 outcome。注册异常可能没有日志，必须核查实例和活动 |
| `directMessageRetentionWorkflow` | 同一入口，正数保留期且 `RUN_CRON` 去空格、转小写后非空且非 false/0，与收件开关无关。固定 ID `direct-message-retention`，UTC 每小时整点 | `directMessageRetentionSchedule` 的 failed、`directMessageRetention` 的 count、removed 和 outcome。阶段值 0 不应注册新任务。开启后同时检查文件消失和占位 |
| `directMessageSyncWorkflow` | 授权成功、对账、完整模式的页面恢复或失败重试，ID 前缀 `dm-sync-`。空库或距上次成功超过 24 小时可恢复，详情不足 20 条可定向补拉，渠道冷却 5 分钟 | `directMessageSync` 的 scanned、details、outcome。限流时保留断点并退避，持续失败核对权限及文件夹。授权后首次派发失败会显示重试。派发失败和执行失败都保留本次五分钟冷却。冷却期间重新进入或重试均不重复派发。若失败状态无法保存，检查 `directMessageSyncDispatch` |
| `directMessageMediaWorkflow` | 收件开启时派发待转存附件，ID 前缀 `direct_message_media_`。API 启动和每 30 秒补派，独立于定时注册 | `directMessageMedia`、`directMessageMediaDispatch`、`directMessageMediaRecovery`。持续 retry 核对网络、附件存储和租约。遗弃草稿清理 `directMessageDraftCleanup` 和快拍预览清理 `directMessageStoryCleanup` 在关闭收件后仍执行。快拍补识别后立即停止展示附件，在途写入结束后先清文件再清附件记录，失败时下轮重试 |
| `directMessageDeletionWorkflow` | 经核实的删除请求按需启动，ID 前缀 `direct_message_deletion_`。API 启动和每 30 秒补派，独立于收件、发送、定时开关 | `directMessageDeletionDispatch`、`directMessageDeletionRecovery`、`directMessageDeletion`。确认 complete、活动成功、原文件不可访问。持续 retry 应恢复同一存储和 worker |

排练中 `RUN_CRON=1`、保留 7 天时两个固定 ID 各一份，重启未重复注册。关闭定时开关后**已有计划仍可能存在**。对账执行时检查收件及渠道资格，单改 `RUN_CRON` 无法保证已有对账停止。保留任务执行时复查定时开关和天数。回调 200 只表示受理。排练曾在受理后出现 `RetryPolicy.maximumAttempts must be a positive integer`，修复版 worker 接管原任务后文件才被删除。关闭收件仍能去重并完成删除。

用测试会话经网关打开 `GET /api/direct-messages/events?integrationId=<测试渠道>`。逐帧到达的 `text/event-stream` 不应缓冲、压缩或夹带正文。本机 nginx 初验时 ready、change、首个心跳分别在 81、173、20112 毫秒出现，复验为 134、191、20142 毫秒。心跳间隔 20 秒。实际网关须另验超时与刷新，时间点仅为样本。

- 使用共享连接时，若晚加入的渠道缺席于旧握手，浏览器会用当前游标补拉一次，核对访问权限。已加载的视图收到 401、403 或 404 时清空旧数据。新授权的渠道等待自己的 `ready`，20 秒未确认则仅重试该订阅。其他渠道保持连接。
- 断线后带上最后**已应用**水位 `Last-Event-ID`，全抖动每次从零至上限重新抽取，上限依次为 1、2、4、8、16、30 秒，此后固定上限 30 秒。只有当前流 ready 且补拉全部成功才重置。后续页失败或旧请求迟到不得重置。
- 退避中收到 `online` 时取消原计时器，立即重试一次。连接中或已打开时忽略重复事件，再失败就用下一档。流或补拉返回 401/403、退出或离开页面后停止。切回前台检查漏收，确认按游标补齐且无轮询、重复行或跨渠道数据。

### 凭据轮换与未确认的回复

原有可收件绑定在凭据轮换及临时探测故障期间会对相关签名投递返回 HTTP 500，请求平台重投。已成功提交的同批事件会按原身份去重。恢复至 `ready` 后核实重投及归档，若平台已停止重试则检查最近历史补扫，不能承诺找回平台已不提供的消息。明确撤权、隐藏和解绑的渠道不会借重投绕过准入。隐藏渠道仍可刷新发布凭据，刷新时不发起私信探测或安装私信订阅。当前授权探测被拒后只保留本地共享已读，不再向平台发已读动作。

两种 Instagram 登录和 TikTok Business 若丢失发送结果，先检查原生会话。距尝试满 60 秒后，在有发送权限的完整模式下核对发送时间和内容。仅当能确认同一会话内唯一一条候选纯文本回显来自本次回复时，才勾选已核对并关联。系统保留原回复和平台回执，并记录核对时间、有效成员和登录主体。保存核对结果不会发送消息。

关联回显前须先发送或清空当前草稿，包括文字、附件、模板和帖子。只有确认不再需要时才点「丢弃草稿」。保存关联期间，编辑器会锁定。若提示「无法确认核对结果」，请关闭会话以刷新收件箱，重新打开后核实原回复状态，切勿重复发送。

- **Instagram**。无可靠回显时，须等对方在原尝试后发来新消息，核对后才可选择保留送达未确认状态。该操作不标记成功或失败，也不能重试原请求。仅在当前授权和窗口允许时回复新问题。
- **TikTok Business**。对方发来新消息或 48 小时活跃期届满后，旧回复仍可逐条核对，既不占用新的发送名额，也不阻止发送新回复。只有回显和待确认回复能一一对应时才可关联。若同一回显可能来自多次尝试，保持未确认状态。当前阶段的待确认回复仍预留名额，关联后只计一次，不能手动释放。

### 可选的 Human Agent

负责人先核实对应应用与登录路径的功能批准。运维启用实例开关后，在授权的数据库事务中只对审核通过的单个渠道配置能力。普通授权和刷新不会证明已获此功能。下列参数化示例供未来获准操作。本地在一次性 PostgreSQL 17 的只读事务中用 PREPARE 检查过语法与字段，未执行更新。

第一步按 `$1` 工作区、`$2` 渠道锁定活动行。第二步绑定已复核的 `$3` 归档代次、`$4` 拒绝时间（首次为 NULL，明确恢复时用读到的原值）、`$5` 登录标识。每步都必须恰好命中一行，身份、凭据版本、审批或时间不符就回滚。两步在同一事务中执行，检查返回结果后才可提交。

```sql
SELECT id, "providerIdentifier" FROM "Integration"
WHERE "organizationId" = $1 AND id = $2 AND "deletedAt" IS NULL
  AND NOT disabled AND NOT "directMessageCleanup" AND NOT "refreshNeeded"
  AND NOT "inBetweenSteps"
FOR UPDATE;

UPDATE "DirectMessageCapability" AS c
SET "humanAgentApproved" = true, "humanAgentEnabled" = true,
    "humanAgentRejectedAt" = NULL
FROM "Integration" AS i
WHERE i."organizationId" = $1 AND i.id = $2
  AND i.id = c."integrationId" AND i."organizationId" = c."organizationId"
  AND i."credentialRevision" IS NOT DISTINCT FROM c."credentialRevision"
  AND i."internalId" = c."internalId" AND i."providerIdentifier" = c."providerIdentifier"
  AND c."archiveGeneration" = $3 AND NOT c.retired AND c.status = 'ready'
  AND c."humanAgentRejectedAt" IS NOT DISTINCT FROM $4::timestamp
  AND c."providerIdentifier" = $5
  AND c."providerIdentifier" IN ('facebook','instagram','instagram-standalone')
RETURNING c."integrationId", c."humanAgentEnabled";
```

重新打开会话，确认常规窗口结束且未满七天时才允许逐条确认客服答复。出现 `direct_messages.human_agent_rejected` 时该渠道被禁用。先核对平台批准与登录路径，禁止自动清除拒绝时间。单渠道降档沿用相同锁与条件，只将 `humanAgentEnabled` 设为 false，保留拒绝时间。审批撤销时也撤回 `humanAgentApproved`。

## 6. 平台侧核对

负责人以 HTTPS 外部 API 基址拼接下表路径。dev 清单的基址为 `https://postiz.connexup-dev.net/api`，未向该地址发请求。先核对实际路由、应用归属和回调类型再登记。路径中的 `:platform` 依次替换为下表登录名。

| 登录路径和 Webhook | 负责人应查的订阅与应用行为 |
| --- | --- |
| `facebook` · `/public/automations/facebook` | 核对 App 的 page 对象和 Page token 对应主页的 `subscribed_apps`。两层均需 `messages`、`messaging_postbacks`。按应用支持合并 `messaging_referrals`、`message_echoes`、`message_reactions`、`message_reads`、`message_deliveries`。保留 `feed` 与其他已有字段 |
| `instagram` · `/public/automations/instagram` | 核实专业账号关联的 Page、Page token、Connected Tools。应用读取 instagram 对象，再合并到关联 Page。两层必需同上两项。按支持情况核对 `messaging_referral`、`message_reactions`、`messaging_seen` 以及上行的可选字段。单复数以实际读回为准 |
| `instagram-standalone` · `/public/automations/instagram-standalone` | 负责人在应用后台查消息字段。代码在 `graph.instagram.com` 用 IG 账号凭据核对会话访问和账号订阅，保留 `comments`，合并 `messages`、`messaging_postbacks`、`messaging_referral`、`message_reactions`、`messaging_seen`、`message_echoes`。必需两项仍为消息和回传，无 Page 安装。两种 IG 可共用回调，由签名和接收账号分流，不能靠路径猜测 |
| `tiktok-business` · `/public/automations/tiktok-business` | 获准且完整模式、授权及资格探测成功后，代码调用 `/business/webhook/update/` 注册 `DIRECT_MESSAGE`。同应用跨工作区共享成功记录，失败重试，只收时复用已有成功登记。负责人须另查门户有效订阅和回调地址，再查 `im_receive_msg` 与 `im_send_msg` 是否到达。成功写入和本地记录不能证明远端仍在投递 |

- **连接与读回**。授权及刷新时探测当前凭据，完整模式才为私信写入缺少的字段，保留其他订阅。运维核对 `GET /api/integrations/list` 的 `directMessages.status`，必要时用受控只读查询按工作区、渠道、代次读取 `DirectMessageCapability` 的 `status`、`probedAt`、`appFields` 和 `accountFields`，与平台读回对照。缺失必需字段、仅有评论或写入后未读回都要暂停升档。直接 IG 的应用层、TikTok 的远端订阅须负责人另验。切勿覆盖商户菜单或问候语。
- **握手和投递**。GET 成功应原样返回 challenge，失败 403。Meta 核对共用验证值与对应应用的原始字节签名，TikTok 用自己的 challenge 和 `TikTok-Signature`，本地按时间戳与原始正文验签，容差五分钟。POST 正常 200、`received: true`。404 查开关及路径，403 查签名与时间，400 查格式，500 查归档或处理异常。可查 `[automations] rejected an unsigned webhook`（限频）、`[automations] could not process signed webhook`。成功必须再核对正确工作区会话与 SSE，同一事件只出现一次。不得用 200 或仅有日志判断已入库。
- **删除与撤权**。登记 `POST /public/direct-messages/:platform/data-deletion` 和 `POST /public/direct-messages/:platform/deauthorize`，即使收件关闭也保留路由。Meta 使用相应登录方的 `signed_request`，删除返回 `confirmation_code` 与 HTTPS `url`。`GET /public/direct-messages/status/:code` 只报告 `pending`、`completed` 或 `unresolved`，未知码 404。撤权及 TikTok 请求返回 `received: true`。签名或用途不符 403，受理失败 503。仅有应用级用户标识时禁止猜测对话人，未映射请求由负责人排查。记录是否真正完成指定范围清理，详见[真实平台手动验证](manual-verification.md)。

**模板图片排查**　保存本地选取的图片时，后端以 `NEXT_PUBLIC_BACKEND_URL` 生成 HTTPS 地址。Azure 对象路径为 `<AZURE_BASEPATH>/dm/<organizationId>/<integrationId>/templates/<uuid>.<extension>`。解绑或关闭组织后，Postiz 模板图片接口的旧 URL 应立即返回 404。另行检查删除任务是否完成、存储对象是否已删除。若失败，恢复存储访问并保留待处理记录供重试。删除单个对话人的记录不影响模板。清理遇到失败对象时，任务会继续处理其他文件，保留失败项供下次重试。主动删除或更换模板图片时，若存储暂时不可用，后台按批重试。

## 7. 放行、定位与回滚

每次升降档后运维重启同版服务并重新登录验证。先查生效配置与启动时间，再查同步、API、Temporal、网关和平台订阅，最后查授权及数据归属。发现同步失败、越权、意外发送、订阅不一致、删除停滞或原数据异常，立即停升档，记录版本、UTC 时间、影响范围、匿名关联号、耗时、数量和安全结果。禁止记录正文、个人标识、临时 URL 或完整 HTTP 日志。

1. **先关 Human Agent**。设置 `DIRECT_MESSAGES_HUMAN_AGENT_ENABLED=false`。本地已验证两天前且无广告延长的会话变为超时，新会话仍可正常回复。若头像授权出现问题，独立关闭资料开关。
2. **再关发送**。恢复 `DIRECT_MESSAGES_WEBHOOKS_ONLY=true`，总开关仍开。历史可读，消息 POST 返回 403 `read_only`，授权渠道的签名入站仍可见。勿重发确认中的请求。
3. **必要时关收件**。设置 `DIRECT_MESSAGES_ENABLED=false`。确认入口隐藏，历史和事件接口 404，评论按原设置继续。保留删除路由、worker、存储与队列。若还须暂停自动保留清理，单独把天数改为 0 并检查在途任务。复核第 2 节的旧版入口限制。
4. **保留订阅**。只有负责人明确决定退役才可另行取消，并记录应用、对象、时间和影响范围。单商户解绑不取消 TikTok 应用级订阅。停止期间事件可能无法完整回补。问题修复后从只收重新核验，再申请升档。

真实账号操作、原生客户端收件与平台差异另记于[手动验证清单](manual-verification.md)。未获批、没有账号、未部署或未录屏均不改变[本地验收结论](../direct-message-management-implementation/rehearsals/26/README.md)。
