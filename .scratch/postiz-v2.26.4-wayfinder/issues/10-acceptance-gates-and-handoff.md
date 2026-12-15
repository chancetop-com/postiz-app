# 确定候选验收门禁与实施交接

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: 04, 05, 06, 07, 08, 09

## Question

收尾票：在前九张票结论齐备后，定死实施阶段的候选放行标准与交接形态（本图不执行任何门禁）：

- 门禁清单以 [v2.26.2 验收交接](../../postiz-v2.26.2-implementation/handoff.md) 与 [其 spec](../../postiz-v2.26.2-implementation/spec.md) 为起点逐项保留/增删：三应用 typecheck、根 lint、身份/SSO、渠道授权、发布/浏览器、媒体/积分、日历回归套件；存量库升级演练（按 [09 票](09-database-upgrade-and-tokens.md) 清单）；Temporal 历史回放（上游无 orchestrator 代码变更，但 posts 契约路径有改，保留回放并写明判定范围）；候选镜像构建与本地启动冒烟。
- 安全门槛：[03 安全账本](03-security-fix-ledger.md) 每一项须有其场景在最终候选上的实测结果（离线项立即执行、真实平台项进外部待验清单并写明待验责任与复验方式）；全项通过（外部待验除外且须逐项显式登记）才可称为「2.26.3/2.26.4 安全更新已解决」。
- 候选形态：实施分支与合入 `main` 的提交形态延续上轮的做法还是双亲真实合并，写明判定标准（可审计性 vs 历史洁净度）与证据留存位置（`.scratch/postiz-v2.26.4-implementation/` 沿用上轮目录形态，含 `security-acceptance-matrix.md` 与 `handoff.md`）。
- 交接清单：外部待验项、已知未决冲突、回滚点（基线提交 `f937f05e7`）的记录格式，确保实施会话无需回读本图即可执行。
- 部署手册（用户 2026-12-14 在 [04 身份票](04-identity-and-session.md) 提出）：实施 effort 的 `handoff.md` 须含一份面向部署者的手册，逐项写明部署要做什么——新增/变更环境变量清单及 fbr env project 注入位置与取值（如 `FRAME_ANCESTORS_EXTRA`）、生效方式（重启范围）、部署后验证命令与预期结果、回滚步骤；手册随实施交付，不在本图执行。

HITL 会话：grilling + domain-modeling。前置票任一未决时本票不得开工。

## Answer

收尾定案如下（用户 2026-12-14 两轮确认：首要保证 2.26.3/2.26.4 安全更新在最终候选上真实生效、本地项全部本地验证、真实验证出文档不阻断代码交付、`db push` 结论须有演练证据并回答部署者是否需额外操作）。本图只定标准、不执行任何门禁；执行与留证归实施 effort，目录沿上轮形态为 `.scratch/postiz-v2.26.4-implementation/`。

### 1. 候选形态：混合形态（Q6 选 A）

- **验收候选为双亲合并提交**（实施分支上，沿上轮 `delivery/` 命名）：第一父 = 冻结基线 `main@f937f05e784846a6dda8c9a5baded21742513adc`，第二父 = 上游 `v2.26.4@2174aebd2a17663f7617c6e84d481e81a67130d0`，树由地图 Notes 已决方法产生（基线 `v2.26.2@4a398a461488914be4322df19af1d489c8c40d9f` 投影三方试算）。候选后的实施修复为该分支后续提交；**任何产品代码变更即产生新候选 SHA，安全矩阵全量重跑、其余门禁按受影响面重跑**（沿上轮「每个产品提交后重跑安全批次」口径），旧 SHA 的证据不充数。
- **落 `main` 压平为单亲提交**（沿上轮 `3557d7c8d` 落地形态）：验收通过后以最终候选的产品树生成 `main` 落地提交，落地时断言「落地提交与最终候选的产品文件树逐文件一致」（`.scratch` 证据资产的差异单列、不计入产品树）并记录候选 SHA ↔ 落地 SHA 对应关系；`main` 保持单线历史，下次升级仍用投影试算（已知成本）。
- 每个交集路径（01 试算的 58 路：32 内容冲突 + 1 链接型 + 25 自动合并结果异于两版）须在实施票中有逐路径处置记录（采用上游 / 保留定制 / graft 适配及依据票号）；自动合并路径不得因「Git 没报冲突」免核；此前未知产品冲突按上轮口径在隔离检出中同输入对比两版、写明历史数据影响、携场景问用户，不得实施会话自行裁决。

