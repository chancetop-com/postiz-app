# 建立上游安全修复账本

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-03

## Question

把 v2.26.3 与 v2.26.4 的全部安全修复逐项登记成账本，作为实施阶段「合并后解决」的判定依据；每项须落到具体入口而非提交标题。条目至少覆盖：

- `6e0a37db9`（2026-12-07 审计收口）的 Critical/High/Medium/Low 全部条目：`?loggedAuth=` 仅限移动端 `/provider/` 页、httpOnly auth cookie 优先于 header（含 `/user/switch`）、agent chat 转义时序、PoliciesGuard `/auth/` 前缀判定、OAuth 同意页 `frame-ancestors 'self'` + `X-Frame-Options`（含 `/modal/:style/all` 例外）、扩展 `externally_connectable` 白名单与自有 backendUrl 复检、`canSeeApiKey`、session JWT 365 天与 `User.sessionsValidAfter`、重置链接 20 分钟一次性、`/public/stream` 仅本服务器存储（`isStoredUrl`）、`/third-party/function` 仅 `@DashboardFunction`、OAuth 图片仅回路径且须为组织自有媒体、`approved-apps` 字段收窄、`getUserByEmail` 精确匹配、邮件注册校验。
- `d3eff9ce8`：reset / activation / session token 用途分离。
- v2.26.4 安全组（以最终代码树为准，不以中间提交为准）：成员移除/重加时吊销 OAuth 授权（`3fdc30779`）、token 仅在批准用户仍为活跃成员时有效（`14ea2c6c6`）、payment account 仅管理员可见（`f59f92959`/`6420eaaee`）、billing sync/read 权限最终状态（`97793802d` 后有 `8d853fe2e` 放开 member sync，须以 v2.26.4 树实测判定）、autopost 套餐门禁（`6a4bc8ec9`/`4220c234b`）、评论组织隔离（`b4603555b`）、compose 端口绑 localhost（`337a52107`）、视频流不压缩（`3266585ec`）、无 billing 时的权限对齐（`5b91d7bb0`）。

每项登记：上游入口（文件/函数）→ 定制端 HEAD 现状（同/重叠/分叉，必要时附入口行为对比）→ 攻击或验收场景（入口、输入、预期拒绝或放行）→ 归属表面票（04–09）→ 实施阶段证据方式（离线可测 / 需库 / 需真实平台外部待验）。上游增量零测试文件，场景须自拟，不得以「上游已修」代替场景。

## Answer

共登记 28 项（`6e0a37db9` 16 项＝Critical 4＋High 1＋Medium 5＋Low 6；`d3eff9ce8` token 用途 2 项；v2.26.4 安全组 10 项，billing 以最终树判定为 sync 放开成员、read 仅管理员），逐项以上游入口→HEAD 入口对比→自拟场景（入口·输入·预期）→归属表面票（04–09）→证据方式核验至 `git show` 实测；HEAD 判定为同 1 项（S-C4 PoliciesGuard）、重叠 4 项（S-M4 重置一次性缺一半、S-T1/S-T2 fork 以域分离密钥与形状校验实现用途分离、S-V5 billing sync 一致而 GET / 缺守卫）、分叉 23 项（S-C1、S-C2、S-C3、S-H1、S-M1、S-M2、S-M3、S-M5、S-L1～S-L6、S-V1、S-V2、S-V3、S-V4、S-V6、S-V7、S-V8、S-V9、S-V10），外部待验 2 项（S-M1 扩展真实浏览器面、S-M5 Azure 实桶腿）；账本见 [03 安全账本](../assets/03-security-ledger.md)。
