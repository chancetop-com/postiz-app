#05证据：多页批量添加与定制 Connect Link状态机在真实合并树上的结果

试算树：`/tmp/postiz-wf05/repro`（`git clone --local --no-hardlinks`），未写 `main`。

|角色 |值 |
| --- | --- |
|定制端 `main`（第一父） | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
|官方 v2.26.2（第二父提交） | `4a398a461488914be4322df19af1d489c8c40d9f` |
|内容基线 v2.26.1 | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` |
|投影提交 | `2ba85086ae94ebf545230e8ec21ebbfea8e52704`（树 = `0969bbe39^{tree}`） |
|合并提交 | `fcfc48359`（26条冲突一律取定制侧；3个 `.github/workflows/*`保持删除） |
|清理提交 | `3880af5d8`（显式删除自动合入的 `release-from-tag.yml`） |
|测试夹具 | `assets/wf05/wf05-evidence.test.ts`（服务端）、`wf05-chooser.test.tsx`（前端载荷） |
|原始日志 | `raw-wf05.log`、`raw-channel-tests.log`、`raw-backend-typecheck.log`、`raw-psa.log` |

`node_modules`以符号链接指向工作区已安装依赖；其余冲突文件（media/posts/track/auth等）取定制侧，树上因此有属于06/07/08/09的类型错误，与本票无关。

##相对 `main`，合并只动了05的三处

```text
apps/backend/src/api/routes/integrations.controller.ts |23 +-
apps/frontend/src/components/layout/continue.provider.tsx |81 ++-
apps/frontend/src/components/new-launch/providers/continue-provider/*.tsx |137 ++-
```

`no.auth.integrations.controller.ts`、`integration.service.ts`、`connect.link.repository.ts`、`continue.integration.tsx`相对 `main` **零改动**——定制的 Connect Link状态机在合并后完整保留。

##一、链接路径：一次链接会话只能绑一页

真实 `NoAuthIntegrationsController` + `IntegrationService` + `ConnectLinkRepository`，平台调用与 Redis为测试替身。

|场景 |结果 |
| --- | --- |
|链接由组织 A签发，保存第1页 | `{success:true}`；`createOrUpdateIntegration`的 org实参 = **A**（不是打开的浏览器所属组织） |
|同一 selection保存第2页 | **400**「This selection expired. Open the connection link again.」；绑定仍只有1条 |
|发上游形态的 `{..., pages:[p1,p2]}` | **400**「Select an available page」；未写任何行；selection **未被消耗**（重试仍可用） |

selection被消耗前先做页校验，因此一个被拒绝的载荷不会烧掉链接的额度。

##二、仪表盘路径：多选一按就500

合并后的 `IntegrationsController.saveProviderPage`保留了上游的 `Array.isArray(body.pages)`分支，而合并后的 `IntegrationService`没有 `saveProviderPages`：

|请求 |实际结果 |
| --- | --- |
| `POST /integrations/provider/:id/connect`，body `{pages:[…]}` | `TypeError: this._integrationService.saveProviderPages is not a function` → **500** |
|同上，body `{page:'page-1'}` |走定制 `saveProviderPage`，行为不变（测试替身无 pending行时为404，见日志） |

`raw-backend-typecheck.log`在同一处给出 `integrations.controller.ts(64,39): error TS2551`——类型检查拦得住，但只有跑 typecheck才拦得住。

##三、前端实际发的载荷：不是「可能」，是必然

`continue.provider.tsx`与 `with-continue-provider.tsx`定制端从未改过（`git diff12e34e520969bbe39`为空），所以上游的多选版本**无冲突合入**，并被 `new-layout/layout.component.tsx`常驻挂载。

|观察点 |合并树 |
| --- | --- |
| `allowMultiple={!!channelQuota.total}` |常开 |
| `channelQuota.total = user?.totalChannels` |无 `STRIPE_PUBLISHABLE_KEY`时后端固定返回 **10000**（`users.controller.ts:98`） |
| `facebook/instagram/linkedin-page/gmb`的 continue组件 `multiple: true` |上游新增，已合入 |
|选中两页后 `onSave`实参 | `{ pages: [{page:'page-1'}, {page:'page-2'}] }`（`wf05-chooser.test.tsx`实测） |

结论：**自托管（无 Stripe）部署里，这四个渠道在仪表盘上默认就是多选，保存必发 `pages`，必500。**选一页时 `onSave`收到 `{page:'page-1'}`，走定制路径正常（同一测试的第二例）。

##四、名额并发：定制的锁是真的，上游的检查没有锁

真实 `IntegrationService` +真实 `IntegrationRepository`，内存 `integration`表；`serialized`变体让 `$transaction`串行（等价于 Postgres里对 `Organization`行的 `SELECT … FOR UPDATE`），`concurrent`变体两笔事务同时读、再写（等价于去掉锁的 READ COMMITTED）。limit =1，两笔并发的「最后一页」保存：

|变体 |两笔结果 |最终频道数 |
| --- | --- | --- |
|串行（**定制现状**） |1成功 /1拒绝「This workspace has reached its channel limit」 | **1** |
|并发（**上游形态**：先 `count`再写） |2成功 | **2（超发）** |

上游 `saveProviderPages`的名额判断就是 `canAddChannel()`回调里的这次无锁 `count`；把它照搬进定制树，等于把这条超发路径一并搬回来。

##五、状态键：两套状态机没有交叉，因为上游那套根本没进来

合并树里与 OAuth state相关的写入点：

|键 |谁写 | TTL |
| --- | --- | --- |
| `connectLink:<token>` | `ConnectLinkRepository.storeLink`（链接） |3600 |
| `connectOAuth:<state>` | `startAuthorization`（链接） |3600 |
| `connectSelection:<state>:<id>` | `storeSelection`（链接选页） |3600 |
| `organization:<state>`、`login:<state>`、`refresh:`/`onboarding:`/`redirect:`/`webhookUrl:` |仪表盘、企业、公共 API三处 **URL签发点**（非链接流程） |3600 |
| `singlePage:<state>`、`provider:<state>` | **无写入点**（上游 `startConnectLink`的写法未进来；`provider:`由票02决定补写） | — |

所以不存在键互相覆盖或孤儿键：链接流程只碰 `connectLink:`/`connectOAuth:`/`connectSelection:`。反过来，上游的多页闸门 `singlePage:<state>`在合并树里永远为空——即使把 `saveProviderPages`硬塞回来，链接也失去了「单页」这条限制。

##六、API/MCP的 `allowMultiple`现在是静默失效

|调用点 |合并后 |
| --- | --- |
| `public.integrations.controller.ts:466`传4个实参 | `TS2554`；运行期第4参被忽略 → `allowMultiple:true` **静默无效** |
| `integration.connect.tool.ts:79`同上 |同上；工具描述仍向 AI承诺「可一次加多页」 |
| `connect.link.dto.ts`仍有 `allowMultiple` |接受、忽略 |

##七、测试对照

|套件 |结果 |
| --- | --- |
| `channel-public-connect-link.test.ts` / `channel-multistep-binding.test.ts` / `channel-multistep-selection.test.tsx` | **59/59通过**（定制状态机、归属、名额断言全部保持） |
| `wf05-evidence.test.ts` + `wf05-chooser.test.tsx` |9/9通过（本文一、二、三、四的证据） |
| `tsc -p apps/backend/tsconfig.build.json` |8个错误，其中3个属本票：`integrations.controller.ts:64`、`public.integrations.controller.ts:466`、`integration.connect.tool.ts:79`；其余5个属06/07/10 |
| `security-psa-v2261.test.ts` |6通过 / **1失败**：`PSA-2026-AE19ST`（AI生图额度并发），失败在媒体/额度路径，属票07的取证面，不是本票改动的结果（本票未动 media/credits） |

##八、本票没有做的

-未跑前端整体构建与真机浏览器：前端结论来自组件渲染测试与 `users.controller.ts`的取值，不是端到端点击。
-并发证据用的是内存表 +显式串行/并行两种事务语义，不是真实 Postgres；它证明的是「有没有那次加锁读」的差别，不是数据库隔离级别细节。

##九、更正：仓储里已经有上游的副本方法

`integration.repository.ts`是**自动合并**（无冲突）路径，所以 `copyInBetweenIntegration`（合并树 `:207`）与 `removeInBetweenIntegration`（`:244`）已经在合并树里，只是没有调用者（服务侧没有 `saveProviderPages`）。因此「忠实移植上游机制」不需要新写仓储方法，只差一个服务方法；本票上一版把这条写成「仓库里没有该方法」，作废。

与之相关的一处实施要点（供票05的答案与实施规格使用）：`LinkedinPageProvider`继承 `LinkedinProvider.oneTimeToken = true`，上游靠副本克隆把登录行的 `rootInternalId`带到每个副本，使同一次登录的所有页共用一份刷新凭据；若不照搬副本机制，就**必须显式把 `rootInternalId`传进 `createOrUpdateIntegration`**，否则 LinkedIn多页只有第一页能刷新，且只在令牌过期时暴露。
