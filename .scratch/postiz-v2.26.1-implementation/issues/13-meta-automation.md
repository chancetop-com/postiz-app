# 13: Meta 旧渠道权限与评论自动化

**What to build:** 组织成员从老渠道列表重连后能看到实际获准的动作，符合条件的评论才触发回复或私信，退订会持续生效。

**Blocked by:** [01 构建可运行的 v2.26.1 集成版本](01-merge-and-run.md)

**Status:** resolved

**Source:** [实施规格](../../postiz-v2.26.1-wayfinder/spec.md) · [核实旧库索引和已有渠道权限在升级时如何变化](../../postiz-v2.26.1-wayfinder/issues/02-upgrade-state.md#answer) · [核对商户身份、邀请与渠道回调在新版中的组织归属](../../postiz-v2.26.1-wayfinder/issues/04-identity-channels.md#answer) · [核对新增自动化、分析与可选服务的启用条件](../../postiz-v2.26.1-wayfinder/issues/06-upstream-surfaces.md#answer)

- [x] 分别运行默认关闭、仅收 Webhook、完整启用。核对菜单、直达页面、编辑器、已签名回调与普通排期。仅接收模式处理 STOP 并记录退订，普通评论不执行动作。
- [x] 从旧渠道权限为空的记录加载渠道列表，比较即时结果和后台完成后的再加载。完整启用时 Facebook Page 和经 Facebook 授权的 Instagram 仅探测符合条件的记录，同一渠道 24 小时至多尝试一次。
- [x] 独立 Instagram 通过连接或重连保存可选私信权限。验证旧探测结果不会覆盖期间重连写回的权限。嵌入页从权限提示重连后回到原组织和渠道。
- [x] 通过有效评论触发匹配的启用规则，按当前组织套餐、额度、权限和退订状态观察实际公开回复或私信。记录成员及管理员各自的计费反馈。

## Answer

### 变更内容
1. **嵌入页权限提示重连与通道刷新**（[automations.tsx](file:///Users/chancetio/.gemini/antigravity/brain/97c5b793-3a73-4176-ae16-ef003bbd4fc6/scratch/worktrees/ticket-13/apps/frontend/src/components/automations/automations.tsx)）
   - `ReconnectBanner` 从直接设置 `window.location.href = url` 改为调用 `openChannelOAuth(url)`，在弹窗被拦截时通过 `useToaster()` 提示警告。嵌入 iframe 时打开 `/channel-relay` 弹窗并携带当前标签页 `auth`/`showorg`/`impersonate`，保留原组织与渠道上下文。
   - `Automations` 组件通过 `subscribeToChannelUpdates(() => mutateChannels())` 在重连弹窗回传 `CHANNEL_UPDATED` 后原地刷新 `/integrations/list`。
2. **成员与管理员计费反馈**（[automations.tsx](file:///Users/chancetio/.gemini/antigravity/brain/97c5b793-3a73-4176-ae16-ef003bbd4fc6/scratch/worktrees/ticket-13/apps/frontend/src/components/automations/automations.tsx)）
   - 当 `billingEnabled && user && !user.tier?.automation_runs` 时，`ADMIN`/`SUPERADMIN` 显示跳转 `/billing` 的 `Upgrade` 按钮；`USER`（组织成员）隐藏 `/billing` 升级按钮并提示联系组织管理员升级（与后端 `SubscriptionExceptionFilter` 返回 `402` + `canManageBillingUi: false/true` 约定一致）。

### 回归测试与验证
- **后端与业务接缝**（`tests/meta-automation.test.ts`）：
  - 三种服务端模式（默认关闭、仅收 Webhook + `STOP` 退订记录、完整启用 + OAuth 可选 scope 与 `auth_type=rerequest`）。
  - 旧渠道 `scopes: null` 列表加载即时响应 vs 异步探测后重加载（仅探测符合条件的 `facebook` 与 `instagram`，跳过禁用、待刷新与 `instagram-standalone`，同一渠道 24 小时 Redis `fill_scopes:<id>` 锁最多一次）。
  - `instagram-standalone` 重连保存 `instagram_business_manage_messages` 启用私信；并发重连写回的新权限不被慢速后台探测结果覆盖。
  - 按套餐（无 Stripe 不限量、Free 402 区分成员 `canManageBillingUi: false` 与管理员 `true`、Standard 1000 额度耗尽拦截）、渠道权限（旧独立 IG 仅发公开回复跳过私信）与 `STOP` 退订执行动作。
- **前端界面与路由接缝**（`tests/meta-automation-ui.test.tsx`）：
  - `TopMenu` 与 `/automations` 服务端页面在关闭/仅 Webhook 模式下隐藏或重定向 `/launches`，完整启用下展示。
  - `ReconnectBanner` 在模拟 iframe（`window.self !== window.top`）下通过 `/channel-relay` 弹窗发起重连并在收到 `CHANNEL_UPDATED` 后刷新渠道列表。
  - `ADMIN` 显示 `Upgrade` 跳转 `/billing`，`USER` 隐藏按钮并显示联系管理员提示。
- **执行命令与结果**：
  - `NOT_SECURED= pnpm vitest run tests/meta-automation.test.ts tests/meta-automation-ui.test.tsx`：2 个测试文件全部通过（`meta-automation.test.ts` 8/8，`meta-automation-ui.test.tsx` 5/5）。
  - `pnpm typecheck`（覆盖 frontend、backend、orchestrator）：退出码 `0`。