### 2. 安全门槛：两层标准、术语与分类（Q2）

- **术语**（只在本票与实施交付物使用，不进 `CONTEXT.md`）：**最终候选** = 第 1 节定义的经全部本地门禁的候选提交 SHA，一切安全证据只锚定它；**安全已解决** = 本地门禁层全部通过 **且** 外部待验登记表中的每一项均已关闭后的宣称，未达成前不得使用该表述。
- **本地门禁层（通过才可合入 `main`、才可称代码交付完成）**：[03 安全账本](../assets/03-security-ledger.md) 28 项中，扣除不适用项（S-M1）与外部待验腿，全部离线/需库场景在最终候选上实测通过——场景口径以 04–09 修正后定案为准（尤其 S-C2 为「双凭据异用户拒绝 403 并清 cookie」而非账本原写的 cookie 优先、S-M5/S-V9 以 07 的 headers 合并与置换口径、S-M3/M4/T1/T2 以 04+09 的 fork 机制适配）。S-M5 本地桩腿计入本层必过、Azure 实桶腿计外部待验。任一必测项失败、跳过或未执行即阻断，不做部分通过放行。
- **分类裁定**：`S-M1` 扩展记**不适用关闭**（生产 `EXTENSION_ID` 为空、fork 不分发扩展；附触发条件：未来要分发扩展须为 fork 域名另行适配白名单并另行登记，不在本图）；`S-V6` autopost 门禁计**必过**（候选环境以测试配置启用门禁实测创建/更新/激活拒绝与暂停放行、前端保持表单；生产未配 `STRIPE_PUBLISHABLE_KEY` 只在部署文档注明其惰性行为与未来启用 Stripe 前须按 [05 票](05-oauth-org-permissions.md) C1 预授权分支定义商户权益映射，不得豁免代码验收）；`S-V8` compose 端口绑定计离线必过、由本票门禁承接（09 票未覆盖，`docker compose config` 按 HEAD 实际端口清单逐端口断言绑定 `127.0.0.1`）。
- **外部待验（不阻断代码交付，关闭后才升格「安全已解决」）**，登记进实施交付的外部验证文档，责任人为用户（部署后用真实账号执行）：① Facebook 普通视频 AI 标签真实 Page 显示、② Facebook Reel AI 标签真实显示（06 Q1，两者分开记录）、③ Instagram 2207032 真实发布恢复、④ X 文章链接与内嵌图片真实呈现、⑤ Telegram 经直连链接加 bot 并完成真实配对、⑥ LinkedIn 评论纯文本真实呈现（06 外部清单五组）、⑦ Azure 实桶腿（本容器 URL 放行、他容器/他账户拒绝，真实存储环境）、⑧ 部署环境父应用 `merchant.connexup-dev.net` 真实 iframe 内嵌渲染 + OAuth 同意页可渲染（04 S-H1 在真实部署环境的那一腿；本地构建响应头断言计本地门禁，不在此列）。上轮 handoff 的外部验收项（Meta 真实授权重连、像素与首付归因等）不在本图重开或关闭，实施交付只引用其原清单与状态，不以本轮通过充数。

### 3. 门禁清单：上轮全保留 + 增量加项（Q3、Q4）

