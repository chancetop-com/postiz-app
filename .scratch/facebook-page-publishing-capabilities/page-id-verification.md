# 共同作者 Page ID 手填指引：真实例子核验

日期：2026-12-09。目标是找到其他人的公共 Facebook Page ID，不要求管理对方 Page。

## 已实际走通的浏览器流程

用户明确允许使用其 Chrome。通过 Orca Computer Use 在 Chrome 新建的广告库标签页中完成，未读取 cookies、浏览器资料或 token，未发帖或发送邀请。

1. 打开 `https://www.facebook.com/ads/library/`。
2. 国家选 `All`，广告类别选 `All ads`。
3. 在 `Search by keyword or advertiser` 输入 Page 显示名称。
4. 选择下拉列表 **Advertisers** 区的目标 Page，核对 Facebook 用户名和地区；不要选择 `Search this exact phrase`。
5. 地址栏出现 `search_type=page` 和 `view_all_page_id=<数字>`，取后者的纯数字值。
6. 不要复制广告卡片上的 `Library ID`；那是广告 ID。

## 真实例子 A：Coca-Cola（美国品牌 Page）

- 输入：`Coca-Cola`。
- 下拉结果出现多个同名地区 Page。
- 实际选择行：`Coca-Cola`，`@CocaColaUnitedStates`，`Food & Beverage United States`。
- 选择后，页面标题区显示 `Coca-Cola`。
- 实际地址栏：

```text
https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&is_targeted_country=false&media_type=all&search_type=page&sort_data[direction]=desc&sort_data[mode]=total_impressions&view_all_page_id=820882001277849
```

- 找到的 Page ID：**`820882001277849`**。
- 目标主页：<https://www.facebook.com/CocaColaUnitedStates/>
- 验证细节：直接搜索完整用户名 `CocaColaUnitedStates` 未出现目标建议，改用显示名称 `Coca-Cola` 后成功；因此指引应要求按名称搜索并用用户名辨认，而不是保证搜索用户名有效。
- UI 证据：搜索下拉的 Chrome accessibility tree 显示上述名称／用户名／地区；选择后读取地址栏得到该 ID，等待页面标题 `Coca-Cola` 确认页面加载完成。

独立交叉验证：匿名读取 [Meta Page Plugin](https://www.facebook.com/plugins/page.php?href=https%3A%2F%2Fwww.facebook.com%2FCocaColaUnitedStates%2F&tabs=&width=500&height=130&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false)，HTTP 200，同一响应含：

```json
"pageName":"Coca-Cola","pageURL":"https:\/\/www.facebook.com\/820882001277849?ref=embed_page"
```

## 真实例子 B：Disneyland

- 输入：`Disneyland`。
- 实际选择：`Disneyland`，Facebook 用户名 `@Disneyland`，`Amusement & Theme Park`。
- 选择后地址栏：

```text
https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&is_targeted_country=false&media_type=all&search_type=page&sort_data[direction]=desc&sort_data[mode]=total_impressions&view_all_page_id=11081890741
```

- 找到的 Page ID：**`11081890741`**。
- 目标主页：<https://www.facebook.com/Disneyland/>
- 已实际完成 All / All ads → 搜索 → 选中 Page → 读取 URL，并确认结果页面标题为 Disneyland。

独立交叉验证：匿名读取 [Meta Page Plugin](https://www.facebook.com/plugins/page.php?href=https%3A%2F%2Fwww.facebook.com%2FDisneyland%2F&tabs=&width=500&height=130&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false)，HTTP 200，响应含：

```html
title="Disneyland" href="https://www.facebook.com/11081890741?ref=embed_page" target="_blank">Disneyland</a>
```

## 已验证与未验证的边界

- 已验证：上述两个真实 Page 的名称与广告库 Page ID 对应；用户可执行的搜索／选择／复制 URL 参数流程。
- 未验证：对这些真实品牌发共同作者邀请、其接受资格，以及用这些 ID 进行真实 Location 发布。
- [Reels 官方教程](https://developers.facebook.com/documentation/video-api/guides/reels-publishing.md) 明确要求：`The ID for the collaborator's Facebook Page (for New Page Experience, use the delegate Page ID)`。定向检索后，仍未取得 delegate 与广告库 ID 的官方映射或转换依据，不能把“找到真实 Page ID”写成“已实测邀请成功”，也不能反向断言广告库 ID 无效。
- 公开页面可能出现其他标识：本次公开元数据中 Disneyland 另有 `fb://profile/100064316636350`，Coca-Cola 另有 `fb://profile/100064359142431`。不能让用户随便复制网页中任何数字 ID。
- 没有证明所有从未投过广告的 Page 都一定能在广告库搜索建议中出现。搜索不到时应保留“让对方提供 Page ID”的路径，而不是宣称不存在该 Page。
- 共同作者 Page 不要求实体地址；Location 的有效地点要求不可套用到共同作者。

## 官方帮助依据

- [About the Meta Ad Library](https://www.facebook.com/business/help/2405092116183307?id=10203230310198648)：任何人可查看／搜索，可搜索词、名称或 Page。
- [搜索广告库](https://www.facebook.com/help/web/259468828226154)：选择国家和 All ads。
- [Find your Facebook Page ID](https://www.facebook.com/business/help/2814101678867149)：官方另提供 Page 的 `Transparency and privacy policy` → `Page information` 路径；实际情况见下节，不能保证每个访问者都能看到 ID。

## 额外浏览器检查：透明度入口未在此例显示 ID

实际打开 `CocaColaUnitedStates` 后，当前浏览器被重定向到 `facebook.com/Coca-Cola/?brand_redir=820882001277849#`。点击顶部 Coca-Cola 名称 → `Transparency and privacy policy`，成功打开 `Page transparency` 弹窗。

该弹窗的可见截图及完整 accessibility tree 有 `Page information for Coca-Cola`、组织、历史、管理国家等信息，**没有 Page ID 字段**。不能把官方帮助中的入口直接写成在本次真实例子中一定可复制 ID 的步骤，也不能因品牌重定向断言原美国 Page 的透明度状态相同。

## ID 字段本身也不能当成邀请兼容证明

补充匿名 Page Plugin 交叉核验发现：

```json
"pageID":"100064359142431",
"pageName":"Coca-Cola",
"pageURL":"https:\/\/www.facebook.com\/820882001277849?ref=embed_page"
```

同一官方公开响应关联了两个 ID。没有官方映射说明时，不能单凭字段名猜测哪个是 delegate ID。原型将展示经过验证的公共查找方法，同时明确“邀请适用性未实测”，不发送真实邀请。
