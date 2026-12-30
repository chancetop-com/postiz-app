# Postiz 本地演示环境 · Mock Shop

用同一个演示账号预览 Collabs、Comments、DMs 和 Analytics。应用使用真实的 Postiz 前后端、本机 PostgreSQL、Redis 和 Temporal。Meta 和 TikTok 的部分 API 由本机脚本模拟。真实平台联调另见[手动验证指南](../direct-message-management/manual-verification.md)。

**所有命令从 `postiz-app` 根目录执行。** 下文使用仓库的 `docker-compose.dev.yaml` 和默认端口。不要同时运行另一套连接同一 Redis 或 Temporal 的 Postiz 服务。

## 已搭过环境，今天只想打开页面

```sh
docker compose --env-file /dev/null -f docker-compose.dev.yaml up -d postiz-postgres postiz-redis temporal temporal-ui
zsh .scratch/local-ui-mock/run.sh check
zsh .scratch/local-ui-mock/run.sh all
```

`all` 在当前终端并行启动后端、前端和 orchestrator，保持终端运行。首次编译需要等待。若服务已运行，直接打开页面即可。

| 入口 | 用途 |
| --- | --- |
| [登录](http://localhost:4200/auth/login) | 仅本地演示账号 `demo@postiz.local` / `Demo1234!`，组织 `Mock Shop (local UI)` |
| [Collabs](http://localhost:4200/collaborations) | 收到的邀请、协作者、轮播和媒体预览 |
| [Comments](http://localhost:4200/social-comments) | 讨论、按帖浏览、提及、处理状态与快捷回复 |
| [DMs](http://localhost:4200/direct-messages) | 会话、消息、回复和实时更新 |
| [Analytics](http://localhost:4200/analytics) | 示例图表和渠道切换 |
| [事件面板](http://127.0.0.1:4211) | 需另开终端执行 `zsh .scratch/local-ui-mock/run.sh panel` |
| [Temporal UI](http://127.0.0.1:8080) | 可选，查看本机工作流 |

应用请用 `localhost:4200`，事件面板请用 `127.0.0.1:4211`。面板校验 Host 和 Origin，两个域名不要互换。

## 首次搭建

需要 Zsh、Docker Compose v2、Git、支持 `libx264` 的 FFmpeg，以及根目录 [package.json](../../package.json) 指定的 Node.js 和 pnpm。当前项目声明 Node.js 22.23.4 和 pnpm 10.6.1。macOS 已安装 Homebrew 时可以用 `brew install ffmpeg` 安装 FFmpeg。

```sh
pnpm install --frozen-lockfile
pnpm run prisma-generate
docker compose --env-file /dev/null -f docker-compose.dev.yaml up -d postiz-postgres postiz-redis temporal temporal-ui
docker exec temporal temporal operator cluster health --address temporal:7233
```

等最后一条返回 `SERVING` 再继续。Temporal 首次启动还会准备自己的 PostgreSQL 和 Elasticsearch。若它尚未就绪，稍后重试健康检查。

```sh
zsh .scratch/local-ui-mock/run.sh setup
zsh .scratch/local-ui-mock/run.sh check
zsh .scratch/local-ui-mock/run.sh all
```

`setup` 只针对本机 `postiz_ui_mock`。它在库不存在时建库，检查目标库，执行 Prisma schema 同步，在事务中创建基础账号和渠道，再生成媒体、补入轮播及大量会话，最后运行平台自测。已有 Mock Shop 会跳过基础写入。轮播按帖子 ID、扩展会话按固定会话 ID 补缺。重复运行会保留用户在演示库中的操作，**不会把演示数据恢复为初始状态**。

已有演示库可运行 `zsh .scratch/local-ui-mock/run.sh dm-seed`，随后刷新收件箱。它会补齐旧示例的失败重试键、Mina Park 的引用和商家表情标识。重复运行保留已重试的消息和用户移除的表情。

更新代码后若 schema 变化，先停止应用，再运行 `setup`。如果 Prisma 提示丢失数据，先检查库名和 schema 差异。不要给这条命令加 `--force-reset` 或 `--accept-data-loss`。只需补充轮播、批量会话或生成的公共素材时，使用 `zsh .scratch/local-ui-mock/run.sh fixtures`，跳过建库和 schema 同步。

### 如何判断启动成功

- `check` 检查 PostgreSQL、Redis 和 Temporal，运行离线 API 自测，再查询演示库。预期看到 `PONG`、`SERVING`、`Network calls: 0` 和下面的初始数据。新增会话或发帖后数量可以变化。
- **后端和 orchestrator 的启动日志都应出现 `[ui-mock] Platform API fixtures active`**。进入 Collabs 后会有 `[ui-mock]` 平台请求记录。离线自测通过只能说明脚本可用，还要确认服务进程实际加载了它。
- 检查一张本地图和一段视频可打开，例如 [coast.png](http://localhost:4200/uploads/ui-preview/coast.png) 和 [sail-bay.mp4](http://localhost:4200/uploads/ui-preview/sail-bay.mp4)。

| 渠道 | 会话 | 已发协作帖 | reconnect |
| --- | ---: | ---: | --- |
| Facebook Page | 116 | 1 | f |
| Instagram | 115 | 5 | f |
| TikTok Business | 114 | 0 | f |

首次初始化共 345 个会话、1,530 条消息、6 个已发协作帖和 2 个 Facebook 模板。基础脚本创建 9 个会话，扩展脚本每个平台再补 112 个。数据库数量与当前文件夹、搜索、标签筛选后的界面数量可能不同。

## 在浏览器里演示

### Collabs

选择 Instagram 的 `@mockshop.studio`。收到的邀请初始有 4 条 Pending 和 3 条 Accepted。接受或拒绝会修改当前后端进程的内存数据，重启后端会恢复。已发帖列表读 PostgreSQL，详情中的协作者状态由平台 mock 返回。

在 Sent invitations 搜索 `carousel`，日期选 All dates。Mixed carousel 有 2 图 2 视频，Photo carousel 有 4 图，Video carousel 有 3 段视频。检查详情左右切换、放大、播放和关闭。Facebook 另有 1 条 Reel。TikTok 不出现在协作渠道列表。

### Comments · 评论管理

打开 [Comments](http://localhost:4200/social-comments)，左侧切换渠道，上方切换 Comments 和 Mentions。首次使用评论功能时运行 `setup` 同步数据库结构并添加数据。已经完成同步后，只想补充演示数据可以用下列命令。

```sh
zsh .scratch/local-ui-mock/run.sh comments-seed
```

脚本只处理本机 `postiz_ui_mock` 的 Mock Shop 和三个内置模拟渠道。它会补充模拟授权和归档。已有帖子的评论、处理状态、静音设置和已发回复保留。更改平台模拟逻辑或权限开关后要重启服务。

| 渠道 | 可以预览的内容 |
| --- | --- |
| Mock FB Page | 从右上角铃铛查看新评论提醒。选择林小满查看公开回复和快捷回复。夏雨的多轮对话可以展开。用 Filter 查看已隐藏的广告。By post 里有静音的清仓帖，以及还没有评论的骑行预告。 |
| @mockshop.studio | Nora Kim 的评论已点赞。露露的追问带有公开回复成功、私信失败的历史记录，可展开运行详情。示例规则未启用，不会实际发送。联名帖显示只读提示。Mentions 有正文提及、评论提及和图片标记。 |
| Mock TikTok | 在「管理规则」里查看和编辑关键词，筛选已隐藏的广告。查看朋友可见的留言、视频提及与评论提及。 |

两个 Meta 渠道都有「雪线之下的第一场冬季露营」三图帖和小山慢走的评论提及，可对照 river.lin 的原帖。脚本会从原型的两张本地 SVG 生成雪山和夜湖封面，重复运行仅替换对应的旧占位图。Instagram 可预览「冬季装备清单」评论触发自动化的两种发送结果。

运行 `comments-seed` 会在 `uploads/ui-preview/` 下生成本地模拟原帖。未提供链接的 Meta 样例帖和 river.lin 的夜湖帖会补上本地链接，已有链接保持不变。点击详情标题或「查看原帖」可在新标签页查看。

初次写入共 10 篇 Meta 帖子、42 条评论与回复、10 条归档提及，每个 Meta 渠道各有 3 条快捷回复。Instagram 的实时标记另由本机接口返回。TikTok 另有 3 个视频、8 条评论与回复和 2 条提及。三个渠道的收件箱数据和规则都写入 PostgreSQL，模拟平台的操作状态保存在进程内。

本地预览默认开启全部六个评论开关。运行 `comments-seed` 后，TikTok 的 Lily Xu 留言带有模拟的高意向信号，可以对比其他访客的私信限制。正式配置的[六个开关](../../docs/social-comment-deployment-and-recovery.md#3-configure-and-deploy-with-optional-features-off)默认全部关闭。

要仅预览 TikTok 视频正文提及，先在每个启动终端设置以下变量，再启动前端、后端及需要的 worker。此时应直接显示 Mentions，隐藏 Comments 和标签切换器。再将 `TIKTOK_MENTIONS_ENABLED` 设为 `false` 并重启，菜单入口消失，直接访问收件箱会跳转到 `/launches`。恢复默认值时取消这些环境变量并重启。

```sh
export META_COMMENTS_ENABLED=false TIKTOK_COMMENTS_ENABLED=false TIKTOK_MENTIONS_ENABLED=true
```

Facebook 和 TikTok 评论支持预览图片发送。模拟平台只在内存中保留最近 16 张缩略图，重启或超出上限后，旧图片会显示示例图。

预览页面和本机接口仍使用 HTTP。模拟服务用保留域名 `https://preview.invalid` 模拟 TikTok 评论和提及订阅成功，只在内存中处理订阅和回读，不会发送真实回调。已有本地库需要先运行一次 `comments-seed`，再重启 Mock 后端。单独运行 `node .scratch/local-ui-mock/smoke.cjs` 可在内存中模拟 TikTok 的 `COMMENT`、`BRAND_MENTION` 订阅及回读，检查已有 `DIRECT_MESSAGE` 保持不变。该检查不访问网络或数据库。

#### 仅运行评论预览

使用已有的 PostgreSQL、Redis 和 Temporal。若本机 7233 端口空闲，也可以用已有镜像启动轻量 Temporal，省去完整的 Temporal Compose 服务。两种方式只需一种。

```sh
docker run --pull=never --name postiz-ui-mock-temporal --rm -d \
  -p 127.0.0.1:7233:7233 --entrypoint temporal \
  temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1 server start-dev --headless --ip 0.0.0.0
```

分别在两个终端执行，每个终端都从仓库根目录启动。两个命令都跳过项目根目录的 dotenv 启动器，仅提供预览所需的前端和 API。需要运行定时导入等后台任务时，停止这两个进程，再使用上方的 `run.sh all`。

```sh
# 终端 1
zsh .scratch/local-ui-mock/run.sh preview-backend
# 终端 2
zsh .scratch/local-ui-mock/run.sh preview-frontend
```

结束时分别按 Ctrl+C。使用轻量 Temporal 的情况下，执行 `docker stop postiz-ui-mock-temporal`。演示数据仍保存在原 PostgreSQL 容器里。

### DMs

选择渠道后搜索下表中的名字。测试翻页前清除搜索和标签，Facebook 切到 All。

| 对话人 | 建议操作 |
| --- | --- |
| Avery Lin | 向上翻看图、视频、音频、文件、引用、表情和回执。文件卡片可下载，私有附件通过后端鉴权读取。 |
| Noah Chen | 向上翻历史，每页 20 条。初始 123 条，首尾编号为 `001 / 123` 和 `123 / 123`。检查补页时阅读位置是否稳定。 |
| Mia Zhou | 检查附件等待、过期和已读状态。在可回复窗口内点击失败消息的 Retry，核对原消息上的状态变化。 |
| Juno Xu | Facebook 查看广告来源及自动回复，Instagram 查看 Story，TikTok 查看互关、回复额度、发图权限和分享帖子。 |
| Cora Mills | 查看发送结果待确认的状态。 |
| Zion Reed | 在会话列表向下滚动，每页 50 条。初始可在第三页找到此对话人，用事件面板测试新消息置顶。 |

保留 `Unread only` 开关，可与关键词和标签组合，Meta 还支持文件夹。打开未读会话后，列表中的已读行会退出筛选，抽屉保持打开。清空条件后开关复位。用 Mina Park 检查引用跳转，用 Mam Makes 检查再次点击 👍 能否取消。

TikTok 可回复的会话打开时检查发图权限，上传前再次确认。模拟的 `IMAGE_SEND` 返回允许。通过「我的帖子」查看 `video/list` 的 53 个候选项，向下滚动加载更多。Analytics 的简略视频示例只有 3 项。

### SSE 事件面板

另开一个终端，运行以下命令。原来的 `dm-preview.sh serve` 也可继续使用。

```sh
zsh .scratch/local-ui-mock/run.sh panel
```

1. 并排打开 [DMs](http://localhost:4200/direct-messages) 和[事件面板](http://127.0.0.1:4211)，选择相同的平台和对话人。
2. 点「收到消息」或「连收 5 条」，观察列表排序、未读数和抽屉追加。先向上翻历史再触发消息，可检查新消息提示和阅读位置。
3. 先点面板中的「我方回复」，再点「对方已读」和「表情变化」。后两项操作最近一条符合条件的演示回复。
4. 在会话列表翻到第三页，点「让 Zion Reed 发消息」，回到顶部确认重排。也可以使用「自动演示」，每 4 秒触发一次。关闭面板页面会停止自动演示。

面板将事件写进演示库，更新同步序号，并向 Redis 的 `postiz:direct-messages:changes` 发布通知。后端通过 SSE 通知浏览器获取变化。刷新后这些消息仍在。该流程可验证 Postiz 的实时更新，平台 webhook 签名和实际送达仍需单独联调。

## 开关和运行方式

[run.sh](run.sh) 为启动的子进程设置数据库、上传路径、端口和 mock 配置，不写入仓库根目录的环境文件。前端使用 4200，后端使用 3000，PostgreSQL、Redis 和 Temporal 分别使用 5432、6379 和 7233。平时使用 `all`，需要分别看日志时，在不同终端运行下面三条命令，避免与 `all` 重复启动。

```sh
zsh .scratch/local-ui-mock/run.sh backend
zsh .scratch/local-ui-mock/run.sh orchestrator
zsh .scratch/local-ui-mock/run.sh frontend
```

本地预览默认开启消息模板。要隐藏模板管理和输入框入口，停止原前端后用以下命令替换第三条。使用 `all` 时同样可以加这个前缀。

```sh
DIRECT_MESSAGES_TEMPLATES_ENABLED=false zsh .scratch/local-ui-mock/run.sh frontend
```

选择允许回复的 Facebook 渠道查看 `Returns help` 和 `Size guide card`。开关只控制模板界面。渠道缺少发送授权时两个入口都会隐藏，历史模板卡片仍可见。会话超窗不会关闭渠道模板库。演示启动器已设置 `DIRECT_MESSAGES_ENABLED=1`、`DIRECT_MESSAGES_WEBHOOKS_ONLY=0`，并通过模拟的权限和 scope 启用三个渠道。请勿把这些值复制到正式环境。

前台启动时日志直接输出到终端。要留存某个进程的日志，可在启动该进程前创建目录并重定向。以下命令以单独启动后端为例。

```sh
mkdir -p tmp/ui-mock-logs
zsh .scratch/local-ui-mock/run.sh backend 2>&1 | tee tmp/ui-mock-logs/backend.log
```

## 以后改哪里

| 文件 | 职责 |
| --- | --- |
| [run.sh](run.sh) | 启动、建库、准备示例、检查、模板开关和本地路径 |
| [comment-data.cjs](comment-data.cjs) · [comment-seed.cjs](comment-seed.cjs) · [comment-api.cjs](comment-api.cjs) | 评论、回复和提及数据，归档增量写入，平台授权及读写模拟 |
| [seed.mjs](seed.mjs) | 演示账号、组织、渠道、基础帖子、标签、私有音频和模板。只在新组织首次写入。 |
| [platform-api.cjs](platform-api.cjs) · [smoke.cjs](smoke.cjs) | 平台路由、邀请、统计、发送、上传、TikTok 视频分页和离线断言 |
| [generate-media.cjs](generate-media.cjs) · [generate-carousel-clips.cjs](generate-carousel-clips.cjs) | 使用 Sharp 和 FFmpeg 制作本地图片及 MP4 |
| [carousel-fixtures.cjs](carousel-fixtures.cjs) | 轮播媒体顺序、Postiz 帖子和对应平台协作者 |
| [dm-reaction.cjs](dm-reaction.cjs) | 基础数据、批量会话和实时事件共用的表情记录格式 |
| [dm-preview.cjs](dm-preview.cjs) · [dm-preview.html](dm-preview.html) · [dm-preview.sh](dm-preview.sh) | 批量会话、实时模拟页面、事件写入和兼容入口 |

启动器通过 `NODE_OPTIONS=--require` 预加载 [platform-api.cjs](platform-api.cjs)。仅 backend 和 orchestrator 的入口会安装拦截器。它会核对本地标记、开发模式、前端域名和存储路径，再替换进程内的 `fetch`。受管平台域名中没有实现的接口返回 501，其他域名仍可正常联网。浏览器中的外部头像、个人主页和链接也可能访问外网。请只使用演示账号和虚构数据。

修改平台返回值后，先运行 `node .scratch/local-ui-mock/smoke.cjs`。该命令无需起数据库或应用。再重启后端和 orchestrator，让这两个进程各自重新加载脚本。新增轮播要让数据库里的 `releaseId` 和 mock 返回的协作者匹配。新增会话场景时使用新 ID，现有记录会被跳过。

公共媒体位于 `tmp/ui-mock-uploads/ui-preview/`。私有附件在同级的 `tmp/ui-mock-uploads-dm/`，不要放到公共目录。数据库只保存附件元数据和存储键。保留演示数据时同时保留数据库和这两个目录。提交或迁移脚本时带上本目录的源文件，排除生成的媒体、日志和本地环境文件。

## 常见问题与停止

| 现象 | 处理 |
| --- | --- |
| PostgreSQL 或 Redis 未就绪 | 先运行 Compose 启动命令，再执行 `check`。新环境提示 `postiz_ui_mock` 不存在时先运行 `setup`。 |
| Temporal 显示连接拒绝 | 等待 Elasticsearch 启动，使用上面的 `--address temporal:7233` 在容器内检查。本机应用连接 `127.0.0.1:7233`。 |
| Facebook 和 Instagram 要重连，TikTok 正常 | 两个 Meta 渠道可能在未启用 mock 时用演示凭据请求了真实平台。先核对两个进程的启动标记，再看 `check` 的 reconnect 列。重启只会恢复平台内存数据，不能清除数据库中已置位的 `refreshNeeded`。 |
| 事件面板报 `Demo audio missing` 或找不到文件 | 检查数据库与私有附件目录是否来自同一次初始化。缺少公共素材时运行 `fixtures`。私有音频缺失时恢复原目录，重跑基础种子不会覆盖现有组织。 |
| 消息不更新 | 检查是否选中同一渠道、筛选是否隐藏该会话、Redis 是否返回 PONG，以及浏览器 Network 面板中的 SSE 连接。 |
| 重启后模板入口不见了 | 启动前端时重新传入模板开关，确认选择了可回复的 Meta 渠道。 |

### 仅修复误标为需要重连的本地演示渠道

先停止应用，确认之前使用了普通开发启动命令，且 `check` 中对应渠道显示 `t`。以下可选操作只清除本地 Mock Shop 三个固定演示 ID 的重连标记。真实渠道需要走平台授权流程，不能用这条命令代替授权。

```sh
docker exec -i postiz-postgres psql -X -v ON_ERROR_STOP=1 -U postiz-local -d postiz_ui_mock <<'SQL'
UPDATE "Integration"
SET "refreshNeeded" = false
WHERE current_database() = 'postiz_ui_mock'
  AND "organizationId" = '11111111-1111-4111-8111-111111111111'
  AND id IN ('mockintfacebook01', 'mockintinstagram1', 'mockinttiktokbus1')
  AND "refreshNeeded" = true AND "deletedAt" IS NULL
RETURNING "providerIdentifier";
SQL
zsh .scratch/local-ui-mock/run.sh check
```

再用 `run.sh all` 启动并核对平台 mock 标记。若仍不可用，查看对应渠道的权限提示和后端日志。

### 停止

按 `Ctrl+C` 分别停止应用和面板。Docker 中的依赖可以保留运行。确认没有其他项目使用这些容器后，才按需停止本次用到的服务并保留卷。

```sh
docker compose --env-file /dev/null -f docker-compose.dev.yaml stop temporal-ui temporal temporal-elasticsearch temporal-postgresql postiz-redis postiz-postgres
```