- **全保留**（以 [上轮 spec](../../postiz-v2.26.2-implementation/spec.md) Testing Decisions 与 [其 handoff](../../postiz-v2.26.2-implementation/handoff.md) 实测清单为基线）：根目录冻结安装与 Prisma Client 生成、三个应用 typecheck（frontend/backend/orchestrator）、根 lint、生产 build、根 `pnpm test` 全量（含逐例对照与跳过原因登记）、runtime contract（Azure 依赖与 Prisma CLI/引擎加载）、上轮安全矩阵 10 行与前版九项 15 断言、商户 13 流程保留契约回归、候选镜像构建与本地启动冒烟（启动入口连本地 Temporal、`GET /` 与历史 API key 接口）。
- **增量加项（本地）**：04——S-C1 `customFetch` 路径门控单测 + `/provider/` 桥页冒烟、S-C2 双凭据三情形需库场景（含 `/user/switch`）、S-C4 guard 单测、S-H1 构建后响应头断言、S-L5 精确匹配与 S-L6 DTO 单测 + 邀请/SSO 开户回归、S-M3/M4/T1/T2 需库场景；05——S-V1/V2/V3/V4/V5/V7、S-M2、S-L2/L3/L4、S-V10 需库场景与 autopost 前端离线断言；06——FB pending graft 离线桩（创建无 AI 参数→pending 等待上限→编辑关联 Page post→共同作者/地点串行顺序与各失败语义）、IG 重试参数一致与 probe 三分支桩、选择器 `refreshNeeded` 新选过滤/既有帖豁免渲染断言、已删渠道建帖拒绝（`postingIntegration` 门禁）；07——S-M5 本地桩与 fork `tests/security/browser.test.ts` 适配后断言（外部 URL→400）、S-V9 本地 HTTP 桩（identity 上行、条件 Content-Length、Range 字节一致）、S-L1 第三方门禁需库场景；08——agent chat 转义渲染夹具、locale 脚本校验（15 文件 JSON 可解析无重复键、上游 15 键全 locale 齐全非空非键名、相对 HEAD 无 fork 键丢失含 `facebook_made_with_ai`、`info_emails` 两键仅 en/zh 齐全、`i18n.lock` 按 08 口径合并）、图标 union 以 typecheck 为口径；09——两列验收（清单见 [09 票](09-database-upgrade-and-tokens.md)：`sessionsValidAfter` 可空默认 NULL 且存量行 NULL 禁回填、`sendInfoEmails` 非空默认 true 存量 true、无新增索引/唯一）、空库与存量库双路径 `information_schema.columns` 两列定义一致、六 token 场景、旧格式重置 token 被拒用例、「改密后旧 token 403」防 Prisma 客户端未重生成静默 fail-open；S-V8 的 compose config 离线断言。
- **存量库升级演练**：沿上轮形态在隔离 PostgreSQL 中以第一父（冻结基线）schema 建存量库并预置代表性数据，第一/二次运行启动入口命令 `pnpm run prisma-db-push` 留原始输出与逐行取值，第二次须为 already-in-sync 且数据保全；另以只读角色副本验证同步失败时启动中止、数据不被部分写入。容器启动自动同步是标准发布命令的一部分（上轮 handoff 已证），本轮 schema 为纯增量两列、预期沿用该路径，演练不通过即候选阻断（见第 5 节定论标准）。
- **Temporal 历史回放（全量保留）**：`pnpm test:replay` 在最终候选 SHA 上 16/16 份历史工作流 + 5/5 补充回执全过，判定范围写明为 posts 契约路径与 provider pending 数据形状的向后兼容；另加 FB `finalizeVideo` pendingData 新形状定向场景（带 `madeWithAi`/`started` 字段的新 pending 与存量无字段 pending 按无 AI 处理），离线桩不能替代回放、两者都要；生成回放结果不入版本控制、只记所测 SHA。

### 4. 证据与交接形态（实施 effort 交付物）

`.scratch/postiz-v2.26.4-implementation/` 沿上轮目录形态，至少含：`spec.md`（自包含：合并方法、逐项裁决索引、门禁清单、交付物清单，实施会话无需回读本图即可执行）、`issues/` 逐票文件、`security-acceptance-matrix.md`（28 行账本条目逐项：S-ID、入口·输入·预期、证据分类离线/需库/外部/不适用、所测候选 SHA、执行命令、实际结果、原始日志指针——沿上轮矩阵形式）、`evidence/` 原始日志与命令记录（按矩阵行可追溯）、`rehearsals/` 数据库演练步骤与快照清单、`deployment.md` 与 `external-verification.md`（第 5、6 节）、`handoff.md`（候选 SHA 与双亲/树、落地压平对应关系、各门禁汇总、DB 演练结论、外部待验摘要指针、已知未决冲突指针、回滚点与三情形、两份文档链接）。

