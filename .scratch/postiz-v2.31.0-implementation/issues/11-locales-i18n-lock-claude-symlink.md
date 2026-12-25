# 11: Merge 16 locale catalogs, recompute i18n.lock, and preserve CLAUDE.md symlink with updated GAdvisory rules

**What to build:** Ensure every localized copy key from both the merchant baseline and `refs/tags/v2.31.0` survives with valid lockfile checksums, and keep the repository's single-source agent-guidance symlink (`CLAUDE.md -> AGENTS.md`) while adopting upstream's four updated GAdvisory security-advisory rules.

**Blocked by:** 01: Archive ambiguous branch, stage three-way merge, and seed disposition ledger

**Status:** resolved

- [x] Merge all 15 content-conflicted locale translation catalogs plus auto-merged `ka_ge` as a strict key union retaining every custom translation key and adding all upstream keys, explicitly asserting both sides survive in `ka_ge` with zero duplicate or dropped keys.
- [x] Recompute `i18n.lock` cleanly from the merged locale directory (never hand-merging checksums) and pass the locale-union test suite.
- [x] Preserve the `CLAUDE.md -> AGENTS.md` symlink, delete any trial shadow conflict entry for `CLAUDE.md`, and replace the legacy 2 GAdvisory lines in `AGENTS.md` with upstream's 4 updated GAdvisory rules while preserving all other custom `AGENTS.md` content.
- [x] Mark all 18 owned `disposition-ledger.md` rows (16 locales, `i18n.lock`, and `CLAUDE.md`) from `temporary` to `resolved` with decision basis. Escalate any unexpected translation key deletion or guidance conflict to the user instead of deciding silently.

## Comments

- **实现提交**：`23b954a58dbb7f503eada9f2a35fe436b64a3ec1`（分支 `ticket/11-locales-i18n-lock-claude-symlink`，基于 `integration/postiz-v2.31.0@6f79feb071c2bdddfa36730f2796aa42e65199b7`）。
- **16 语言词条并集（无重叠/冲突/重复键）**：
  - 15 个 `UU` locale 保留 `M=658818611` 全部定制键并追加 `refs/tags/v2.31.0` 新增 40 键（`overlap=0`、`changedBoth=0`、上游删除 `0`；`en` 规避上游既有重复键 `label_company`）：`ar`(1696)、`bn`(1477)、`de`(1648)、`en`(1881)、`es`(1660)、`fr`(1660)、`he`(1660)、`it`(1660)、`ja`(1636)、`ko`(1636)、`pt`(1660)、`ru`(1672)、`tr`(1648)、`vi`(1636)、`zh`(1869)。
  - `ka_ge` 自动合并已逐项核验：`M=521` + `U=1`（`sign_in_failed_try_again`）= `522`，双边键完整且 `uniqueKeys: true` 通过。
- **`i18n.lock` 重算**：以已对 `B=2174aebd2` 验证 1150/1150 零偏差的 `object-hash` MD5 算法（`md5("string:" + value.length + ":" + value)`，UTF-16 `.length`）基于合并后 `en/translation.json` 全量重算 `ea62a503dab91e0107f1c8e1557d415b` 桶下全部 1881 键（补齐 689 定制键 + 40 上游键，修正陈旧 `facebook_made_with_ai` 与 `send_deletion_link_confirm` 哈希），保留历史 `4188a166aad2705b4f09401f924502ed`（`greeting`）桶。
- **`CLAUDE.md` 与 `AGENTS.md`**：核实 `CLAUDE.md` 为 `120000 -> AGENTS.md` 软链且工作区/索引均无 `CLAUDE.md~*` 影子文件；将 `AGENTS.md` 中旧 2 条 GAdvisory 规则原文替换为 `refs/tags/v2.31.0:CLAUDE.md` 更新的 4 条规则，其余定制内容未动。
- **验证（TDD red → green；未在 `ticket-11` 执行 `pnpm install`，避免与并行票 `02` 冲突）**：
  - 扩展 `tests/i18n-locales-union.test.ts`（新增 40 键、`ka_ge` 双边键与 `i18n.lock` 校验）。
  - Slice 1（纯 Node + 只读 `NODE_PATH` 加载 `yaml`）：red `1 pass / 15 fail` → green `16 pass / 0 fail`。
  - Slice 2（纯 Node + 只读 `yaml`/`object-hash`）：red `missing=729, mismatch=1` → green `1881/1881 missing=0 extra=0 mismatch=0`。
  - Slice 3：软链/无影子/4 条 GAdvisory 逐字比对通过。
  - 注：`vitest` 正式运行留待票 `12`（Gate 1 完整 `node_modules` 环境）随全量单测执行；本工作区 `ticket-11` 未建 `node_modules` 软链、未跑 `pnpm run build`。
- **台账收口**：`disposition-ledger.md` 归属本票的 18 行（`#23`、`#40`–`#54`、`#55`、`#87`）已全部从 `temporary` 更新为 `resolved`（`D14`/`D15` 含票 `12`，维持 `open`）。
- **提示供后续票注意（未擅自改动语义/译文）**：
  1. `video_made_with_ai` 在 14 个非 `en`/`zh` locale 中已于 `06b8e857d`（`v2.26.4` 前）移除且 `B..U` 未触及，保持 `M` 现状。
  2. 上游 `send_deletion_link_confirm` 在 15 个完整 locale 文案中仍写「24 小时」，而票 `04` 已将删除链接 TTL 收紧为 20 分钟并在 UI 隐藏「Send Deletion Link」按钮（`impersonate.tsx:601`）；本次机械合并原样保留上游译文，供票 `04` / 未来开放该按钮前跟进同步多语言文案。
