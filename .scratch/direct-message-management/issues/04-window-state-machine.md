# 04: 窗口状态机精确规则（Meta 与 TikTok）

Type: research
Label: wayfinder:research
Status: resolved
Blocked by:

## Question

为数据模型与发送拦截定规格，逐平台从官方文档定清窗口的状态、起算点、续窗与配额语义：

1. Meta 标准窗：24 小时自哪些用户动作起算、会话级还是消息级；Click-to-Messenger/Click-to-Direct 广告窗「最长 7 天」的确切起算点（首条消息而非点击）；human_agent 标签 7 天的起算点、商家发送是否续窗、仅人工禁自动化的强制点；评论转私信（Private Replies）7 天与每评论 1 条同普通窗口的关系；
2. TikTok Business：三段限额完整语义——初始 48 小时最多 10 条、用户每次回复后 48 小时内不限、静默超 48 小时最多再发 3 条的计数口径（按会话？文本之外的消息类型是否计数？）、non-mutual follow 口径对互关会话是否另有规则、Comment-to-Message 的 direct_reply 条件清单；
3. 每种状态下本地需要保存哪些字段、事件（入站消息、引用关系、referral 来源、发送计数）如何驱动状态迁移，哪些状态官方无法观测只能本地推导（如广告窗起算）。

结论形态：两平台状态转移表＋本地字段建议＋官方 URL 与短引，供「会话与消息数据模型」「私信自动化语义」引用。

## Answer

2026-12-15 研究完成，结论见 [04-window-state-machine.md](../research/04-window-state-machine.md)：Meta 为按用户动作滑动的 24 小时时长窗（商家发送不续窗）、广告首条消息起最长 7 天（信号可缺失须保守锚定）、HUMAN_AGENT 锚用户最后消息/动作 7 天且自动化禁用、Private Replies 每评论 1 条且用户回复后才进普通窗；TikTok 为按会话计数的三段配额（初始 48h 最多 10 条、回复后 48h 不限量、静默后总计最多再 3 条，商家禁先发，direct_reply 五条件例外）。存疑重点：TikTok limits 页「不限量」与 Send 页「每消息再得 10 条」官方冲突，建议本地保守按每周期 10 条拦截、由「私信自动化语义」票定案；互关豁免、配额是否跨会话共享、direct_reply 是否占额、Meta 广告窗续窗规则等未明示项见研究文件清单。
