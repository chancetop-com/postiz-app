# 建立 v2.27.0–v2.31.0 上游安全修复账本

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-03
Blocked by:

## Question

逐提交扫描 `refs/tags/v2.26.4..refs/tags/v2.31.0` 的全部 105 个提交的一手 `git show` 差异，把所有安全修复与随功能夹带的安全加固逐项登记为 `S-*` 账本，确保本次升级的核心目标「安全更新真正落地」有精确的代码入口和可运行验收场景（不以提交存在或上游公告充数）。重点深挖但不限于：

- `v2.27.0` 安全更新：`f8251805f`（request/upload/plan checks）。
- `v2.28.0` 安全更新：`7d7a83b9c`（webhooks/uploads/channel connect ownership & binding checks）。
- `v2.30.0` 安全更新：`9b382b32c`（Node `22.24.0` 安全版本，对照定制 `k8s/Dockerfile`、`k8s/tests/*`、`package.json`）、`9ab9c6010`（激活码错误拒绝返回 4xx 而非 500）、`6d378aec6` / `7452a852e`（一次性邮箱与 `+` 号注册限制）。
- `v2.31.0` 安全更新：`417464a48`（Copilot 请求体数组数量上限）、`fac8de3ed`（钱包登录 state 与 OAuth 防双击）。
- 随功能夹带的安全加固：`4fcbf49f2`（链接预览抓取 SSRF 与 LinkedIn URL 加固）、`04215eb2f` / `9efaf51e7` / `8586d815c`（24h 免登录删号链接令牌安全与商户共享账户风险）、`d4f06d744`（连接失败跳转 URL 校验）、`b7c57fd23`（视频裁剪媒体域名校验），以及其余提交中任何涉及鉴权、租户隔离、重定向、SSRF、注入、上传、DoS、加密或凭证日志的改动。

每项须记录：来源标签与提交 SHA → 上游精确入口（文件/函数）→ `HEAD@658818611` 对比现状（同/重叠/分叉/缺失 + 当前行为）→ 与定制功能的冲突风险（尤其是否影响商户共享账户、SSO、Azure、私信/评论、SAU）→ 自拟可运行验收场景（入口、输入、预期拒绝/放行）→ 归属表面票（[裁决身份登录、会话、删号链接与组织权限](04-identity-session-deletion-org.md) / [裁决渠道授权、重新授权提示、Webhook 与私信/评论兼容](05-channels-reconnect-webhooks-inbox.md) / [裁决发帖排程、Temporal v1.1.3 工作流与社交渠道 Provider](06-publishing-workflow-v113-providers.md) / [裁决媒体存储、上传校验、视频裁剪与链接预览卡片](07-media-uploads-clipping-link-previews.md) / [裁决 Copilot / MCP 工具、计费界面与本地化文档](08-copilot-mcp-billing-locales.md) / [裁决数据库升级、Node 22.24.0 依赖与构建运行环境](09-database-node2224-runtime.md)） → 证据方式（离线 / 需库 / 候选镜像 / 外部待验）与是否涉及 `fbr-env-project` / 外部仓库联动。

## Answer

已完成全部 **105/105** 个上游提交（61 非合并 + 44 合并，均已做一手 `git show` 与合并提交 `--cc` 核查）审计，共登记 **33 项**原子 `S-*` 安全条目：`v2.27.0` 7 项、`v2.28.0` 6 项、`v2.30.0` 5 项、`v2.31.0` 4 项、随功能夹带加固与新风险面 `S-F-*` 11 项；`HEAD@658818611` 对比现状为：同 **0**、重叠 **5**（`S-27-2`/`S-28-2`/`S-30-2`/`S-30-4`/`S-F-4`）、分叉 **6**（`S-27-1`/`S-28-5`/`S-30-1`/`S-31-2`/`S-31-3`/`S-F-5`）、缺失 **22**；表面票分布：04(11)、05(4)、06(2)、07(6)、08(8)、09(2)。另单列 `v2.26.4` 28 项安全基线回归检查表：**16 项**（15 直接再改 + `S-H1` 间接关联 `proxy.ts`）须回归，尤以 `S-C2`/`S-M3`/`S-M4`/`S-T1`/`S-T2` 风险极高。最高危定制交叉项：`S-F-3`（24h 免登录删号链接共享 `JWT_SECRET`、露 PII 且威胁商户共享账户）、`S-30-1`（Node `22.24.0` 在定制 `k8s/Dockerfile` 等处滞留 `22.23.4`）、`S-28-6`（跨浏览器渠道确认 428 与商户 iframe popup）、`S-F-4`（dashboard `redirectUrl` 缺 `connectLinkRedirectHost`）、`S-F-5`+`S-28-3`（Azure 缺预签名、移 `isStoredUrl` 撞上仍敞开的 `save-media`）、`S-F-7`（API 改期须保 `CheckBrowserSchedulePolicy`）、`S-F-10`（`instagram.provider.ts` 错误日志可能泄漏 `access_token` URL）。`fbr-env-project` 与 `social-auto-upload` 已只读核查，`publish-task-gateway-web-api` 未挂载须后续票核实。详见 [03 安全账本](../assets/03-security-fix-ledger.md)。
