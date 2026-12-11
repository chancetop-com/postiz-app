#02取证：OAuth state的 provider绑定在合并树上的落点

取证时间：2026-12-10。在隔离克隆 `/tmp/postiz-wf02/repro`（`git clone --local --no-hardlinks`）用 `01`的投影法重建试算树，26条文本冲突与 `01`记录一致。**未修改 `main`**：实证用的一次性测试与五个控制文件副本已从 `tests/`移除，原样存放在本目录。

固定输入：`main@0969bbe39`、第二父 `4a398a46`（提交）、内容基线 `v2.26.1@12e34e52`；投影提交 `ec605c0cc4`，合并基仍是 `12e34e52`。

##一、三个入口的写入：合并后已全部自动就位

HEAD的定制代码确实**没有任何地方写** `provider:${state}`（`git grep`对 `0969bbe39`为0条）。但上游这三处写入落在定制端**没有改写的行**上，git三方合并全部自动吸收，**无需任何手工补丁**：

|入口 |合并树中的写入点 |合并方式 |实测（本目录测试 A组） |
| --- | --- | --- | --- |
|仪表盘 `GET /integrations/social/:integration` |`integrations.controller.ts:322-327` |自动合并 |`provider:<state> = integrationProvider.identifier` ✅ |
|公共 API `GET /public/v1/integrations/social/:integration` |`public.integrations.controller.ts:438-443` |自动合并 |同上 ✅ |
|企业 `POST /enterprise/url` |`enterprise.controller.ts:113-118` |上游单边，直接应用 |同上 ✅ |

写入值取 `integrationProvider.identifier`。活跃 provider表（`socialIntegrationList`）里没有 identifier与 OAuth `redirect_uri`路径不一致的项；唯一不一致的 `MastodonCustomProvider`（identifier=`mastodon-custom`，redirect_uri指向 `/integrations/social/mastodon`）在 `integration.manager.ts:80` **被注释、未注册**，故当前不会误拒。若将来启用它，绑定校验会拒绝其全部合法授权——这是本修复对「identifier≠回调路径」provider的固有约束。

`MIGRATE_PROVIDERS`迁移重连不冲突：写入的是目标 provider（`getSocialIntegration(migrateTo || integration)`），回调也落在目标的 `redirect_uri`。

##二、回执处的实际结果（真实 `NoAuthIntegrationsController`，Redis以内存替身）

三个入口的 OAuth回调都是同一条路径：平台 `redirect_uri`为 `${FRONTEND_URL}/integrations/social/<identifier>`，前端 `continue.integration.tsx:151` POST `/integrations/social-connect/:provider`。因此回执行为对三个入口是同一段代码，实测一次即覆盖三者。

用 provider A(`facebook`)签发的 state，到 provider B(`tiktok`)回执：

|回执实现 |结果 |写库的组织 |`authenticate`是否被调用 |
| --- | --- | --- | --- |
|HEAD（现状） |**成功** |`org-a`（签发者组织） |是 |
|BIND（加绑定校验） |**400** |未写库 |否 |
|BIND，provider一致 |成功 |`org-a` |是 |

HEAD的成功不是判断上的推论：测试断言了 `createOrUpdateIntegration`的第3参与第8参分别为 `org-a`、`tiktok`，即把 B的频道写进了签发 state的那个组织。

拒绝响应（BIND）：`HttpException(...,400)`，抛在 `connectSocialMedia`的 `try` **之外**，经 Nest默认过滤器渲染为 `{"statusCode":400,"message":"This connection link expired or was already used, please connect the channel again"}`，无 `returnURL`。前端 `continue.integration.tsx:185-203`只把 `message/msg`显示为错误；该文案不在触发公开端点回退的两个关键字里，故用户看到内联错误、不会误转到 `/launches`。

##三、Connect Link分支：绑定已由定制状态机覆盖

`claimAuthorization`（`connect.link.repository.ts:43-59`）在 `connectOAuth:${state}`上校验 `link.integration !== provider`并**单次删除**，错误文案 `Invalid connection state for this provider`。实测：

- A的 Connect Link state到 B回执 →400，且 `connectOAuth:`键**未被消耗**（`||`短路，不删除），合法用户仍可继续。
- provider一致 →成功且 state被消耗；同一 state再次回执 →落到 `finishOAuth`，`login:`已不在 →400「expired」。

因此 Connect Link不需要 `provider:${state}`才能有绑定。**单页与多页的差异不在 OAuth回执**（两者都先过 `claimAuthorization`），而在页面选择：

-定制单页：回调后 `stageConnectLinkPages`把加密的 `{token, auth, pages}`存到 `connectSelection:${state}:${id}`，页面 POST `/integrations/social-connect`的 `selection-`分支 → `completeConnectLinkPage`，provider从**链接**里取，组织也从链接取。
-上游多页（若`05`决定保留）：`startConnectLink`改写 `organization/login/provider/singlePage`，页面选择走 `POST /public/provider/:id/connect` → `saveProviderPages`。**该步完全不读 `provider:${state}`**，只信任 state里的组织 +已存在的 in-between频道 id，单页/多页都一样。这是上游的设计边界，不是本次新增的洞。

##四、升级瞬间的旧 state

升级前铸造、仍在1小时有效期内的 state没有 `provider:`键。

|回执实现 |结果 |
| --- | --- |
|HEAD |成功 |
|BIND（`stateProvider && stateProvider !== integration`） |**成功**（未绑定即放行） |
|STRICT（`stateProvider !== integration`，缺键即拒） |400 |

即：BIND在切换后的1小时里仍允许旧 state跨 provider重放；STRICT关掉这1小时窗口。但 STRICT还有一个更大的副作用——见第四节之二。

