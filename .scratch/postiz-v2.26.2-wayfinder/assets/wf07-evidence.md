#票07取证记录：AI额度用量表与定制媒体重写的冲突

取证在隔离克隆 `/tmp/wf07/repro`完成，**未改 `main`**。所用固定版本与 `01`相同：

|角色 |值 |
| --- | --- |
|定制端 `main`（第一父） | `0969bbe39ae9e44006f6eda49e686527a5aa81c0` |
|官方 v2.26.2提交（第二父） | `4a398a461488914be4322df19af1d489c8c40d9f` |
|内容基线（v2.26.1） | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` |

##一、试算树可复现

```sh
git clone --local --no-hardlinks -q <repo> /tmp/wf07/repro
P=$(git commit-tree "0969bbe39^{tree}" -p12e34e52 -m "projection")
git checkout --detach "$P"
git merge --no-ff --no-commit4a398a46 # exit1
```

-本次投影提交 `4cbc2b7e0be9d4e0e58dd1b81377844ebbbef535`，树与 `0969bbe39^{tree}`完全相同；与 `4a398a46`的唯一合并基仍是 `12e34e52`。
-冲突仍为 **26个路径**，与 `01`清单逐项一致；媒体相关冲突共4个文件：`media.controller.ts`、`media.service.ts`、`generate.image.tool.ts`、`polonto.tsx`（`polonto.picture.generation.tsx`自动合入）。
-依赖：`pnpm install --lockfile-only --ignore-scripts` → `pnpm install --frozen-lockfile --ignore-scripts`（3620包，reused3199），`pnpm prisma-generate`通过。

##二、合成决议（候选树）

候选树把其余22个冲突按「取定制侧」处理（属05/06/08/09等票），仅对媒体冲突做逐点合成：

|文件 |上游形态 |定制形态 |合成 |
| --- | --- | --- | --- |
| `media.service.ts` `generateImage` | `useCredit`回调 `(creditId)`，返回 `{output, creditId}` |同一文件未改，自动合入上游 | **收上游**（这是全部链路的契约源） |
| `media.service.ts` `generateVideo` | `storage.uploadSimple` + `saveFile` → `{media, creditId}` | `storeMedia(org.id, loadedData)`，且 `process()`多传 `org.id` | **保留定制 `storeMedia`**，回调改返 `{media, creditId}`，函数尾再 `linkCreditsToMedia` |
| `media.controller.ts` `generate-image` |返回 `{output, creditId}`；`!isPicturePrompt`时 `setCreditSource('design_editor')` |直接把 base64拼进 `output` | **收上游**（自动合入，无需手改） |
| `media.controller.ts` `generate-image-with-prompt` | `uploadSimple` + `saveFile` +关联 | `storeMedia(org.id, image.output)` | **保留 `storeMedia`**，后接 `linkCreditsToMedia(org.id,[image.creditId],media.id)` |
| `media.controller.ts` azure路由冲突 |冲突块实为 prompt路由尾部 |定制 `azure/uploads`、`azure/uploads/:id/confirm` | **并集**：azure路由原样保留，prompt路由尾部按上表补关联 |
| `generate.image.tool.ts` | `uploadSimple` + `saveFile` +关联 | `storeMedia(org.id, 'data:...'+image)` | **保留 `storeMedia`**，改 `+ image.output`，后接关联 |
| `polonto.tsx`保存按钮 |自拼 `FormData`调 `/media/upload-simple`，带 `creditIds` | `useMediaUpload()`封装（错误兜底 + Azure分流） | **保留定制 `upload()`**，第4参 `{creditIds}` |
| `use.media.upload.ts` | — |自定义 hook |新增可选第4参；非 Azure追加 `creditIds`表单字段；Azure透传 |
| `azure.upload.ts` + `AzureUploadRequest` | — |定制 Azure直传 | `AzureUploadRequest.creditIds?`；grant/confirm都携带（`directUploadKey`不参与摘要，键不变） |
| `media.service.ts` `confirmAzureUpload` | — |定制 |保存后若带 `creditIds`则 `linkCreditsToMedia`；thumbnail早退不关联 |

合成后的完整 diff（相对 `main`）：`/tmp/wf07/synthesis.diff`，共303行（含两处 prettier顺带重排，非语义改动）。

##三、关键发现：只解文本冲突会把 AI生图改坏，且 typecheck不报错

合并后 `MediaService.generateImage()`返回 `{output, creditId}`（上游），但定制调用点按字符串使用它：

```js
'data:image/png;base64,' + { output: 'base64-png-data', creditId: 'credit-1' }
// => "data:image/png;base64,[object Object]"
```

- `media.controller.ts`（自动合入区外）、`generate.image.tool.ts`都是这种形态；TypeScript允许 `string + object`，**三应用 typecheck不会报错**，只有运行时图片损坏。
-同理，若只取定制侧，`useCredit`的新签名不会传 `creditId`，`linkCreditsToMedia`无从调用，用量表永远显示未关联。
-所以本票的合成不是「选一边」，而是「以 `{output, creditId}`为契约，逐个调用点恢复定制的存储实现」。

##四、实测（合并后代码 +内存假仓储，非真实 Postgres）

用真实 `MediaService` / `SubscriptionService` / `MediaController` / `GenerateImageTool`，仓储用内存假实现（与 `tests/security-psa-v2261.test.ts`同款手法），逐项断言：

| # |场景 |结果 |
| --- | --- | --- |
|1 |设计器生图 `POST /media/generate-image` |返回真实 data URL（不含 `[object Object]`）+ `creditId`；`Credits` **新增1行**；`source='design_editor'`；`mediaId=null` |
|2 |保存设计 `POST /media/upload-simple`带 `creditIds` |该 credit的 `mediaId` =新 Media行；**仍只有1行**；重复保存不重复关联 |
|3 | MCP `GenerateImageTool` | **新增1行**；`mediaId` =返回的 Media行 |
|4 | `POST /media/generate-image-with-prompt` | **新增1行**；`mediaId`已关联；`source`为空 |
|5 | Azure confirm带 `creditIds` | `mediaId` = Azure媒体行（`2f0c0c8e-…`作为 Media主键）；时序为「先生成扣减、保存时关联」 |
|6 |纯上传（`upload-simple` / Azure confirm不带 `creditIds`） | **0行新 Credits、0次关联**——上传本身不扣额度 |
|7 |两次保存同一 credit |关联停在第一次的 Media行（`updateCreditsUsage`只更新 `mediaId=null`的行） |
|8 |跨组织冒领 | `linkCreditsToMedia('org-b', [org-a的 credit], …)` → `{count:0}`，org-a行不变 |
|9 |用量表 | `getCreditsUsage('org-a')`只回 org-a的1行；org-b只回自己的2行；无订阅组织 → `null`（接口404） |
|10 |未配 Stripe |生图成功，仍记1行（`enforce=false`只跳过限额，不跳过记账） |

**合并前后对比**：定制基线（`main`）上这7个测试文件37 passed /4 skipped；合并后（含两处测试夹具更新）同样37 passed /4 skipped。每次生图的 `Credits`新增行数合并前后都是1，Azure直传都是0——**额度记账没有变化，新增的只是 `mediaId`/`source`关联**。

##五、测试对照：不更新夹具会有3处失败

未改动夹具时，在合并树上运行同一批测试：

|失败 |原因 |性质 |
| --- | --- | --- |
| `security-psa-v2261` AE19ST |测试给 `SubscriptionRepository`传6个参数，上游新增 `_media`/`_clipping`后构造函数变8参，`_transaction`变成 `undefined` |夹具构造函数移位，非产品回归 |
|同上 | `creditsModel`无 `updateMany`；响应断言用 `toEqual`不含 `creditId` |契约变更，需补夹具与断言 |
| `azure-generated-media`2例 |其 `SubscriptionService`桩只有 `checkCredits`/`useCredit`，缺 `setCreditSource`/`linkCreditsToMedia`，且 `useCredit`回调不传 `creditId` |夹具缺新方法 |

按上表更新两处夹具后（**只改夹具与响应断言，不动并发/限额断言**），两文件15例全过，AE19ST的「只允许1次生成、失败退款、组织隔离」断言原样保留。

##六、已知缺口与风险（非本票引入或需用户裁决）

1. **Agent自动配图不记账**：`agent.graph.service.generatePictures()`直接调 OpenAI + `storeMedia`，从不调用 `useCredit`。`01`显示 v2.26.1就是这样，**不是本合并引入**；用量表看不到这类图片。若要补，属独立特性决定，不属本冲突的取舍。
2. **历史数据**：`Credits.mediaId/source`为可空新列，历史行全为 `NULL`；旧用量在表里显示 `-`，无法回填（当时未记录媒体）。
3. **未保存的设计**：生图后不保存，credit保持 `source='design_editor'`且无 `mediaId`，表里显示「Generated in the design editor, not saved」——这是上游的预期语义。
4. **未实测项**：真实 Postgres、浏览器端 Azure直传与冒充视图 UI（本机无数据库/浏览器自动化条件）。上述10项均为真实代码路径 +内存仓储断言；实施阶段应在真实库上补一次端到端验收。
5. **关联失败不回滚额度**：`linkCreditsToMedia`在 `useCredit`之外执行，图片已生成时关联失败只影响可追溯性，不影响已扣额度（上游同款）。
