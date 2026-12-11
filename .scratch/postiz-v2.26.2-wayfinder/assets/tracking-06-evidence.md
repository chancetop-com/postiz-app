#工单06取证：追踪契约与首次实付归因

取证在隔离克隆 `/tmp/postiz-wf06`（`git clone --local`自本仓库），未改 `main`。Node22.22.3，pnpm10.6.1，Prisma6.5.0。

##一、合并树的重建

```sh
cd /tmp/postiz-wf06
M=$(git rev-parse main) #0969bbe39ae9e44006f6eda49e686527a5aa81c0
U=4a398a461488914be4322df19af1d489c8c40d9f
B=12e34e52bc0dde0bbdcc0f352c06ed6bee49f137
P=$(git commit-tree "$(git rev-parse main^{tree})" -p "$B" -m "wf06 projection") # af203c3cc
git checkout -B wf06-merge "$P"
git merge --no-ff --no-commit "$U" # exit1，26条冲突，与01一致
```

`release-from-tag.yml`再次无冲突带入（与01一致）。

**本票取证用的解冲突方式**（只是为了让树能跑起来取证，不是裁决）：除本票文件外全部取定制侧（`git checkout --ours`），三个 `.github/workflows/*`与 `release-from-tag.yml`一并删除。本票文件按**上游契约**解：

- `track.service.ts`、`use.track.tsx` →取上游。
- `auth.controller.ts` → import并集（`ORG_INVITE_HEADER` + `TrackService`）。
- `auth.service.ts` →构造器并集（`_ssoService` + `_trackService`）；注册路径保留定制的 `acceptInvite`/`_recordLead`，并把上游的 `trackRegistration(...)`插在 `_recordLead`之后；`loginOrRegisterProvider`路径的 `trackRegistration`由自动合并带入。
- `register.tsx` →取上游的像素块，但**保留定制块外的 `activationRequired`判定**（定制把 `response.headers.get('activate')`提前取出，并保留 `clearOrgInvite()`），因此不是照抄上游。
- `stripe.service.ts`的 `trackFirstPayment` →改成对象契约（候选A，见第五节）。

`prisma generate`必须在树内重跑一次；否则 `review*`、`Credits.mediaId/source`、`Post.publishedAt`报16个「属性不存在」的假错（生成的客户端来自 `main`，不是合并后的 schema）。

##二、typecheck实际失败清单

同一台机器、同一份 `node_modules`（从主仓 `cp -c -R`复制，再 `prisma generate`）。

|检查 |改 `stripe`前 |改 `stripe`后（候选A） |
| --- | --- | --- |
| `typecheck:frontend`（先 `next typegen`） |0错 | **0错** |
| `typecheck:backend` | **5错** | **3错** |
| `typecheck:orchestrator` |5错 |3错 |

改前全部5条：

```
apps/backend/src/api/routes/integrations.controller.ts(64,39) saveProviderPages不存在 →票05
apps/backend/src/public-api/.../public.integrations.controller.ts(466,9) createConnectLink参数4≠2-3 →票05
libraries/.../chat/tools/integration.connect.tool.ts(79,15) createConnectLink参数4≠2-3 →票05
libraries/.../services/stripe.service.ts(1686,11) track期望1参、实收8参 →本票
libraries/.../services/stripe.service.ts(1694,13) 'void'与 'boolean'无重叠 →本票
```

即：**本票只占2个类型错误，且都在 `stripe.service.ts`的同一处**。改后本票为0，剩下3条全部属票05。

##三、定制端在追踪上的全部增量（对 v2.26.1基线）

这一点决定了冲突的真实大小。逐文件比对 `12e34e52..HEAD`：

|文件 |定制相对 v2.26.1的真实差异 |
| --- | --- |
| `track.service.ts` | **只有两行**：HTTP非ok时 `return false`；`catch`里也 `return false` |
| `use.track.tsx` | **只有一处类型断言** `(window as any).fbq` |
| `track.cookies.ts` | **与 v2.26.1完全相同**（v2.26.2把 `applyTrackCookies`整段搬进 `FacebookPixelProvider.identify`） |
| `stripe.service.ts` |定制的首付归因子系统：Temporal持久入队、`claimFirstPayment`/`finishFirstPayment`按 destination去重、`deliver()`的终态、Facebook回执检查、LeadJourney走同一个 `deliver` |
| `register.tsx`/`auth.service.ts`/`auth.controller.ts` |定制的邀请/激活/SSO；追踪语义上相当于 v2.26.1的「浏览器调 `/public/t`」 |

