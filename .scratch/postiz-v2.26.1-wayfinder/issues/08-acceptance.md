# 确定候选版本的回归证据与放行条件

Type: grilling
Labels: wayfinder:grilling
Status: open
Blocked by: 01, 02, 03, 04, 05, 06, 07, 10

## Question

哪些结果足以确认当前 main 的商户流程和官方升级均已保留？依据前置票的影响，将根目录的 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:replay`、`pnpm build`，两端的差异审阅，以及旧库启动、ACR/K8s 镜像、真实父应用、浏览器和第三方渠道验收逐一对应。说明每项在哪个修订、用哪类数据或环境可验证，哪些缺口需要用户决定。历史通过记录仅用作比较基准。

## 安全放行条件

最终合并完成后，在准备交付的确切提交上运行[九项 PSA 的逐项验收](07-security-fixes.md#最终合并提交的安全验收)。交付报告写明合并提交 SHA、九项中通过的数量、每项运行证据和未通过原因。全部九项通过后才能确认本次合并保留了上游安全修复。候选提交发生变化时，在新的交付提交上重新运行这组检查。
