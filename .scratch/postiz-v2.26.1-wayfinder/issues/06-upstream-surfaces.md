# 核对新增自动化、分析与可选服务的启用条件

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Codex (wayfinder-surfaces)

## Question

比对官方新增的 Facebook / Instagram 评论自动化、Webhook 接收模式和分析入口在当前菜单、商户权限与默认环境中的可见性。跟踪新入口、OAuth 权限、Temporal workflow 注册和构建时配置。记录默认配置、仅开 Webhook 及启用完整自动化时的实际差别，检查缺少可选服务时能否继续发帖以及商户看到的品牌、菜单和翻译。只把确有差异且涉及产品选择的情况带回地图。

## Answer

核对了官方 v2.26.0、选定 main 和官方 v2.26.1 三个 Git 对象。目标版默认隐藏自动化；仅开 Webhook 时接受有效回调并记住 STOP 退订；完整启用时才在渠道授权中加入可选 scope，允许按组织套餐、渠道实际权限和规则执行自动回复或私信。普通帖子无需附带自动化。分析入口在三版都存在，目标版增加服务端决定的渠道时间范围、指标分项和热门帖子。[运行配置、权限、工作流及菜单对照](../assets/upstream-surfaces.md)

候选提交要实际验证嵌入式商户从新页面重连沿用弹窗、成员与管理员得到各自的账单反馈、分析图表默认浅色及中英文菜单、无可选服务仍能上传和排程。本文记录了固定源码和隔离求值；候选编译、服务启动、前端和工作流均待实施阶段验证。三个产品取舍各自保留为独立票。[Azure 旁白幻灯片](11-azure-narrated-slides.md) · [编辑器导入 MOV](17-editor-video-import.md) · [首次付费归因](18-attribution-first-payment.md)
