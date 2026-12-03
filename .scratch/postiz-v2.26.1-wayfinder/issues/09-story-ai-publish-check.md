# 验证 Instagram 图片和视频 Story 发布后的 AI 标签

Type: task
Labels: wayfinder:task
Status: open

## Question

经授权在测试账号发布时，Facebook Login 和 Instagram Login 各自创建的图片、视频 Story 能否保留用户明确勾选的 AI 标记，观看者能否看到它？开关和传参已由[确定 Instagram Story 是否显示并发送 AI 标记](01-instagram-ai.md)决定，本票记录平台实测结果。

Meta 的发布指南允许两种登录方式创建媒体容器时传入 `is_ai_generated=true`，参数表明确排除轮播子项。图片、视频 Story 也通过同一接口创建，使用 `media_type=STORIES`。官方给出的两种 Story 请求示例均未演示 AI 参数，因此文档支持尝试，仍缺逐类型的实际发布结果。[发布指南](https://developers.facebook.com/documentation/instagram-platform/content-publishing) · [创建媒体容器](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) · [AI 标记发布说明](https://developers.facebook.com/documentation/instagram-platform/changelog)

官方 Postiz v2.26.1 的表单允许在 Story 上勾选 `made_with_ai`。创建图片或视频 Story 时，公共发布逻辑将它转换为 `is_ai_generated=true`。仓库之前的调研也把平台实际展示列为待验项。[固定版本的发布实现](https://github.com/gitroomhq/postiz-app/blob/12e34e52bc0dde0bbdcc0f352c06ed6bee49f137/libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts#L819-L912) · [此前的媒体类型矩阵](../../publish-options-ig-tiktok/research/03-ai-disclosure-matrix.md)

作为发布服务商，Upload-Post 明确把 Instagram 图片和视频 Story 都列在支持范围，并说明媒体发布后能从 Meta 读取该标记，展示位置可能在账号名下或菜单中。Publora 也把 Story 列入其 AI 声明支持范围。两者是服务商对各自产品行为的说明。此次核查未取得能对应到某条实际已发布 Story 的 Meta 响应。[Upload-Post 的 AI 声明指南](https://docs.upload-post.com/guides/ai-content-labeling) · [Publora 的 Instagram 接口说明](https://docs.publora.com/platforms/instagram)

对每种登录方式与媒体类型，分别记录发布结果、已发布媒体的 `is_ai_generated` 读回值，以及观看者在 Instagram 客户端看到的 AI 信息。使用未设置该参数的同类素材作对照，区分主动声明与平台自动标记。Meta 支持通过已发布媒体 ID 读取该字段。[IG Media 字段说明](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media)
