# 验证能同时保留定制与官方版本历史的合并方法

Type: task
Labels: wayfinder:task
Status: open

## Question

在隔离的 Git 对象目录或临时仓库，以固定的三个版本做可复核试算。记录构造候选树和双亲关系的方法，以及如何从 main、v2.26.1 两端审计候选树。以 `git merge-tree --write-tree --name-only --no-messages --merge-base=v2.26.0 8ee3daf4 v2.26.1` 的 34 个冲突路径为起点，区分删除/修改、内容冲突和可自动合并却改变契约的入口；单列 pnpm 锁文件与直接依赖的验收依据。结果供后续实施选择合并方法，试算在临时目录完成。
