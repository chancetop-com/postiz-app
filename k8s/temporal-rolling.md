# Postiz Web 就绪检查和 Temporal 队列交接

返回 [Web 发版指南](README.md)。下列线上操作由发布人执行，现场结果待核实。首次 DEV 切换仍须先排空旧消费者，首次 UAT 安装没有可退的旧版本。日常升级前保留上次**实际验证过**的镜像标签、摘要和配置版本，核对备份、数据库、网关协议和工作流历史兼容性。

## 先核对环境

在能访问所选集群内网的运维终端执行。以下两段只选一段。两个集群都使用 Temporal 命名空间 `default`，靠不同的服务实例隔离。先对照发布记录核实上下文及 DNS 指向，禁止沿用终端当前上下文或其他环境的端口转发。

**DEV**

```sh
ctx="${DEV_CONTEXT:?确认 DEV 集群上下文}"
ns=dev
addr=temporal.dev.svc.cluster.local:7233
```

**UAT**

```sh
ctx="${UAT_CONTEXT:?确认 UAT 集群上下文}"
ns=uat
addr=temporal.uat.svc.cluster.local:7233
```

## 核实服务

```sh
kubectl --context "$ctx" -n "$ns" get deploy postiz
kubectl --context "$ctx" -n "$ns" get pods -l app.kubernetes.io/name=postiz \
  -o custom-columns='POD:.metadata.name,READY:.status.containerStatuses[0].ready,IMAGE:.spec.containers[0].image,DIGEST:.status.containerStatuses[0].imageID,EXIT:.metadata.deletionTimestamp'
kubectl --context "$ctx" -n "$ns" get endpointslices -l kubernetes.io/service-name=postiz
```

- 稳态 1 个 Pod，预留 1 个额外 Pod 的容量。`maxUnavailable=0`、`maxSurge=1`、`minReadySeconds=10`。替换 Pod 连续就绪 10 秒后旧 Pod 才退出。检查 Pod 条件的 `lastTransitionTime` 和旧 Pod 删除时间。任一就绪检查失败都会重新计时。
- Pod 仅设置 HTTP 就绪探针 `GET :5000/health-check`，初始延迟、超时和周期各 10 秒。nginx 转给后端，后端并行访问本 Pod 的 nginx 前端 `/` 和 API `/api/`，以及编排器 `/health/status`。每项最多等 8 秒，均不跟随跳转。前端可返回登录重定向，API 和编排器应返回 200。编排器实际查询本环境的 Temporal 命名空间。某项失败时暂停相关升级，保留可用旧 Pod，核对事件、启动日志、端点、服务解析和命名空间。下例仅读取状态码，不输出正文或跳转链接。

```sh
pod="${POSTIZ_POD:?从上表选择本次要核对的 Pod}"
kubectl --context "$ctx" -n "$ns" exec "$pod" -c postiz -- sh -ec '
  for url in http://127.0.0.1:5000/health-check http://127.0.0.1:5000/ http://127.0.0.1:5000/api/ "http://127.0.0.1:${ORCHESTRATOR_PORT:-3002}/health/status"; do
    curl --noproxy "*" -sS -o /dev/null -w "%{http_code}\n" "$url"
  done
  printf "namespace=%s divisor=%s excluded=%s\n" "${TEMPORAL_NAMESPACE:-default}" "${WORKER_CONCURRENCY_DIVIDER:-1}" "${EXCLUDE_QUEUE:-none}"
'
```

Jenkins 的镜像更新命令成功后流水线即结束。上述核验独立执行。正常滚动期间下一次构建可在前一任务结束后开始，新提交可以取代尚未就绪的版本。每次都要先通过自身的 Prisma 阶段。无需等待就绪、额外签字或设置滚动完成期限。

## 用不发帖的工作流核实消费

Worker 可能先于 HTTP 就绪开始领取。健康检查只证明能查询命名空间，不能证明各队列都有消费者。在重叠期和旧 Pod 退出后分别检查。用已获授权的 Temporal CLI 和指定环境的地址，先核实 `main` 上的工作流消费者，再按实际启用的队列逐一检查 Activity 消费者，包括 `main`、`x`、`reddit`、业务使用的其他平台以及 `email`、`email-bulk`。平台队列默认只处理 Activity。如历史工作流仍在平台队列中，先检查原有 `COMPAT_WORKFLOW_QUEUES` 和历史回放结果，保留对应的工作流消费者。

```sh
queue=reddit
temporal task-queue describe --address "$addr" --namespace default --task-queue main --task-queue-type workflow
temporal task-queue describe --address "$addr" --namespace default --task-queue "$queue" --task-queue-type activity
probe="queue-check-$ns-$queue-$(uuidgen)"
temporal workflow start --address "$addr" --namespace default \
  --workflow-id "$probe" --task-queue main --type workerQueueProbeWorkflow --input "\"$queue\""
temporal workflow describe --address "$addr" --namespace default --workflow-id "$probe"
```

