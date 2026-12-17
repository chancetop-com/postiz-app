# 私信收件箱原型

这里保留了[原型票](../issues/03-dm-inbox-ui-prototype.md)中的三套布局和模拟数据。正式收件箱使用 `/direct-messages`，不加载这些文件。

如需重看原型，在一次性本地工作树的仓库根目录执行以下命令。原型路由不要求登录，仅供本地预览。

```sh
prototype=.scratch/direct-message-management/prototype
cp -R "$prototype/src/." apps/frontend/src/
pnpm install --frozen-lockfile
pnpm dev:frontend
```

打开 `/direct-messages-prototype`。原型与正式版共用仓库已声明的 `react-zoom-pan-pinch`。历史依赖补丁已合入根目录的依赖清单和锁文件，无需另行应用。
