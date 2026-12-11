#票09取证：日历搜索与定制日历组件的合成

在隔离克隆 `/tmp/postiz-wf09/repro`完成，未改 `main`。

##构造

复用 `01`的投影法（第一父取 `main@0969bbe39`的树、投影基 `v2.26.1@12e34e52`、第二父 `v2.26.2`提交 `4a398a46`）：

```
P=$(git commit-tree "0969bbe39^{tree}" -p12e34e52 -m "projection")
git checkout --detach "$P" && git merge --no-ff --no-commit4a398a46 #26条冲突，与01一致
```

为把本票从其余票里隔离出来，26条冲突**全部取定制侧**（`git checkout --ours`，三个 `.github/workflows/*`与新增的 `release-from-tag.yml`删除），得到提交 `1a2130b9e`（`trial/ours09`）。前端文件不在冲突清单里：`calendar.tsx`、`filters.tsx`、`launches.component.tsx`是**自动合并**。

##一、导出契约：自动合并后已成立，无需补代码

|符号 |定制 `main` |合并树 |
| --- | --- | --- |
| `usePostActions` | `const`（未导出，只收 `onMutate?`） | `export const`，签名 `(onMutate?, onClose?)` |
| `CalendarItem` | `const`（未导出） | `export const` |
| `AddEditModal.onClose` |无 |有，且 `usePostActions`已把它透传给 `AddEditModal` |
| `filters.tsx`搜索按钮 |无 |有（`SearchIcon` + `SearchPostsModal`） |
| `posts.controller` `/search` |无 |有，且排在 `@Get('/:id')` **之前** |

`next typegen && tsc -p apps/frontend/tsconfig.json`在合并树上 **exit0**（先补齐 `trial/ours`里其余票的类型破坏；本票涉及的4个符号零改动即通过）。

`CalendarItem`的 prop与 `usePostActions`的返回项逐一核对：`editPost/deletePost/openStatistics/openMissingRelease/openPost/copyDebugJson`全部对得上上游弹窗的调用形态（`openStatistics(post.id)`、`editPost(post,false)`、`deletePost(post)`）。

##二、数据形状：能渲染，但丢两类定制信息

用**恰好是上游 `/posts/search` select出来的字段**（`id/content/publishDate/releaseURL/releaseId/state/intervalInDays/group/integrationId/creationMethod/tags/integration{id,providerIdentifier,name,picture}`）喂给合并后的 `CalendarItem`：正常渲染、渠道头像与名称正确、循环帖的 `intervalInDays`保留。测试：`tests/wf09-search-item.test.tsx`（4/5通过；第5条故意喂 `tags: undefined`，**抛错**——上游查询永远带 `tags`，故只是防御性缺口）。

丢失的两类定制信息，都是「字段没被 select」而不是「组件不认」：

- `browserStatus` / `browserWorkflowId`不在 select里 →搜索列表里的浏览器发布帖**不显示** `Publishing` / `Needs review` / `Prepared`徽标，点开也不会走 `openReview`。
- `post.tags`一旦为空数组以外的东西（缺字段）会直接抛错，无兜底。

##三、搜索正确性（真实 PostgreSQL，`wf09_ticket09`）

用例：`tests/wf09-search-evidence.test.ts`，11/11通过。种子含两个组织、三个渠道、一个客户、线程（root+reply）、循环帖、软删帖、HTML实体、只出现在 `href`里的关键词、`%`/`_`，以及25个同关键词的组。

|项 |实测 |
| --- | --- |
|组织作用域 |组织 B的帖不出现在组织 A的结果里 |
|软删 | `deletedAt`非空的帖不出现 |
| LIKE元字符 | `100%`能命中 `100% done`；`a_c` **不**命中 `abc`（已转义） |
| HTML实体 |关键词 `R&D`命中 `<p>R&amp;D …</p>`；`<script>`命中 `&lt;script&gt;` |
|只命中标记 | `example.com`（只在 `href`里）**不**返回该帖 |
|渠道筛选 | `integrations=[int-fb]`只返回该渠道的帖 |
|线程 |关键词只在 **reply**里时，返回的是 **root**，且 `content`不含关键词 |
|分页 |25个命中：第1页20条 `hasMore=true`，第2页5条 `hasMore=false`，合计25 |
|富文本 settings | `AI generated`、`collaborator`、`AI generated partner`、`Mars`、`aiDisclosure` **全部0命中** |