**结论：定制端在追踪契约上唯一的产品级差异，是「`track()`返回 `false`让首付能重试」。**其余都是上游 v2.26.1的形态加上定制的邀请与首付子系统。

##四、旧签名调用点被上游替换成了什么

|调用点 |定制（v2.26.1同形） |合并树（自动合并结果） |事件语义 |
| --- | --- | --- | --- |
| `public.controller.ts` `/public/t` | `applyTrackCookies(req,res,body.fbclid)` +8参 `track` | `identify(req,res,body)` + `track(PixelEvent)`，无 `user` |相同（FB一家） |
| `users.controller.ts` `/user/t` |同上，带 `user` |同上，带 `user` |相同 |
| `auth.controller.ts` `/auth/register` |无服务端追踪 | `body.trackSignup ? identify(...)`，响应带 `{track}` |新增：注册事件改由服务端发出，浏览器用同一 eventId去重 |
| `auth.service.ts` |无 `TrackService` |注入 `TrackService`；两条注册路径各调 `trackRegistration()` |新增同上 |
| `register.tsx` | `useTrack` → `/public/t` | `usePixelsEnabled` + `usePixelEvent(serverTrack)` |仍然是「一次注册事件」，改为服务端发出+浏览器同名去重 |
| `use.track.tsx` |只看 `facebookPixel` | `usePixelsEnabled`（fb\|x\|li）+ `usePixelEvent`三家fan-out |扩到三家 |
| `stripe.service.ts` `trackFirstPayment` |8参 + `result === false`重试 |仍是8参 → **类型错误**；改对象契约后回执信号消失 | **这是唯一丢失的语义** |

##五、行为探针（合并后的契约实际发什么）

用一个临时探针测试（跑完即删，不入库）实例化合并树的 `TrackService` +三家 provider，配置三家环境变量，`fetch`换成记录器：

1. `identify(req,res,{fbclid,twclid,li_fat_id})`写下 **5个 cookie**：`track`(httpOnly)、`_fbc`、`_fbp`、`_twclid`(JSON)、`li_fat_id`；返回
 `{uniqueId, identifiers:{fbc,fbp,twclid,li_fat_id}}`。
2. `track(PixelEvent)`同时打到三家，返回 **`undefined`**：
 - `https://graph.facebook.com/v27.0/<pixel>/events`
 - `https://ads-api.x.com/12/measurement/conversions/<pixel>`
 - `https://api.linkedin.com/rest/conversionEvents`
3. **平台返回 HTTP500时**：`track`仍然 resolve成 `undefined`，只有 `console.error('Facebook pixel rejected …')`。**调用方拿不到任何失败信号。**

这正是定制端 `if (result === false) throw …`依赖的东西，而合并后的契约不提供。

##六、首次实付：改契约就丢掉一次重试

`tests/first-payment-attribution.test.ts`在三种树上的结果：

|树 |结果 |说明 |
| --- | --- | --- |
| `main`（定制基线） | **9/9通过** |含「首笔 Meta失败→第二次 webhook再发一次」的用例 |
|合并树 +保持定制的8参调用 | **9/9通过** |但 typecheck2错，不能交付 |
|合并树 +候选A（对象契约） | **5/9** |3条是断言写死了8参形态（改测试即可）；**1条是行为退化** |

退化的那一条：`sends WonClient once across a redelivery (initial pixel failure=true)`

```
FAIL expected "vi.fn()" to be called2 times, but got1 times
 ❯ tests/first-payment-attribution.test.ts:329
```

含义：Meta拒绝首笔 Purchase后，`trackFirstPayment`仍把 `facebook-pixel`这个 destination记成 **已投递**（`finishFirstPayment(..., true)`），`FirstPaymentConversion`行 `completedAt`被写死，之后不再重试。定制版会在5分钟租约过期后重取并重发。

未退化的部分（两种树一致，测试通过）：