### 5. 部署文档标准（Q7、Q8：独立的 `deployment.md`）

由 `handoff.md` 链接、正文独立成文，面向部署者（用户本人）逐步写，不留「见代码」式指针。**边界（用户 2026-12-14 追加，覆盖 [04 身份票](04-identity-and-session.md)「coding 阶段一并把 env project 注入完成」的口径）**：fbr env 的真实 apply（对线上 env project 的任何写入）**禁止由实施会话执行**，只在本部署文档中写明步骤、由用户部署时亲自操作；实施阶段对该变量的验证只许在本地环境以本地 env 值实测响应头（构建后断言），不得登录或变更线上 env project。**env project 配置本身可以定稿并随代码 commit 进仓（用户 2026-12-14 补充确认），commit 不等于 apply**——真实 apply 留待用户部署时执行；`deployment.md` 与 `handoff.md` 须分别登记「配置已 commit（文件路径/项目定义）」与「线上 env 注入未执行、待用户按本文 apply」，不得记为已注入：

- **开头即写 `db push` 定论一句**，由演练证据二选一写死：演练通过 →「标准发布命令 `k8s/publish-and-deploy.sh --deploy` 足够，无额外数据库操作」并列前提（沿用上轮具备改表权限的数据库角色；启动入口自动 `prisma-db-push`；**禁止手工回填 `sessionsValidAfter`**，初始 NULL 是预期值）；演练不通过 → 候选不交付，文档改列经回放验证的补救命令、顺序、预期输出与停止条件，不得写未验证方案。
- **环境变量逐项**：新增 `FRAME_ANCESTORS_EXTRA`——fbr env project 定义在仓库中定稿 commit（实施时填文件路径、项目与键名），apply 步骤只写在本文档留待用户部署时执行、实施会话不得 apply；生产值 `https://merchant.connexup-dev.net`（空格分隔完整 origin、无路径/通配符）、生效方式（重启前端；实施交付前须以本地实测确认读取时机是构建期还是启动期并按实测写明）；两处 nginx 的 `frame-ancestors *`（`k8s/var/docker/nginx.conf`、`var/docker/nginx.conf`）删除/收紧步骤，单一事实来源以应用响应头为准；明示不配：`STRIPE_PUBLISHABLE_KEY` 保持未配（本轮门禁在该配置下惰性、S-V10 例外实际生效）、`EXTENSION_ID` 保持为空（扩展渠道不可用是预期行为）；增量无其他新变量（上游 diff 无新增 `process.env` 引用，已实测）。
- **部署顺序与验证命令**：标准发布命令（临时/正式以实施时现行流程为准并写明）、预期日志要点、部署后验证逐条命令与预期结果——前端响应头实测 `frame-ancestors 'self' https://merchant.connexup-dev.net` 且无冲突 `X-Frame-Options`、`information_schema` 两列查询结果、商户 SSO 登录与父应用内嵌冒烟、历史 API key 接口冒烟；验证失败的定位顺序（先查 env 注入与重启、次查响应头、再查列值）与停止条件。
- **回滚**：回滚点 = 基线提交 `f937f05e7`（代码）+ 最终候选 SHA（记录于 handoff）；三情形写明——两列推库前：纯代码回退、无数据动作；两列已推后：旧代码忽略新列、吊销线执法失效、已写入的 `sessionsValidAfter` 值留存不回滚、**不删列**（纯增量、向前修复优先）；部署后验证失败：按上条定位顺序处置，确认不可恢复时才整版回退到基线构建并在外部验证文档登记受影响区间。

### 6. 外部验证文档标准（独立的 `external-verification.md`）

承接第 2 节外部待验 ⑧ 项（①–⑧），每项一节固定格式：事项与对应账本 S-ID/票号、所需真实账号与环境（平台、测试 Page/专业账号、独立观看账号、真实存储环境等）、操作步骤、预期观察（通过标准）、需留存的证据（脱敏截图/平台内容 ID/回执的格式与存放位置）、关闭登记行（验收人、时间、结论）。责任人为用户、部署后执行；文件顶部写明「本清单不阻断代码交付；全部关闭后 handoff 的安全表述才可升格为『2.26.3/2.26.4 安全更新已解决』」。真实渠道发布类一律只许在此文档验收，离线桩结果不得冒充关闭。

