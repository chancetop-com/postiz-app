# 盘点冻结基线定制功能与代码落点

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: research-subagent-02
Blocked by:

## Question

在冻结基线 `refs/heads/main@65881861134bee5c27fa083ca3d5f7e568f67709` 上建立完整可核对的定制功能清单，确保后续合并裁决不漏掉任何商户可见或运行契约行为。四路一手源互证：

1. 上一轮定制盘点（见 [v2.26.4 定制盘点](../../postiz-v2.26.4-wayfinder/assets/02-custom-feature-inventory.md) 的 40 项）与 `efbd81489` 合入 `v2.26.4` 时的定制适配及 `docs/preservation-contract.md`。
2. `efbd81489` 之后的 4 个定制提交：`bf1bcd623`（协作导航标签与下拉控件箭头）、`7a9086891`（渠道连接回执居中与换行）、`1af0ed203`（私信管理与协作预览）、`658818611`（社交评论与提及管理）。
3. `git diff --name-only refs/tags/v2.26.4..refs/heads/main` 中非 `.scratch/` 证据资产的产品代码与构建/文档路径。
4. `GLOSSARY.md`（取代原 `CONTEXT.md`）与跨仓库术语 `/Users/chancetio/Desktop/Web/social-media-home/GLOSSARY.md` 中的全部业务术语。

产出逐行表格：定制行为 → 当前 `HEAD` 代码入口（文件/符号，核实存在）→ 是否与 `refs/tags/v2.26.4..refs/tags/v2.31.0` 的 145 个路径重叠 → 现有测试/验收文档路径（含 `docs/social-comment-acceptance.md` 与 `.scratch/local-ui-mock/`）→ 有意设计证据等级（无一手证据者标「待裁决」，不得猜）。

## Answer

已完成四路一手源互证盘点（`refs/heads/main@658818611` vs `refs/tags/v2.26.4..refs/tags/v2.31.0` 的 145 路径，精确路径级重叠 **89/145**，已逐路径对账无遗漏）：共 **81 行**（`A` 20 + `B` 3 + `C` 17 + `D` 16 `v2.26.4` 适配 + `E` 25 后续四提交，含 `bf1bcd623` 1 项、`7a9086891` 1 项、`1af0ed203` 私信/协作精修 12 项、`658818611` 社交评论与提及 11 项）；其中 **有意 78 行**、**待裁决 3 行**（`C14` Copilot/MCP 工具逐项适配、`C16` 残余 provider 编辑器/预览集合、`D16` `efbd81489` 中未入旧台账的 `instagram.audio.tsx` 与 `r2.uploader.ts` HMAC）。`postiz-app/GLOSSARY.md` 全部 **24** 个术语与 `social-media-home/GLOSSARY.md` 全部 **12** 个跨仓术语均已映射。重要勘误与发现：`Messenger 聊天入口` 一期有意不读写主页入口配置仅消费入站 Postback，`私信自动化` 一期有意不实现；`1af0ed203` 删除了 `tests/platform-icon-web.test.tsx` 且无替代单测（代码分支仍存活）；`docs/social-comment-sync.openapi.yaml` 为未部署预留草案；另有 5 处旧盘点符号/路径勘误已就地修正。详见 [02 定制盘点](../assets/02-custom-feature-inventory.md)。
