# 验证能同时保留定制与官方版本历史的合并方法

Type: task
Labels: wayfinder:task
Status: resolved
Assignee: Codex

## Question

在隔离的 Git 对象目录或临时仓库，以固定的三个版本做可复核试算。记录构造候选树和双亲关系的方法，以及如何从 main、v2.26.1 两端审计候选树。以 `git merge-tree --write-tree --name-only --no-messages --merge-base=v2.26.0 8ee3daf4 v2.26.1` 的 34 个冲突路径为起点，区分删除/修改、内容冲突和可自动合并却改变契约的入口；单列 pnpm 锁文件与直接依赖的验收依据。结果供后续实施选择合并方法，试算在临时目录完成。

## Answer

已在隔离克隆验证可行方案。以 v2.26.0 作内容比较基线，先把选定 main 的文件树投影到仅以上一官方版本为父的临时提交，与 v2.26.1 做三方合并。解冲突后的树直接以真实 main 为第一父、v2.26.1 为第二父建立候选。演示树通过了父序、双方祖先和全部单边路径的核对。正式候选须分别从 main 审阅升级增量、从 v2.26.1 审阅定制差异。复现命令、逐路径冲突清单和 pnpm 验收依据见[v2.26.1 合并试算记录](../assets/merge-basis.md)。

共有 33 个内容冲突、1 个修改／删除冲突，另有 57 个双方都改过的路径被 Git 自动合并。新分析图表需要承接既有浅色默认值；Instagram 双开关由[确定历史排期和两个 Instagram AI 输入字段的兼容方式](10-instagram-ai-compatibility.md)承接。Azure 的旧渲染配置在试算树上会失去旁白幻灯片选项，转交[决定 Azure 商户升级后如何生成旁白幻灯片](11-azure-narrated-slides.md)。