**富文本设置（AI披露／共同作者／内容地点）是不可搜索的。**定制端把这三种信息写在 `Post.settings`的 JSON里，上游只 `contains` `Post.content`，所以按「共同作者名字」或「AI披露文案」搜不到任何东西——这不是合并造成的，是上游搜索的固有边界，但它正好落在定制新增的功能上。

##四、扫描上限：不丢结果，但会空页

上游是「10轮 ×100行」扫描，每轮 `WHERE content LIKE '%kw%'`，命中行再做 `striptags`复检，够20个「组+渠道」键就停。

构造1200行**只命中标记**（关键词只在 `href`里，SQL命中、`striptags`拒绝）且日期更新，后面放一条真正命中的旧帖：

```
page1 {found:[], hasMore:true, cursor:1000}
page2 {found:["p-deep"], hasMore:false, cursor:1201}
page3 {found:[], hasMore:false, cursor:1201}
```

结论：
-结果**不会永久丢失**，分页游标会推进；
-但**一页可以返回0条而 `hasMore=true`**。前端此时不显示「No posts found」（条件要求 `!posts.length && !hasMore`），只显示「Load more」，用户要点一次才看到结果；
-极端情况：若「只命中标记」的行占比很高，翻页次数会明显变多（每页最多推进1000行）。
-成本：`content`上无 `%kw%`可用的索引（无 pg_trgm），每轮都是组织内全表扫。1200行规模下3页约160ms；大日历未测。

##五、样式与 i18n

-弹窗用到的 tailwind令牌（`textColor/newBgColorInner/newColColor/newTableBorder/textItemFocused/boxFocused/btnPrimary`）、`mobile:`断点、`tailwind-scrollbar`插件在合并树里都在；`SearchIcon`已存在于图标库。
-日期输入用原生 `input[type=date]`，`global.scss`已有 `.dark input[type='date'] { color-scheme: dark }`，暗色下取色正常；与 `admin-stats`的日期输入同一写法，无需新增样式。
- **i18n陷阱（与合并解耦，但实施必踩）**：上游在 `en/translation.json`新增了 `search_posts`、`search_posts_placeholder`、`search_posts_hint`、`search_posts_from/to`、`no_posts_found`、`no_more_posts_found`、`load_more`等键。本次隔离试算把 `translation.json`冲突取定制侧，结果**上游45个键全部丢失**（`missingSample`里就有一半是搜索弹窗的标签）。`t()`都有英文 fallback，所以不崩、但中文界面里这行文案是英文。实施时该文件必须是**键集并集**（与 `01`的判定一致），而不是 `--ours`。

##六、复现

```sh
#合并树
cd /tmp/postiz-wf09/repro && git log --oneline -1 #1a2130b9e trial/ours09
#库（一次性，勿指向现有数据）
DATABASE_URL='postgresql://wf09:wf09-local@127.0.0.1:5432/wf09_ticket09'
node_modules/.bin/prisma generate --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma
node_modules/.bin/prisma db push --schema .../schema.prisma --skip-generate
DATABASE_URL=... node_modules/.bin/vitest run tests/wf09-search-evidence.test.ts
node_modules/.bin/vitest run tests/wf09-search-ui.test.tsx tests/wf09-search-item.test.tsx
```

> `prisma generate`会写到仓库根的 `node_modules/@prisma/client`（符号链接）。取证前已备份 `main`的客户端到 `/tmp/prisma-client-main-backup`，收尾已还原。

##七、界面上「搜索→打开→保存」的实际链路

`tests/wf09-search-ui.test.tsx`（4/4）用合并后的真实 `usePostActions` + `CalendarItem`，按上游弹窗的调用形态 `usePostActions(onMutate, () => modal.closeById('add-edit-modal'))`复现：

-点击卡片 →请求 `/posts/group/group-1` →打开 `id: 'add-edit-modal'`，其 `children`上带 `onClose`；
-在编辑器里 `mutate()` →调 `reloadCalendarView()`一次、调 `onMutate()`一次（搜索列表重校验）、**不**调 `closeAll()`；
-编辑器 `onClose()` →只 `closeById('add-edit-modal')`，**不**关掉底下的搜索弹窗。

即：上游弹窗「保存后关掉整个编辑器、保留搜索弹窗」的预期，在定制 `usePostActions`下成立。