-一笔正额首付 → LeadJourney `WonClient` **恰好1次**；`$0`试用转付费、普通续费 → **0次**。
- `$0`首发票、续费都不发 Purchase事件。
- LeadJourney未配置时：0次 postback，但 Purchase追踪照旧跑。

##七、cookie / header冲突面（取证项4）

|项 |合并后行为 |与定制的差异 |
| --- | --- | --- |
| `_fbc` / `_fbp` |由 `FacebookPixelProvider.identify`写，**仅当 `isEnabled()`**（需 `FACEBOOK_PIXEL_ACCESS_TOKEN` + `NEXT_PUBLIC_FACEBOOK_PIXEL`都在） | v2.26.1/定制在 `/t`上**无条件**写 `_fbp`。只配浏览器像素、不配 CAPI token的实例，`_fbp`不再写入 → `main.billing.component.tsx:435-436`读不到它，Stripe订阅 metadata少一个 `fbp`（`:675-676`） |
| `_twclid`（JSON）/ `li_fat_id`（明文） |新增，根域 cookie，390天/30天 |全新 |
| `track` |合并后仍由 `identify`写、`httpOnly`、365天 |相同 |
| `auth` / `showorg` / `impersonate` |定制用**请求头**（`custom.fetch.func.ts:48-51` + `auth.middleware.ts`） |与上述 cookie无交互；上游 v2.26.2的「logout清 cookie」没有进入合并树（`users.controller.ts`取定制侧） |

##八、部署相关性（决定这票值多少分）

`k8s/BUILD_PROVENANCE.json:36`记录上一份构建的 `NEXT_PUBLIC_FACEBOOK_PIXEL`为 **空字符串**，`generatedAssets`里也没有任何像素脚本 → **浏览器像素在这份构建里是关的**。运行时的 `FACEBOOK_PIXEL_ACCESS_TOKEN` / `X_PIXEL_*` / `LINKEDIN_PIXEL_*`在集群 env，仓库里查不到。

所以：如果生产从未配置 CAPI，A/B/C三个方向在行为上等价，只剩 typecheck与后续可维护性的差别；如果配了，第五节与第六节就是实际损失。

##九、副作用清单（不属于本票，但要记）

-全量 `vitest run`（合并树+候选A）：**5个用例失败 +2个套件因缺 `DATABASE_URL`挂起 +1个套件 DI失败**。与 `main`基线（1137 pass /2套件挂 /0失败用例）相比，新增回归只有本票的1条行为退化、票07的 `AE19ST`，以及下面这条。
- `tests/meta-automation.test.ts` **整套挂起**（`main`上8/8通过）：`PublicController`现在多要一个 `UsersService`，测试模块没提供。来自上游的 review-ask改动，属票11的回归基建。
- `tests/security-psa-v2261.test.ts`的 `AE19ST`失败：与 `01`记录的「全取定制」同一个失败，属票07。
- `tests/oauth-register-session.test.tsx`8/8、`tests/optional-services-core-flows.test.ts`7/7通过。

##十、三个候选（待用户裁决）

**A.全收上游契约**（PixelEvent +三家 provider +服务端注册事件）
-改动量最小：`trackFirstPayment`的 facebook deliver改成对象调用，删掉 `result === false`分支；更新3条写死8参的测试断言。
-得到：X / LinkedIn服务端 Conversions API、浏览器三家像素、注册事件服务端发出并与浏览器去重。
-失去：Meta拒绝首笔 Purchase时的重试。`FirstPaymentConversion`会记成已投递。

**B.保留定制签名**（8参 + `return false`）
-要把上游6处对象式调用点（public/users控制器、`trackRegistration`、`stripe`）与三家 provider全部改回或加适配层；X / LinkedIn provider是按 `PixelEvent`写的，基本要重写成定制形状。
-保住重试；放弃上游这次追踪重构的其余收益。

**C.混合：收上游契约，但让回执能回来**
-保留 `identify` + `track(PixelEvent)` +三家 provider；把 `PixelProviderAbstract.track`的返回改成可表达失败（返回结果对象或抛错），`TrackService.track`汇总，`trackFirstPayment`只对 `facebook-pixel`这个 destination判失败。
-保住重试与三家 provider；代价是与上游的 provider接口产生偏离，下次合并要再解一次。
