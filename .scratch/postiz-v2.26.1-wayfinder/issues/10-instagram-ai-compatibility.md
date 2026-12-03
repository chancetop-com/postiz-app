# 确定历史排期和两个 Instagram AI 输入字段的兼容方式

Type: grilling
Labels: wayfinder:grilling
Status: open
Blocked by: 01

## Question

当前 Postiz 的旧草稿、排期和公共 API 使用 `is_ai_generated`。上游表单、DTO 与工具使用 `made_with_ai`。如何在保留普通帖已有标记的同时，兼容两个名称？若同一请求带上两个值且相反，应该返回校验错误还是赋予其中一个明确优先级？

另一个实际输入是升级前已排期的 Story。旧编辑器允许普通帖先勾选 AI 再切成 Story，切换后仍保存勾选值，旧发布器会忽略它。需要和用户单独确定这批尚未发布的历史记录应怎样解释。[原有表单测试](../../../tests/instagram-ai-settings.test.tsx) · [原有发布用例](../../../tests/instagram-ai-disclosure.test.ts) · [公共 API 字段契约](../../../tests/publish-options-public-api.test.ts)
