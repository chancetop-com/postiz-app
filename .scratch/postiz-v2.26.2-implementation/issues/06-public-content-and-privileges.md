# 06: Harden public content and privileged requests

**What to build:** Keep supported playback, Copilot requests and authorized administration working while enforcing the release’s content, redirect and role restrictions.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] Public MP4, MOV, M4V and WebM streams use a fixed video content type, disable MIME sniffing and send a content security policy. Verify full playback, partial ranges and an unsatisfiable range through local endpoints.
- [x] Copilot rejects non-JSON requests with HTTP 415 before body parsing and accepts a valid JSON request. Exercise both streaming and Copilot in a real local headless browser and retain the observations for the security matrix.
- [x] OAuth app redirects accept HTTP and HTTPS URLs and reject other schemes. The privileged operation requires the specified super administrator role and succeeds for an eligible account.
- [x] Post serialization escapes HTML attribute values and preserves the intended content for ordinary posts.
- [x] Resolve ws and all three overrides to a fixed patched version in the pnpm lockfile. Report the installed resolution from a frozen install and compare it with the trial resolution of `8.23.2`.

[Parent specification](../spec.md)

## Acceptance evidence

Product commit `baeae57b3c3cd08f78b05af8b10872cdf8ac925f` includes the security harness from integration commit `182103d07b5bc70893c93782841e9614d8775b68`. The runs used synthetic data, loopback HTTP listeners, Chrome 158.0.8127.108, pnpm 10.6.1 and Node 22.22.3. The dependency install reported the repository's Node 22.23.4 engine requirement.

| Matrix row | Observation |
| --- | --- |
| 4. Video stream | Chrome played separately encoded or remuxed MP4, QuickTime MOV, M4V and VP9 WebM fixtures through the production controller. Each reached its 0.5-second end at 32 × 24 pixels. All four full responses had status 200, `video/mp4`, `nosniff` and the sandbox policy. The range covering bytes 2–5 returned 206 and exactly four bytes. An out-of-bounds range returned 416 and the full size. [Browser log][browser] |
| 5. Copilot | The production bootstrap middleware returned 415 on a plain-text POST. Chrome preflighted the cross-origin JSON POST, which reached the local agent substitute exactly once and returned 201. [Browser log][browser] |
| 6. OAuth apps | Create and update DTOs and authorization of existing static apps accepted HTTPS and loopback HTTP, and rejected FTP. Upstream `e8e01dfa4` explicitly applies the consent-time check to `!app.dynamic`. Dynamic client registration retains its separate RFC 8252 private-scheme callback handling in `OAuthService.registerDynamicClient`. [Policy log][policy] |
| 7. Administration | The real guarded `GET /public/v1/users?name=Example` route returned 403 for platform super administrators with organization roles USER and ADMIN. The same request with SUPERADMIN returned 200 and the synthetic directory result. The fixture supplies a single active membership at the Prisma boundary and a local user directory. [Policy log][policy] |
| 9. WebSockets | The upstream tag's manifest declares a root dependency and two named overrides, for `engine.io-client` and `viem`. This implementation also pins `@copilotkit/runtime>ws@8` because that production package directly requests `^8.18.0`. Scoping the third override to its parent preserves legacy major-7 consumers and their peer requirements. The root and all three named consumers resolved to 8.23.2, equal to the trial. WalletConnect, Metro, React Native and Jayson resolved to 7.5.13. [Installed versions][ws] |
| 10. Post HTML | A link title round-tripped its comparison signs, quotes, ampersand and nonbreaking space. Visible text, a link query, strong formatting and a mention survived serialization. The formatted-title assertion in ticket 02 had failed on the staged candidate. The article and email regression suite also passed all 18 cases. [Policy log][policy] · [Article regression log][articles] |

From the repository root, `pnpm install --offline --frozen-lockfile --store-dir "$HOME/Library/pnpm/store"` exited 0, performed the frontend postinstall and generated Prisma Client 6.5.0 in this worktree. The task used the local package store and an empty optional-service configuration. [Frozen install log][frozen]

Running `bash tests/security/run-release.sh baeae57b3c3cd08f78b05af8b10872cdf8ac925f .scratch/postiz-v2.26.2-implementation/evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f` produced 6/6 browser checks, 15/15 legacy checks and 12/16 other release checks. The four remaining failures were the callback, state reuse, channel ownership and Connect Link issuance cases assigned to ticket 03. This intermediate run exited 1. [Run summary][summary] · [Legacy log][legacy] · [Release matrix](../security-acceptance-matrix.md)

[browser]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/browser.log
[policy]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/v2262.log
[ws]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/ws-resolution.log
[articles]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/article-regressions.log
[frozen]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/frozen-install.log
[summary]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/summary.txt
[legacy]: ../evidence/security/baeae57b3c3cd08f78b05af8b10872cdf8ac925f/legacy.log