只在参与本次检查的版本已支持该工作流时启动。记录探针 ID，按同一 ID 查看进度。已完成时可用 `temporal workflow result --address "$addr" --namespace default --workflow-id "$probe"` 核对返回的 `workflowId`、`queue`、`worker`（Pod 主机名）和 `attempt=1`。它只执行一次 `checkWorkerQueue`，不读取商户数据，不访问平台或网关。探针 Activity 五分钟后过期，不重试。这个时间只限制诊断任务，发布不等待它。轮询者列表可能暂留已退出进程，必须结合最近领取、积压、任务标识和实际返回的处理实例判断。

## 并发与退出

两个环境的单副本清单默认都不设置以下变量。配置放在编排器进程的运行环境，变更后通过受控替换使新进程读取，不需重新编译。变更前记录原值并核对每组的实际消费者。

| 运行时设置 | 每个 Worker 的 X / Reddit Activity 上限 |
| --- | --- |
| 均未设置 | 10 / 1 |
| `WORKER_CONCURRENCY_DIVIDER=2` | 5 / 1 |
| `WORKER_CONCURRENCY_DIVIDER=3` | 3 / 1，向下取整，最小为 1 |
| 仅第二组设 `EXCLUDE_QUEUE=reddit`，其余默认 | 第一组 10 / 1，第二组 X 上限 10，跳过 Reddit |

- 除数不会随副本数变化，常驻多组时按共享消费者数量规划。排除项按逗号分隔。一个 Deployment 的所有副本共享配置，需要不同排除项时分开配置 Worker 组。先确认接管组已消费，再从其他组排除。保留每个必需队列的消费者。
- 两个默认 Worker 在重叠期合计可能达到 X 20、Reddit 2，可能触发平台限流。核对每个进程的 Activity 起止时间、任务标识、同一期的原始 `workflowId` 与回执。不同任务并行本身不能证明重复发布。保留既有业务锁、超时和网关租约，不为队列另设 Redis 锁或共享计数。
- 终止信号经 PM2 到达编排器。旧实例关闭健康监听，停止领取，保留在途 Activity 依赖。SDK 给 Activity 20 秒完成，再请求取消。PM2 给编排器 30 秒，Pod 沿用 Kubernetes 默认退出宽限，不额外设置 preStop。超出预算时按原有 Temporal 超时、重试规则和回执核对接续情况，无法推断平台动作一定成功或失败。

## 发现队列停滞

1. 暂停受影响业务和后续升级。保留服务中的旧 Pod。核对目标环境、实际镜像、运行时除数、每组排除项和最近轮询。检查 `main`、目标队列、积压及 Activity 是否仅已调度，区分无消费者、槽位已满和平台限流。
2. 核对在途任务、网关领取和租约、延迟回执。按原始 `workflowId` 核对同一期，结果不明的保持「待核对」，禁止重新提交或另起工作流补发。
3. 修正排除项，恢复至少一个兼容的消费者。需回退时只手工恢复已验证兼容的主镜像和配置，不回退数据库，不在启动时同步，不清空 Redis。兼容性不明时停止回退，保留现场。首装失败保留卷和已初始化数据。
4. 重新确认各必需队列都有消费。用原探针 ID 核对尚未过期的诊断任务，过期后可发起新的无发帖探针。核对剩余实例在旧进程退出后仍能接续，复查原业务回执后再恢复工作。

## 本地复现

从 Postiz 仓库根目录使用候选版本依赖、Node 22 和 pnpm 运行。只使用空的专用本机 Temporal 开发服务器，不连接真实环境。下面的临时容器需预先缓存镜像。脚本使用实际编译的启动入口、Worker 注册、健康控制器和 Temporal SDK，模拟 Nest 业务模块、nginx、前端初始化和 PM2 的进程转发。指标取自无重试模拟 Activity 的起止时间，不能证明真实平台限流、集群路由或 PM2 二进制行为。

```sh
(
  set -eu
  pnpm --filter postiz-orchestrator run build
  pnpm test:replay --dist
  id=$(docker run --rm --pull=never -d -p 127.0.0.1::7233 --entrypoint temporal \
    temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1 \
    server start-dev --headless --ip 0.0.0.0 --namespace rolling-check)
  trap 'docker stop "$id" >/dev/null' EXIT
  export ROLLING_TEMPORAL=$(docker port "$id" 7233/tcp)
  node --test --test-concurrency=1 k8s/tests/rolling/*.test.cjs
)
```

另在 FBR 仓库用装有 PyYAML 的 Python 运行 `python3 tests/test_postiz_rolling.py -v`，离线核对两个环境的 HTTP 就绪配置。