## Comments

- 2026-12-14 认领本票（前置 04–09 均已 resolved，本票为 frontier 唯一未认领票）。已读前九票 Answer、[03 安全账本](../assets/03-security-ledger.md)、上轮 [handoff](../../postiz-v2.26.2-implementation/handoff.md) 与 [其 spec](../../postiz-v2.26.2-implementation/spec.md)，事实对账如下：
  - **上轮候选形态实测（混合形态）**：验收交付 `1f22c5647` 为双亲合并（第一父 `0969bbe39` 分叉主线、第二父上游 `v2.26.2@4a398a461`，三方投影基线 `v2.26.1`），handoff 明示「发布使用 delivery 分支双亲提交」；其后本地修复在 integration 分支（产品提交 `c297895ff`）；最终落入 `main` 的是 `3557d7c8d` —— **单父压平提交**（仅第一父 `0969bbe39`），与 `c297895ff` 非祖先关系、树差 40 文件（多为 `.scratch` 证据资产，产品文件 3 个 chat 文件）。即上轮实际为「双亲候选验收保审计、单亲压平落主线」，与地图 Notes「HEAD 的 v2.26.2 合并是压平单父、裸 merge 会重算假冲突」一致。本轮 A/B/C 形态选择携此事实待裁（第 1 轮 Q1）。
  - **安全项分类现状**：账本 28 项中外部待验原记 2 项（S-M1 扩展、S-M5 Azure 腿）；07 票已裁 S-M1 为不适用（生产 `EXTENSION_ID` 为空、fork 不分发扩展，记不适用不验收）、S-M5 Azure 腿仍外部待验。06 票另有 5 组真实渠道外部待验（FB 普通视频/Reel AI 显示、IG 2207032 真实发布恢复、X 文章链接与内嵌图片、Telegram 直连加 bot 配对、LinkedIn 评论纯文本）。05 票 S-V6 autopost 门禁：生产未配 `STRIPE_PUBLISHABLE_KEY` 已确认、门禁代码采用但生产惰性，含预授权回退分支「实施前核对候选环境」。04 票 S-H1 响应头实测归构建后验收（离线可测），父应用真实嵌入渲染是否属外部待验待厘清。
  - **S-V8 无专属票、由本票兜底**：账本明示 compose 端口绑 localhost「归票 09 顺带、验收门禁归票 10」，但 09 票 Question/Answer 均未覆盖 compose（只定两列与 token）；上游增量动 `docker-compose.yaml`/`docker-compose.dev.yaml` 共 2 文件，HEAD 端口为裸绑定。本票须把 S-V8 登记为离线门禁（`docker compose config` 逐端口断言、按 HEAD 实际清单不按上游删项），否则该安全项无票承接。
  - **上轮门禁基线**（spec Testing Decisions + handoff 实测）：根 `pnpm test`（上轮 1384 通过/140 文件）、三应用 typecheck、根 lint、生产 build、runtime contract（含 Azure/Prisma 引擎断言）、上轮安全矩阵 10 行 + 前版九项 15 断言、商户 13 流程回归、Temporal 回放 16/16 历史 + 5/5 补充回执、存量库升级演练（启动入口 `prisma-db-push` 双跑 + 失败启动副本）、候选镜像运行时加载。地图 Notes 已决「以此为起点逐项增删、posts 契约路径仍须回放」。
  - **增量新增门禁来源（04–09 已决、须在本票收口）**：04——S-C1 路径门控单测、S-C2 双凭据 403+清 cookie（已修正账本原「cookie 优先」预期）、S-C4 guard 单测、S-H1 构建后响应头实测、S-L5/L6、S-M3/M4/T1/T2 需库场景；05——S-V1–V7/S-V10/S-M2/S-L2–L4 需库场景、autopost 前端保持表单离线断言；06——FB pending graft 离线桩断言（创建无 AI 参数→等待→编辑关联 Page post→共同作者/地点顺序与失败语义）、IG 重试/probe 三分支桩、选择器 `refreshNeeded` 渲染、已删渠道拒绝（`postingIntegration` 单门禁）；07——S-M5 本地桩 + fork `browser.test.ts` 适配（外部测试域改已存储 URL 形态 + 外部 URL→400 断言）、S-V9 本地 HTTP 桩、S-L1 第三方门禁；08——agent chat 转义渲染夹具、locale 脚本校验（15 文件可解析、上游 15 键全 locale 齐全、无 fork 键丢失含 `facebook_made_with_ai`、`info_emails` 仅 en/zh）、图标 union 以 typecheck 为口径；09——两列清单（`sessionsValidAfter` 可空默认 NULL 存量 NULL 禁回填；`sendInfoEmails` 非空默认 true 存量 true）、空库/存量双路径 `information_schema` 比对、六 token 场景、「改密后旧 token 403」防 Prisma 未重生成静默 fail-open、回滚注记入交接。
  - **环境变量增量实测**：`git diff v2.26.2 v2.26.4` 新增引用的 `process.env.*` 仅既有三项（`FRONTEND_URL`/`JWT_SECRET`/`STRIP_LINKS_FROM_X_POSTS`），无新变量；唯一新增变量是 fork 04 裁决的 `FRAME_ANCESTORS_EXTRA`（实施时新增、生产值 `https://merchant.connexup-dev.net`、fbr env project 注入、改值重启前端）。仓库两处 nginx `frame-ancestors *`（`k8s/var/docker/nginx.conf:75`、`var/docker/nginx.conf:90`）须按 04 同步删除/收紧。`STRIPE_PUBLISHABLE_KEY` 生产保持未配、`EXTENSION_ID` 保持为空均已由 05/07 确认，部署手册须明示「不配置」而非省略。
  - **回放资产现状**：`tests/replay/`（fixtures/legacy/lib/receipts/run.mjs）仍在，`pnpm test:replay` 脚本在根 package.json；06 Q1 明示「pendingData 形状变更须过票 10 的 Temporal 历史回放」。
