# 09: Save usable generated media with its credit charge

**What to build:** Let a merchant generate an image or video, save it through the fork’s storage flow, and trace its charge to the saved media.

**Blocked by:** [01 Stage the v2.26.2 merge candidate](01-stage-merge-candidate.md)

**Status:** resolved

- [x] The image generation result exposes `output` and `creditId`. Decode the returned image bytes from the designer flow and open the saved asset. Verify prompt generation, MCP image generation and video generation each produce usable stored media in the requesting organization.
- [x] Verify the credit source where the entry point supplies one. The charge links to the saved media in the same organization, and a second save of the same credit preserves its first association. An attempt from another organization leaves the original credit intact.
- [x] Carry credit IDs through the Azure grant and confirmation steps. With a local storage substitute, verify that object keys and SAS behavior follow the existing upload contract and that confirmation links the intended media.
- [x] With Stripe disabled, generation still records usage. Check that ordinary uploads through both standard and Azure direct upload flows create zero credit charges.
- [x] Adapt existing media and credit test fixtures for the new result shape and association fields. Retain the existing checks for concurrency, refunds and organization isolation.

[Parent specification](../spec.md)

## Acceptance

Product commit `7018b91da4e6d06244b1abbdbbc1ce67126aaf4e` passed all 30 targeted cases on local PostgreSQL 17 and Chrome. All 30 passed again on the integration merge `b6415ae4fb86b22b728377994fa925ac0cc780ed`. The log includes actual SQL join results with charge IDs, stored media IDs, both organization IDs and asset paths. [Product log](../evidence/09/media-and-credits.log) · [Integration log](../evidence/09/merged-media-and-credits.log)

| Entry point | Observed result |
| --- | --- |
| Designer generation and multipart save | The response supplied a credit ID and a PNG data URL. Decoding returned the expected two RGB pixels. Another organization saved its own image but left the credit available to its owner. The owner's first save linked the design-editor charge. A second save received a different media ID and preserved the first link. |
| Prompt generation and MCP | Both stored readable PNGs. Each SQL join returned one one-credit image charge owned by the organization that owned the asset. Both entry points retained a NULL source. |
| Video generation | Read the saved MP4 and decoded one 16 × 16 blue frame with FFmpeg. PostgreSQL linked the same organization's one-credit video charge. |
| Designer Azure export | Chrome decoded the generation response, rendered it on a local canvas and invoked the designer's production save helper and upload hook. Both grant and confirm carried the deduplicated charge ID. The object key used the existing grant fields. The SAS was scoped to one blob, create-only over HTTPS, for two hours. The saved public URL returned the expected pixel bytes and SQL linked that media to the charge. |
| Metering and regressions | Stripe was disabled during the generation checks. Ordinary multipart and direct uploads each added zero charges. The existing concurrent Dashboard/MCP last-credit, failed-generation refund and organization isolation assertions passed. |

The generation providers, licensed designer canvas and remote blob service used local substitutes. Both the Nest upload routes and the MCP tool used production media and credit services with Prisma. The media-only test run used Node 22.22.3 and pnpm 9.15.0. The project declares Node 22.23.4 and pnpm 10.6.1.

To reproduce, set `AZURE_CONFIRM_TEST_DATABASE_URL` to a disposable local database initialized from this checkout's Prisma schema and `AZURE_UPLOAD_TEST_CHROMIUM` to a local Chrome executable. Install FFmpeg for the video frame check. Run from the repository root.

```sh
pnpm exec vitest run --maxWorkers=2 --reporter=verbose \
  tests/generated-media-credits.test.ts tests/designer-azure-credits.test.ts \
  tests/azure-generated-media.test.ts tests/azure-direct-upload.test.ts \
  tests/security-psa-v2261.test.ts
```

Both frontend and backend typechecks on the product revision still report staging errors in other tickets. The staged errors in the generated-media files cleared. Linting touched product files returned zero errors and two existing React hook warnings. [Frontend output](../evidence/09/typecheck-frontend.txt) · [Backend output](../evidence/09/typecheck-backend.txt) · [Scoped lint](../evidence/09/lint.txt)

The product revision passed 10/15 non-browser release cases, 2/2 browser cases and 15/15 previous security cases. Rows 1, 2, 3, 8 and 10 were open. After merging ticket 06 the branch passed 12/16 non-browser cases, 6/6 browser cases and 15/15 previous cases. Rows 1, 2, 3 and 8 remained open for channel authorization. [Product batch summary](../evidence/security/7018b91da4e6d06244b1abbdbbc1ce67126aaf4e/summary.txt) · [Merged batch summary](../evidence/security/b6415ae4fb86b22b728377994fa925ac0cc780ed/summary.txt)
