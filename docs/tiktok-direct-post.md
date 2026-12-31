# TikTok Direct Post 发布校验与上线核对

本次只修改 Connexup 使用 Content Posting API 的 `tiktok` 直发。详细交互和验收用例见[本轮实施方案](../.scratch/tiktok-direct-post-audit/spec.md)。依据为 [TikTok 内容分享指南第 1–5 条](https://developers.tiktok.com/docs/en/content-sharing-guidelines) 与[创作者信息接口](https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info)。

## 发布时怎样处理

| 条件 | 编辑器 | 服务端 |
| --- | --- | --- |
| 可见范围为空 | 按钮可点，拦截并弹一次警告，打开对应账号设置、聚焦下拉框并显示行内提示。选择后用户需重新提交 | 拒绝创建直发与排程，禁止补默认公开 |
| 账号禁用互动 | 初始三项全关，禁用项置灰。照片只有评论 | 当前权限与发布选项冲突时中止。照片不发送合拍、拼接参数 |
| 披露已开但未选类型 | 禁用发布，保留存草稿。提示选择自有品牌或第三方 | 拒绝空披露。第三方仅允许公开或互关好友 |
| 第三方品牌 | 自有品牌与第三方可同时选择，显示付费合作及两份协议。禁用不兼容的可见范围 | 禁止自动提高受众范围。关闭披露要清理两个标志 |
| 认证、配额或视频时长异常 | 显示具体原因并阻止提交 | 提交时核对账号和权限，工作流执行前再核对并检查真实媒体 |
| 已提交 | 按返回的帖子 ID 查询状态，展示已排程、排队或处理中、已发布、失败。可手动刷新或在日历中核对 | 沿用平台状态轮询。私密作品可能没有公开 URL |

本地草稿允许未选可见范围。上传到 TikTok 收件箱仍由用户在 TikTok 完成发布。TikTok Business 和浏览器渠道不走此套创作者查询。

## 发布准备

1. 分别验证 Web、API、工作流部署的版本。先在测试环境用有权限的账号核对枚举和时长，不向其他渠道发送测试内容。
2. 保持原有传输分支。Azure 视频沿用 URL 拉取，非 Azure 视频仍由服务端上传文件，图片沿用原路径。验证视频时长探测可读本地文件或远端元数据，核对远端 HEAD 与 Range 支持。
3. 按工作区复核既有待发、重复和草稿帖子，尤其是旧版预选公开、默认勾选评论或缺少明确选择记录的帖子。不批量改写，不将缺失值转为公开。对于需确认的记录，原账号持有人在新版编辑器中重新选择后再保存。
4. 回归立即发布、定时、复用草稿、复制、切换账号、照片与视频切换、双向品牌冲突、移动端、平台返回错误和延迟执行。用测试替身验证非法组合没有发出初始化请求。确认前只有编辑器保存和只读检查。
5. 本地验证和真实送审分开。部署后再核对正式域名、真实授权、私密测试发布和 TikTok 端结果。录制、剪辑与提审单独安排。

## 旧排程怎样处理

新版 Web 端只有用户选择可见范围后才会写入 `audience_for`，值为绑定的 TikTok 账号标识。公开 API 明确提交可见范围时由服务端写入该标识。既有未确认的任务不会自动补标识，执行前会被拦截。只修改草稿时间不触发发布。移动日历里的直发任务时，先在发布器复核新时间、受众和协议。

上线前，在目标工作区用只读查询核对可能受影响的记录。参数 `$1` 是工作区 ID。此查询假定已保存的设置是合法 JSON，不读取令牌或帖子正文。先由账号持有人确认，再在编辑器选择可见范围并保存。已经拿到 TikTok 发布 ID 的任务继续查询原任务状态，避免二次发布。

```sql
WITH candidates AS (
  SELECT p.id, p.state, p."publishDate", p."intervalInDays",
         COALESCE(NULLIF(i."internalId", ''), i.id) AS account,
         COALESCE(NULLIF(p.settings, ''), '{}')::jsonb AS options
    FROM "Post" p
    JOIN "Integration" i ON i.id = p."integrationId"
   WHERE p."organizationId" = $1
     AND i."providerIdentifier" = 'tiktok'
     AND p."parentPostId" IS NULL AND p."deletedAt" IS NULL
     AND i."deletedAt" IS NULL
     AND (p.state IN ('DRAFT', 'QUEUE') OR p."intervalInDays" > 0)
)
SELECT id, state, "publishDate", "intervalInDays"
  FROM candidates
 WHERE options->>'content_posting_method' IS DISTINCT FROM 'UPLOAD'
   AND (NULLIF(options->>'privacy_level', '') IS NULL
        OR options->>'audience_for' IS DISTINCT FROM account)
 ORDER BY "publishDate"
```

视频长度在浏览器读取媒体元数据，服务端按需读取 MP4 的电影头。无法读取或超限时不会调用 TikTok 发布初始化。媒体传输方式保持不变。前端、API 和工作流需要协调上线，避免旧版编辑器保存的排程缺少账号选择记录。
