# v2.26.1 合并试算记录

## 固定输入与结果

| 角色 | 固定提交 |
| --- | --- |
| 三方比较基线 B，官方 v2.26.0 | `132859f32d854830ce44b509da87409c3ec10a77` |
| 第一父提交 M，选定的 main | `8ee3daf4ae7fb671e371169478bb6ecde8410889` |
| 第二父提交 U，官方 v2.26.1 | `12e34e52bc0dde0bbdcc0f352c06ed6bee49f137` |

在隔离的本地克隆使用 Git 2.50.1。M 和 U 的自然共同祖先是 `0b554e68`。用 M 的文件树构造仅以 B 为父的临时提交 S 后，`git merge-base --all S U` 唯一返回 B。对 S 与 U 运行常规 `ort` 合并，冲突路径与对 M、U 显式指定 B 的 `merge-tree` 逐项一致。

为验证双亲和文件覆盖面，试算对全部 34 个冲突路径临时取 M 的版本，得到树 `2aeceeefedf319118cae63af87be2ab4034db169`。以 M、U 为双亲写出的演示提交为 `6e54b07b3a61d8d42b22b40e3c57b111afbc282a`。父序检查及两次祖先检查都通过，S 不在演示提交的祖先中。提交哈希依赖提交者和时间；在这组固定输入下，用同一临时选边规则可以复核树哈希。

| 相对 B 的路径集合 | 路径数 | 比对结果 |
| --- | ---: | --- |
| 仅 M 改动 | 966 | 演示树与 M 的条目全部一致 |
| 仅 U 改动 | 106 | 演示树与 U 的条目全部一致 |
| 双方改动，Git 自动合并 | 57 | 与显式基线试算的树逐项一致，仍需按入口复核 |
| 双方改动，有冲突 | 34 | 33 个内容冲突，1 个修改／删除冲突 |

以上按路径及 Git 树条目（文件模式与对象 ID，含缺失条目）比较，关闭重命名折叠。演示树相对 M 改动 163 个路径，相对 U 改动 1057 个路径。正式裁决会改变这些数字。

## 实施时如何重做

在有固定对象的本地仓库开始。下列步骤只在新建的临时克隆中写对象。创建 S 是为了让 Git 为实施者提供正常的逐文件三方索引。

```sh
repo=$(git rev-parse --show-toplevel)
trial=$(mktemp -d)
git clone --shared --no-checkout --no-tags --single-branch --branch main "$repo" "$trial/repro"
cd "$trial/repro" || exit 1
B=132859f32d854830ce44b509da87409c3ec10a77
M=8ee3daf4ae7fb671e371169478bb6ecde8410889
U=12e34e52bc0dde0bbdcc0f352c06ed6bee49f137

git merge-tree --write-tree --name-only --no-messages --merge-base="$B" "$M" "$U"
# 这组输入应返回 1；首行为带未解冲突的树，其余为下文 34 个路径。
S=$(git commit-tree "$M^{tree}" -p "$B" -m 'Wayfinder temporary base projection')
test "$(git merge-base --all "$S" "$U")" = "$B" || exit 1
git -c core.hooksPath=/dev/null checkout --detach "$S" || exit 1
git -c core.hooksPath=/dev/null -c rerere.enabled=false merge --no-commit --no-ff -s ort "$U"
# 此处同样预期返回 1；核对清单再逐项处理。
git diff --name-status --diff-filter=U
git ls-files -u
```

索引的第 1、2、3 阶分别来自 B、M、U。用 `git show :2:<路径>`、`git show :3:<路径>` 对照原件；被删除的一侧没有对应索引条目。正式实施按各工单的契约编辑并暂存结果，包括必要的自动合并文件调整。仅在复现**演示树**时，对这 34 个路径使用 `git restore --source="$M" --staged --worktree -- <冲突路径…>`，然后校验上面的树哈希。

```sh
test -z "$(git ls-files -u)" || exit 1
git diff --quiet || exit 1                   # 工作树中的跟踪文件已全部暂存
git diff --cached --check || exit 1
T=$(git write-tree) || exit 1
F=$(git commit-tree "$T" -p "$M" -p "$U" -m 'Merge upstream Postiz v2.26.1') || exit 1
test "$(git show -s --format=%P "$F")" = "$M $U" || exit 1
test "$(git rev-parse "$F^{tree}")" = "$T" || exit 1
git merge-base --is-ancestor "$M" "$F" || exit 1
git merge-base --is-ancestor "$U" "$F" || exit 1
git branch codex/v2.26.1-candidate "$F" || exit 1    # 在临时仓库保留候选引用
```

从 F 建干净检出做验收。用 `git diff --no-renames "$M" "$F"` 对照 B→U，核实升级增量；用 `git diff --no-renames "$U" "$F"` 对照 B→M，核实保留的定制。两端均先看 `--name-status`，再看涉及入口、调用者和测试的补丁。对单边路径核对文件、模式与删除，同时记录为了契约主动偏离父版本的例外。若交付时 main 已前移，先确认新的 M 并重做比较和验收。

## 冲突清单

