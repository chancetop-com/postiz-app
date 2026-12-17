# 07: 媒体与附件契约（各平台收发能力细则）

Type: research
Label: wayfinder:research
Status: resolved
Blocked by:

## Question

把修订版对比表的媒体结论细化到可开发规格的颗粒度（官方一手文档）：

1. 逐平台×方向（发/收）确认类型与限制：文本长度（Meta 2000 字符／TikTok 上限）、图片/视频/音频/文件、GIF/贴纸/表情、模板卡（Meta Generic/Button/Product 等；TikTok QA_BUTTON_CARD、QA_LINK_CARD、SHARE_POST 分享帖子）；
2. 发送路径：Meta 的 URL 附件与 Attachment Upload 两种方式的格式、体积上限；TikTok 图片的 media/upload 端点与「双方国家均支持图片附件」的能力检查（capabilities 端点）语义；视频/音频发送在 TikTok 确认无端点后的界面禁用策略；
3. 接收路径：入站媒体的表示（URL 有效期、需调用 download 端点下载的情形，如 TikTok 图片/视频消息）、Postiz 侧是否转存到自有媒体存储，格式与体积风险；
4. 官方未明示项单列清单（例如 Meta 图片消息归入哪个限流桶、TikTok 各 message_type 的细则），不以推测填空。

结论形态：平台×方向矩阵（类型、限制、发送路径、接收路径）＋官方 URL 与短引。

## Answer

2026-12-15 研究完成，结论见 [07-media-attachment-contract.md](../research/07-media-attachment-contract.md)：Meta 文本≤2000 字符，图片/GIF/视频/音频/文件/贴纸/多类模板可发可收（图片 URL≤8MB、其余≤25MB，三条发送路径）；TikTok 文本≤6000 字符，仅图片（JPG/PNG≤3MB、先上 media_id）与分享帖、QA 模板可发，视频/音频/文件发送无端点、界面须禁用。TikTok 图片收发是条件能力，须按会话查 `IMAGE_SEND`；入站图片/视频只给 media_id，须在 24 小时内换 download_url 落盘转自有存储；两平台临时 ID/URL 均会过期，不可作永久引用。Unconfirmed 共 12 项（Meta 图片等限流归桶、入站 URL 有效期等官方未明示）单列不推测。
