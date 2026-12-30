# Postiz 在 DEV 与 UAT 的媒体和私信附件

**持有完整 Blob 地址的人可匿名读取单个文件，包括私信附件和未发送的草稿，直到存储中的对象被删除。** Postiz 接口会检查当前工作区、渠道和会话权限。解绑后接口可先停止提供文件，存储清理完成前原地址仍可读取。删除素材库记录也不能证明 Blob 已经删除。不要把包含敏感内容的文件用于验收。

## 发布前核对

后端和编排器在同一个 Postiz 主容器运行。核对 FBR 中相应的 `azure/<环境>/kube/resource/app/postiz/04-postiz.yml`。两个命名空间分别提供 `postiz-config` 和 `postiz-secret`，后者的必需键 `AZURE_CONNECTIONURL` 供本环境读写和签发上传授权。只记录引用名，禁止输出连接值。

| 配置 | DEV | UAT |
| --- | --- | --- |
| 命名空间及 `AZURE_BASEPATH` | `dev` | `uat` |
| `STORAGE_PROVIDER` | `azure` | `azure` |
| `AZURE_EXPECTED_ACCOUNT` | `fbrdevstorage` | `fbrdevstorage` |
| `AZURE_CONTAINER` | `postiz` | `postiz` |
| 浏览器来源 | `https://postiz.connexup-dev.net` | `https://postiz.connexup-uat.net` |

应用要求 HTTPS，并核对连接指向的 Blob 终结点。遇到 `Unexpected Azure storage account` 或 `Unexpected Azure storage container` 时暂停，核对本环境引用和账户。保持现有账户区域和 DEV 文件不变，UAT 不复制 DEV 数据。以下为容器中的相对路径。

| 内容 | DEV | UAT |
| --- | --- | --- |
| 工作区素材 | `dev/<工作区>/<文件名>` | `uat/<工作区>/<文件名>` |
| 会话附件和上传草稿 | `dev/dm/<工作区>/<会话>/<附件>` | `uat/dm/<工作区>/<会话>/<附件>` |
| 模板配图 | `dev/dm/<工作区>/<渠道>/templates/<UUID>.<扩展名>` | `uat/dm/<工作区>/<渠道>/templates/<UUID>.<扩展名>` |

环境前缀和 `dm/` 负责整理文件，无法限制账户级权限。两套环境共享 Blob 服务的 CORS 规则。允许两处 Postiz 前端进行上传、预览和读取，包括分块上传请求的预检。Postiz API 只对本环境的 Postiz 浏览器来源开放相应跨域访问。CORS 无法阻止非浏览器直接读取。

## 无发帖验收

1. 发布人按[容器策略](../k8s/azure-media-policy.json)核对账户实际区域、账户级授权、`postiz` 容器匿名访问级别 `blob` 和 Blob CORS。用可公开的合成图片及大于 5 MiB 的测试视频验证跨域预检、上传、确认、无签名预览和桌面下载。分段响应应为 HTTP 206，内容与原文件对应区间一致。向同一个终结点的 `/postiz?restype=container&comp=list&maxresults=1` 发起无签名、无授权头、无 Cookie 的 GET，指定 `x-ms-version: 2023-11-03`，禁止跟随重定向。先确认匿名读取合成文件与原始字节一致，再核实列举返回 HTTP 401，且 `WWW-Authenticate` 中有 Azure Storage 的 Bearer 质询（`resource_id=https://storage.azure.com`）。参见 [Azure 匿名请求响应](https://learn.microsoft.com/en-us/azure/storage/blobs/anonymous-read-access-prevent#responses-to-anonymous-requests)与 [Bearer 质询](https://learn.microsoft.com/en-us/rest/api/storageservices/authorize-with-azure-active-directory#bearer-challenge)。列举成功、无质询、仅收到 403 或 404、遇到网络或路由错误均应暂停。不得保存列表内容。
2. 上传授权只允许在当前工作区创建一个指定对象，最长两小时。换文件、换工作区、覆盖或过期后写入都应失败。若确认请求中断，先查素材库。已提交的对象可以按原上传标识重试确认，尚未完成且授权已过期时再重新上传。
3. 分别验证本工作区可读会话附件、其他工作区和错误会话被拒。模板使用独立的公开配图接口。对可丢弃的测试渠道，核对解绑后的接口拒绝、后台清理完成及原测试文件无法再匿名读取，并确认另一环境的文件未变。
4. 仅记录环境、操作、状态码和通过情况，不记录签名链接、附件原始地址或消息内容。若读写位置异常，暂停该操作并核对配置、凭据引用和清理任务。回退时保留共享容器、现有对象及访问策略。

## 本地验证

在隔离的本地测试库准备候选 Prisma 结构，显式把 `DATABASE_URL`、`AZURE_CONFIRM_TEST_DATABASE_URL` 与 `DIRECT_MESSAGES_TEST_DATABASE_URL` 指向该库，把 `REDIS_URL` 指向隔离的本地 Redis。将 `DIRECT_MESSAGES_TEST_TEMPORAL` 设为独立本地 Temporal 的 `127.0.0.1:<端口>`，将 `AZURE_UPLOAD_TEST_CHROMIUM` 指向本机测试用 Chromium 可执行文件。不要使用真实账户或在线服务。

```sh
pnpm exec vitest run --maxWorkers=1 --no-file-parallelism --testTimeout=30000 \
  tests/azure-blob-origin.test.ts tests/azure-direct-upload.test.ts \
  tests/azure-environment-media.test.ts tests/azure-upload-errors.test.ts \
  tests/direct-message-media.test.ts tests/media-stream-guard.test.ts \
  tests/direct-message-uploads.test.ts tests/direct-message-templates.test.ts
```

核对测试没有因缺少数据库、Temporal 或浏览器变量而跳过。回环 Blob 服务读取仓库声明的容器访问策略，模拟上传授权、匿名读取、列举和 CORS。验收还将策略单独改为 `container` 和 `private` 做反例，分别检出匿名列举泄漏和单对象读取失败。本地结果不能证明线上 Azure 策略已生效。FBR 仓库的 `tests/test_postiz_blob.py` 可离线核对两套清单。