唯一的修改／删除冲突是 `apps/frontend/src/components/analytics/chart-social.tsx`。M 把缺少 `mode` cookie 时的默认值改成浅色，U 删除旧组件。自动合并后的分析页改为渲染 `AnalyticsChart`，新组件把缺省值设为深色。旧测试直接导入 `ChartSocial`。应把既有浅色和手动深色断言落在新图表入口；仅保留旧文件仍会漏检。见[现有主题测试](../../../tests/surface-theme.test.tsx)和[既有界面约定](../../postiz-stable-merge/issues/05-ui-optional-services.md#answer)。

其余 33 个是内容冲突。表内文件名均相对第一列目录。

| 目录 | 文件 |
| --- | --- |
| `apps/backend/src/api/routes/` | `auth.controller.ts`、`integrations.controller.ts`、`media.controller.ts`、`no.auth.integrations.controller.ts`、`posts.controller.ts` |
| `apps/backend/src/services/auth/` | `auth.middleware.ts`、`auth.service.ts` |
| `apps/frontend/` | `next.config.js`、`src/proxy.ts` |
| `apps/frontend/src/components/` | `launches/calendar.tsx`、`launches/continue.integration.tsx`、`layout/impersonate.tsx`、`layout/layout.context.tsx`、`media/new.uploader.tsx`、`new-launch/manage.modal.tsx` |
| `apps/orchestrator/src/workflows/` | `index.ts` |
| `libraries/nestjs-libraries/src/agent/` | `agent.graph.service.ts` |
| `libraries/nestjs-libraries/src/database/prisma/` | `integrations/integration.repository.ts`、`integrations/integration.service.ts`、`media/media.service.ts`、`posts/posts.repository.ts`、`posts/posts.service.ts` |
| `libraries/nestjs-libraries/src/integrations/social/` | `bluesky.provider.ts`、`instagram.provider.ts`、`instagram.standalone.provider.ts`、`mastodon.provider.ts`、`mewe.provider.ts`、`tiktok.business.provider.ts`、`tiktok.provider.ts` |
| `libraries/react-shared-libraries/src/` | `form/checkbox.tsx`、`helpers/uppy.upload.ts` |
| 根目录 | `package.json`、`pnpm-lock.yaml` |

## 无文本冲突的契约变化

- Instagram 普通帖编辑器在 M 和 U 各显示一个 AI 声明开关，注册名分别为 `is_ai_generated` 和 `made_with_ai`。自动合并的 `instagram.collaborators.tsx` 对普通帖同时渲染两个，`instagram.dto.ts` 同时声明两个字段；生成 Meta 请求的发布器则有内容冲突。用既有草稿、排期和公共 API 请求贯穿编辑器与发布器。见[确定历史排期和两个 Instagram AI 输入字段的兼容方式](../issues/10-instagram-ai-compatibility.md)。
- Azure 下的旁白幻灯片生成器与上传工厂都自动合并。在相同的旧配置下，生成器的可用标记从真变为假。独立复核直接求值三个树中 `ImagesSlides` 的 `available` 和 `UploadFactory.processorEnabled()`，没有调用外部渲染服务。对应的旧测试还导入上游删除的 `transloadit`。见[决定 Azure 商户升级后如何生成旁白幻灯片](../issues/11-azure-narrated-slides.md)。
- Prisma schema 自动合入的新索引、自动化表和可空字段还涉及旧库及旧渠道。验收沿用[核实旧库索引和已有渠道权限在升级时如何变化](../issues/02-upgrade-state.md#answer)。

## 直接依赖和锁文件如何验收

1. 先合根清单。M 的 Azure SDK `@azure/storage-blob` 在浏览器和服务端都有直接导入；`prisma@6.5.0` 属于生产依赖，镜像裁剪后仍需 CLI 和引擎；构建期的 `@sentry/cli@2.58.5` 用于 sourcemap，`@temporalio/testing@1.15.0` 用于回放工具。保留 M 的 Vitest、ESLint 9 平面配置及根脚本。U 要求 `next`、其 override 和 `eslint-config-next` 为 `16.4.6`，编辑器直接导入 `@tiptap/extension-hard-break@3.32.0`。按三份 manifest 的 dependencies/devDependencies 并集核对增删及分组，包含 M 的 `@types/jsdom`。U 删除了 44 个原直接包，对照实际 imports、构建配置、脚本和测试；尤其复核浏览器的 `@uppy/transloadit` 与服务器的 `transloadit` 两条不同路径。
2. 清单确定后，以一侧的完整锁文件为起点，用仓库固定的 Node 22.23.4 和 pnpm 10.6.1，在根目录运行 `pnpm install --lockfile-only`。审阅两端 lock diff，核对根 importer 的 specifier、运行／开发分组、workspace importers、overrides 及 peer snapshots。对无关的版本漂移逐项追溯。
3. 在最终候选的全新检出执行 `pnpm install --frozen-lockfile`，确认清单及锁文件与候选提交一致。然后运行根目录的 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build` 和 `pnpm test:replay`；镜像按既有构建流程验证裁剪后可加载 Azure SDK、生成的 Prisma Client、CLI 和引擎。依赖安装、业务回归和镜像检查均留待真正的候选提交。见[镜像依赖阶段](../../../k8s/Dockerfile)和[确定候选版本的回归证据与放行条件](../issues/08-acceptance.md)。
