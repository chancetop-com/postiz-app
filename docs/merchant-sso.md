# Merchant 嵌入登录的配置与验收

适用于 DEV 与 UAT。下表是期望配置。集群连通性、实际父页面、入口日志策略和真实商户登录仍须在目标环境单独验收。

| 检查项 | DEV | UAT |
| --- | --- | --- |
| iframe 目标与 Postiz `FRONTEND_URL` | `https://postiz.connexup-dev.net` | `https://postiz.connexup-uat.net` |
| `NEXT_PUBLIC_BACKEND_URL` | `https://postiz.connexup-dev.net/api` | `https://postiz.connexup-uat.net/api` |
| `FRAME_ANCESTORS_EXTRA` | `https://merchant.connexup-dev.net` | `https://am.connexup-uat.net` |
| `NEXT_PUBLIC_SSO_PARENT_ORIGINS` | 空 | 空 |
| Pod 的 `SSO_NAMESPACE` | `dev` | `uat` |
| `SSO_SERVER_URL` | `https://auth-service/auth/code/redeem` | `https://auth-service/auth/code/redeem` |

独立部署须用 `FRONTEND_URL` 指定自己的 HTTP 或 HTTPS 前端来源，不设置 `SSO_NAMESPACE`，可配置自有 HTTPS 兑换地址和端口。前端来源缺失、格式错误或指向表中任一 FBR 主机时均停止。大小写、尾斜杠和端口不会改变主机归属。地址不得含用户名、密码、空白或片段。连接始终校验证书和主机名，拒绝重定向。使用表中任一 FBR 前端地址时不能省略命名空间，未知命名空间也会停止兑换。

## 构建和入口检查

1. DEV 在 Merchant 的 Social Content Hub 核对 `VITE_POSTIZ_SITE_HOST`。UAT 在 `https://am.connexup-uat.net` 核对 iframe 的目标。两者均应指向上表对应的 Postiz 前端，登录路径为 `/sso`。目标缺失、无法确认或不符时暂停，交由对应父站维护方核对。只记录来源和路径，勿复制查询参数。
2. 对照上表检查 FBR 的 `azure/<环境>/kube/resource/app/postiz/04-postiz.yml`。Pod 通过 Downward API 从 `metadata.namespace` 取得命名空间。检查 Postiz 页面响应的 CSP 仅允许 `'self'` 和表中列出的额外来源。跨环境嵌入应失败。UAT 的唯一外部父站是 AM Console。验证从 UAT Merchant 嵌入会被浏览器阻止。此配置不会给 AM Console 增加发码权限，也不改变既有 Social Media 服务。两个环境都忽略浏览器消息登录。
3. 单独核对同源 `/api/auth/sso` 的 CORS。允许嵌入的父页面没有跨源读取登录响应的权限。`/api/public/v1` 仍要求原有 API 密钥或有效 OAuth 授权。OAuth 回调地址和 Blob 上传来源另行核对。

## 发送登录码前的停止条件

- 确认同一命名空间的 `auth-service` 使用 HTTPS，端口映射为 `443 → 8443`。UAT 保留 HTTPS 就绪探针。DEV 的 `80 → 8080` 仅供原有其他客户端使用。Postiz 只对表中的完整地址发出一次 POST，拒绝其他地址、重定向和跨环境配置。
- **DEV 单独预检。** 在与 DEV Postiz 相同的网络和 Node.js 信任配置下，先对 `https://auth-service/health-check` 做不带登录码的 HTTPS 检查，保持证书和主机名校验。需确认链能验证至受信任根，证书对主机名 `auth-service` 有效，健康响应符合预期。任何一项失败或无法确认就停止 DEV 登录验收，先修复服务证书或受信任链。禁止沿用 UAT 例外、关闭进程校验或改用 HTTP。
- **UAT 的有限例外。** 仅当命名空间、前端地址和兑换地址均匹配 UAT 时，本次兑换使用独立的 HTTPS 连接，允许自签证书。传输仍加密，客户端无法凭证书链和主机名确认对端服务身份。连接不复用，OAuth、媒体和其他客户端继续使用原有信任设置。就绪探针成功无法证明真实兑换成功。
- **日志预检。** 从 Merchant、入口代理与网关到 Postiz、认证服务和遥测系统，逐层确认不记录原始请求行、查询参数、来源页和兑换请求体。Postiz 容器的 Nginx 访问日志只写路径，登录入口上游错误保留访问状态码并关闭可能带原始请求行的位置错误日志。`/sso` 转给 Next.js 前移除查询参数，浏览器仍能读取原始 URL。外层入口及第三方日志须单独确认，无法确认脱敏时停止真实验收。不要保存完整 URL、请求体、令牌、HAR 或含码截图。

## 验收商户工作区

1. 从上表对应父站验证嵌入。登录另用已授权的同环境测试发码流程验证。没有授权登录码时单独记录该项受阻。浏览器从 iframe 地址读取唯一的 `auth_code`，立即清理地址和本标签页旧身份，向同源 `/api/auth/sso` 提交一次。只记录环境、版本、结果和状态码。
2. 兑换需返回 2xx 及有效的 `merchant_id`、`merchant_name`。首次登录且没有既有绑定时可创建共享账户和工作区。已有账户须匹配商户标识且有效，必须只有一个有效的所属工作区，已有发布绑定也必须一致。受邀加入的其他工作区不能替代所属工作区。
3. 核对打开的日历、渠道归属均为目标商户。换商户后再次核对。过期或重复使用的登录码、无效响应、TLS 或网络故障、已有绑定冲突都应显示登录失败，不能进入上一个商户的会话。若结果与预期不同，暂停并记录脱敏后的失败阶段，不切换环境或协议。重试时从对应环境的授权入口重新进入。