##四之二、STRICT会打断全部 Connect Link

定制的 `startConnectLink`（`integration.service.ts:820`）只调用 `connectLinks.startAuthorization(state, token, codeVerifier)`，**既不写 `login:`也不写 `provider:`**。Connect Link回执时 `getCodeVerifier`取自 `link.codeVerifier`，因此 `!getCodeVerifier`不成立；但 `stateProvider`为 `null`。

实测（`connectlink.test.ts`，2 passed，原始输出 `raw-connectlink.log`）：

|回执实现 |Connect Link正常回执 |
| --- | --- |
|BIND |**成功**（`claimAuthorization`已先校验 provider） |
|STRICT |**400**，每一次合法回执都被拒 |

因此 STRICT不是「只牺牲升级后1小时的旧 state」，而是**永久打断 Connect Link**，除非同时在定制 `startConnectLink`里补写 `provider:${state}`（见第六节候选方案）。这是把 BIND/STRICT二选一变成「BIND」或「STRICT +签发点补写」的原因。


###四之三、上游判据 `!storedVerifier`的误伤范围（实测）

用上游原样的 `!storedVerifier || (stateProvider && stateProvider !== integration)`跑同一批入口（`predicate.test.ts`，2 passed，日志 `raw-predicate.log`）：

|入口 |上游判据结果 |原因 |
| --- | --- | --- |
|Connect Link回执 |**400**（每次） |state只有 `connectOAuth:`，没有 `login:` |
|仪表盘 Telegram |成功 |`integrations.controller.ts:306`照常写 `login:` |

所以正确的判据是 `!getCodeVerifier`，只误伤 Connect Link，不误伤 Telegram。

##五、补丁可套性与冲突位置

-三个 issuer的 provider写入：**0处手工**（见第一节）。
-回执校验：落在 `no.auth.integrations.controller.ts`的**第一个冲突块**（合并树 `:101-120`）。该块不是孤立的一行：上游的同时改写了 `getCodeVerifier`的来源（`link.codeVerifier` / `dashboardTelegram.verifier` / `login:`三路）。直接取上游侧会删掉 Connect Link与 Telegram两条路，两者都会坏（Connect Link的 `login:`从来不存在）。BIND变体是在保留两条路的前提下只加校验，11项测试全过。
- `integration.service.ts`的 `startConnectLink`冲突：定制侧 `connectLinks.startAuthorization`（加密暂存）vs上游 `organization/login/provider/singlePage`四写。二者是两套状态机；本票的选择是**保留定制侧**，因此上游在此处的 `provider:`写入不落地——不影响绑定（第三节），但会影响 `05`的多页方案。
-公共 API `createConnectLink`的参数契约破坏属 `05`。

##六、复现方式

```sh
#1)重建试算树
trial=/tmp/postiz-wf02; rm -rf "$trial"; mkdir -p "$trial"
git clone --local --no-hardlinks -q . "$trial/repro"; cd "$trial/repro"
M=0969bbe39; U=4a398a461488914be4322df19af1d489c8c40d9f; B=12e34e52
P=$(git commit-tree "$M^{tree}" -p "$B" -m "projection")
git checkout --detach "$P"; git merge --no-ff --no-commit "$U" #预期26条冲突

#2)放回一次性证据（本仓库根目录执行）
mkdir -p tests/.wf02
cp .scratch/postiz-v2.26.2-wayfinder/assets/wf02/evidence.test.ts tests/zz-wf02-evidence.test.ts
git show "0969bbe39:apps/backend/src/api/routes/no.auth.integrations.controller.ts" > tests/.wf02/receipt.head.ts
cp .scratch/postiz-v2.26.2-wayfinder/assets/wf02/controllers/receipt.bind.ts tests/.wf02/
cp .scratch/postiz-v2.26.2-wayfinder/assets/wf02/controllers/receipt.strict.ts tests/.wf02/
cp "$trial"/repro/apps/backend/src/api/routes/integrations.controller.ts tests/.wf02/merged.dashboard.issuer.ts
cp "$trial"/repro/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts tests/.wf02/merged.public.issuer.ts
cp "$trial"/repro/apps/backend/src/api/routes/enterprise.controller.ts tests/.wf02/merged.enterprise.issuer.ts
pnpm vitest run tests/zz-wf02-evidence.test.ts
pnpm vitest run tests/zz-wf02-connectlink.test.ts
```

结果：`11 passed`与`2 passed`（原始输出见 `raw-test-output.log`、`raw-connectlink.log`）。用完删除 `tests/.wf02/`与两个 `zz-wf02-*.test.ts`。

##七、三个版本的对照（回答「现在代码是定制还是基于上游」）

|项 |v2.26.1 |v2.26.2 |main |
| --- | --- | --- | --- |
|`provider:${state}`写入 |无 |三处签发点 |无（合并后会由上游 hunk自动补上三处） |
|回执结构 |`connectSocialMedia`内联一整段 |同一段内联 |拆成 `claimConnectAuthorization`→`finishOAuth`，另有两条 selection路由 |
|`ConnectLinkRepository` |不存在 |不存在 |**存在**（`609bf6b85`定制引入） |
|Connect Link存储 |明文 JSON `connectLink:` |明文 JSON +`allowMultiple` |加密暂存 `connectOAuth:`，单次消费 |
|Connect Link签发写 key |`organization/login/redirect` |`organization/login/provider/redirect/singlePage` |**仅 `connectOAuth:`** |

结论：main是「v2.26.1的内容 +定制重写的回执/Connect Link状态机」，不是 v2.26.2的形状。