- 2026-12-14 第 1 轮答复（用户确认方向 + 两点修正）：(1) 首要目标为保证 2.26.3/2.26.4 安全更新在最终候选上**真实生效**，全部可在本地验证的项都在本地环境验证（对应 Q2 本地门禁层阻断、Q3 门禁不删只加、Q4 回放全量保留）；(2) 真实平台类验证改为交付一份外部验证文档由用户部署后执行，**不阻断代码交付**（对应 Q2 宣称层，并明确外部待验责任人为用户本人、文档须含账号/环境需求、步骤、预期观察与证据留存方式）；(3) 修正 Q5 拟定案——涉及 fbr env 注入，须**另出一份部署文档**指导用户具体怎么做（不只在 handoff 内成章），部署文档须明确回答「`db push` 是否能成功、部署者是否需要额外做什么」。
- 2026-12-14 第 2 轮答复（用户确认）：Q6 按推荐 A（混合形态：双亲候选验收、压平落 `main`）、Q7 按推荐（`deployment.md` 与 `external-verification.md` 两份独立文档、由 `handoff.md` 链接）、Q8 按推荐（`db push` 结论须由实施演练证据定死、写在部署文档开头）。连同第 1 轮 Q2/Q3/Q4 确认，定案写入下方 Answer，本票 resolved。
- 2026-12-14 追加修正（用户指示）：fbr env **不要真实 apply 到线上**。本票第 5 节已据此改写——覆盖 04 票「coding 阶段一并完成 env project 注入」的口径：实施会话只写部署文档、只在本地以本地 env 值验证响应头，不得对线上 env project 执行任何写入；真实注入由用户按 `deployment.md` 在部署时操作，交付物须明示未注入状态。
- 2026-12-14 追加修正（二）：env project 配置本身可以定稿 commit 进仓，最终真实 apply 留给用户就行（commit ≠ apply）；交付物分别登记「已 commit」与「未 apply」两态。已写入第 5 节边界段与环境变量条。
