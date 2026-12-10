# Facebook Page: AI Disclosure, Collaborators, and Location

Status: implemented
Updated: 2026-12-09

## Problem Statement

Postiz publishers want to set **AI Disclosure**, **Collaborators**, and **Location** on Facebook Page content, just as they can with the existing Instagram settings, without leaving the scheduling workflow to configure the platform by hand.

Facebook currently offers only a Post/Story choice. Text, link, and photo Feed posts already apply AI Disclosure after publishing. Ordinary videos publish through the video upload interface, and video and photo Stories use their own interfaces, but none of these video/Story paths support the requested options yet. The Facebook settings also have no collaborator or location selector.

Asking users to type a numeric Page ID with no help is unfriendly. Users need manual entry (the default) alongside name search, a manual-entry guide verified against real lookups, and a way to tell apart same-name regional Pages. Collaborators are other people's Facebook Pages, not only Pages managed by the current account.

Capabilities differ across content types and interfaces, and the official web references and official SDKs do not cover the same parameters. A write capability provided by the SDK must not be excluded merely because the web reference omits the parameter, and "no write entry found" must not be reported as "explicitly unsupported by the platform".

## Solution

Add Facebook Page publishing settings and the corresponding backend execution flows, with ordinary Video and Reel as separate, user-selected types. Collaborators and Location reuse Instagram's manual/search interaction, defaulting to manual entry, and the settings work across drafts, scheduling, and normal publishing.

The basis for each integration is the official documentation, tutorials, or the **corresponding write method** in an official SDK. The user has decided that combined paths built from official write-interface building blocks are also in scope, and that real Meta integration testing is not a delivery condition.

| Content type | AI Disclosure | Collaborators | Location |
| --- | --- | --- | --- |
| Text / link / single-photo / multi-photo Feed | Keep existing implementation | No write entry found; not in scope | New |
| Ordinary Video | New, based on the official newer SDK creation parameter | New, implemented as supported per user decision | New, combining associated-post lookup with a place update |
| Reel | New | New | New |
| Video Story | New | New, combining the Video invitation interface | New, based on the official SDK write parameter |
| Photo Story | New, combining the Story post ID with the post AI update | No write entry found; not in scope | New, combining source-Photo place / post place writes |

"Combining" describes the implementation scope; it does not mean the complete platform behavior has been verified in practice. "No write entry found" is not a claim that the platform forbids the capability.

Code acceptance is based on static checks and local simulated tests. A separate optional real-platform manual test guide is provided for the user to run; **whether it is run, and its real-platform results, do not affect code acceptance for this work**. Results may inform later adjustments or document platform limitations.

## User Stories

1. As a Postiz publisher, I want Facebook-specific publishing settings, so that I can configure content without leaving my scheduling workflow.
2. As a Postiz publisher, I want to choose ordinary Video and Reel separately, so that the publishing method follows my explicit choice.
3. As a Postiz publisher, I want my choice to remain explicit regardless of video dimensions or duration, so that the system does not silently change the publishing route.
4. As a Postiz publisher, I want existing text, link, and photo AI disclosure behavior preserved, so that this change does not redesign my current Feed workflow.
5. As a Postiz publisher, I want AI disclosure on ordinary videos, so that supported video creation requests include my declaration.
6. As a Postiz publisher, I want AI disclosure on Reels, so that the declaration is included in the Reel publishing flow.
7. As a Postiz publisher, I want AI disclosure on video Stories, so that the declaration travels with each applicable Story.
8. As a Postiz publisher, I want AI disclosure on photo Stories through the available official write interfaces, so that this content type is included in the implementation scope.
9. As a Postiz publisher, I want an unchecked AI option to remain unchecked, so that Postiz does not make a declaration I did not select.
10. As a Postiz publisher, I want to select other people's Facebook Pages as collaborators, so that collaboration is not restricted to Pages I manage.
11. As a Postiz publisher, I want collaborators on ordinary videos, so that the accepted Video invitation assumption is implemented.
12. As a Postiz publisher, I want collaborators on Reels, so that invitations are sent through the documented Reel collaboration flow.
13. As a Postiz publisher, I want collaborators on video Stories through the official Video invitation interface, so that this accepted combination is included.
14. As a Postiz publisher, I want invitations sent during publishing, so that I do not have to run a separate invitation action.
15. As a Postiz publisher, I want publishing to finish without waiting for invitation acceptance, so that another Page's response does not hold my scheduled job open.
16. As a Postiz publisher, I want the existing publishing experience rather than a new invitation-status dashboard, so that the feature behaves like other provider options.
17. As a Postiz publisher, I want manual Page ID entry to be the default, so that I can use an ID already supplied by a collaborator.
18. As a Postiz publisher, I want to switch from manual entry to Page-name search, so that I can find a collaborator without knowing its ID.
19. As a Postiz publisher, I want names, usernames or links to distinguish search results, so that I can choose the correct regional Page.
20. As a Postiz publisher, I want optional display names for manually entered IDs, so that selected Pages are recognizable within Postiz.
21. As a Postiz publisher, I want unnamed selections to display their IDs, so that omitting a display name does not prevent manual entry.
22. As a Postiz publisher, I want Page IDs preserved as strings, so that large numeric identifiers are not rounded.
23. As a Postiz publisher, I want nonnumeric Page IDs rejected before saving the selection, so that accidental URLs or usernames are caught locally.
24. As a Postiz publisher, I want to add and remove multiple collaborator selections, so that I can correct the intended audience before publishing.
25. As a Postiz publisher, I want duplicate collaborator IDs prevented, so that the same Page is not invited twice because of duplicate form entries.
26. As a Postiz publisher, I want cancelling an unfinished entry to leave saved selections intact, so that I do not lose completed work.
27. As a Postiz publisher, I want a real-example Page ID guide, so that I can repeat steps that were actually checked.
28. As a Postiz publisher, I want the guide to distinguish Page IDs from advertising Library IDs, so that I do not copy the wrong identifier.
29. As a Postiz publisher, I want the guide to distinguish finding a Page from confirming invitation eligibility, so that the interface does not claim verification that never occurred.
30. As a Postiz publisher, I want collaborator selection to work without a physical-address requirement, so that brand and creator Pages are not incorrectly filtered out.
31. As a Postiz publisher, I want locations on text, link, and photo Feed posts, so that these posts can carry a content location.
32. As a Postiz publisher, I want locations on ordinary videos through the associated-post write interface, so that ordinary Video is included.
33. As a Postiz publisher, I want locations on Reels, so that the documented publishing parameter is used.
34. As a Postiz publisher, I want locations on video Stories, so that the official SDK's Story location parameter is available.
35. As a Postiz publisher, I want locations on photo Stories through the accepted official-interface combination, so that the implementation includes this content type.
36. As a Postiz publisher, I want the location selector to resemble Instagram's selector, so that I do not learn an unrelated interaction.
37. As a Postiz publisher, I want location selection to distinguish a place from an arbitrary Page, so that collaborator and location requirements are not conflated.
38. As a Postiz publisher, I want unavailable public Page search to explain the access problem, so that I can use manual entry rather than assume the target Page does not exist.
39. As a Postiz publisher, I want manual labels to avoid automatic third-party metadata reads, so that manual entry does not silently acquire search-related requirements.
40. As a Postiz publisher, I want selections retained in drafts and scheduled posts, so that they are available when publishing actually runs.
41. As a Postiz publisher, I want hidden, inapplicable settings handled like existing provider settings when switching types, so that draft editing does not accidentally discard my selections.
42. As a Postiz publisher, I want mixed photo/video Stories to apply only the options intended for each media type, so that photo items are not accidentally sent through video-only invitation calls.
43. As an API client developer, I want the same Facebook settings supported through the public post interface, so that API-created posts match editor-created posts.
44. As an API client developer, I want consistent validation and setting round-trips, so that invalid booleans or lossy numeric IDs are rejected consistently.
45. As a Postiz publisher, I want descriptions and supported video titles retained, so that adding these capabilities does not lose existing content.
46. As a Postiz publisher, I want rejected options reported through the existing publishing error flow, so that Postiz does not silently drop the settings I selected.
47. As a Postiz publisher, I want already-created platform content preserved when a later step fails, so that retry handling does not upload the same content again.
48. As a Postiz publisher, I want uncertain invitation or publishing results handled without blind replay, so that transient failures do not create duplicate side effects.
49. As a maintainer, I want official SDK write parameters treated as first-party evidence, so that incomplete web references do not unnecessarily exclude functionality.
50. As a maintainer, I want interface versions and object IDs used correctly, so that new parameters are not sent to an unrelated endpoint or unsupported version.
51. As a maintainer, I want local contract and behavior tests to determine code acceptance, so that delivery does not depend on Meta credentials, quotas, or test accounts.
52. As the project owner, I want a separate optional real-platform test guide, so that I can check Meta behavior later without blocking code acceptance.
53. As the project owner, I want real observations distinguished from assumptions and simulated responses, so that later platform findings can be investigated accurately.
54. As a maintainer, I want this feature to reuse existing publishing and form interfaces without special historical migrations, so that the implementation stays focused on the requested capabilities.

## Implementation Decisions

### Modules and interfaces

1. Extend the existing Facebook publishing module, provider settings module, settings-validation module, and provider-function/search module. Keep Facebook-specific decisions inside these modules rather than duplicating endpoint selection across controllers, workers, and UI callers.
2. Reuse the existing `SocialProvider` publication lifecycle interface: initial submission, pending-status checks, and finalization. Keep the shared interface small; Facebook's upload, invitation, location, and disclosure steps belong in its implementation.
3. Reuse the controller → service → repository layering and existing settings persistence. No separate invitation-status product, status table, historical compatibility version, or historical-data migration is required. Prefer existing post settings and pending workflow data for selections and execution progress.
4. Preserve Post and Story behavior while explicitly distinguishing ordinary Video from Reel in the type selector and settings contract. Ordinary Video maps to `/videos`; Reel maps to `/video_reels`. Do not infer this choice from dimensions, duration, or selected options, and do not automatically migrate existing video publications to Reels.
5. Keep the existing `made_with_ai` setting. Add Facebook-specific collaborator selections and location selections using string IDs and display-only metadata. Collaborators are a deduplicated list of target Page IDs with optional display names; a location is one selected Page ID with a display name and optional address. Missing manual names display the ID.
6. Carry the same settings through normal editor submission, draft saving/editing, scheduling, the public post interface, and the existing provider settings surface. Validate JSON booleans and string ID contracts consistently. Do not pass UI labels, addresses, helper text, or search state as publishing parameters.
7. Use the Graph version corresponding to the cited SDK write contract. The new ordinary-video AI parameter has v27 SDK evidence and must not simply be appended to the current v25 request. Keep version choices scoped to the relevant Facebook flow rather than implicitly upgrading other providers. **Amended 2026-12-10 (project owner):** the Facebook integration now pins one Graph version, `v27.0`, for every Meta call it makes, and the Instagram providers and the Conversions API inherit it rather than staying on `v25.0`. The v25 and v27 references expose the same objects and edges this code uses (see `graph-api-25-to-27-impact.md`), so the shared constant is raised deliberately instead of keeping two contracts. This is an explicit, owner-approved deviation from the "scoped to the relevant Facebook flow" clause above.

### UI and Page selection

8. Reuse Instagram's manual/search interaction and existing form, translation, SWR, and fetch patterns. Both selectors default to manual entry, including reopening after a completed or cancelled entry.
9. Manual entry accepts a numeric string Page ID and optional display name, validates format, supports adding/applying and cancelling, and exposes remove controls for saved selections. It does not automatically look up third-party Page metadata.
10. Public Page search uses the selected Facebook channel's existing authenticated provider-function route and appropriate backend token source. Keep credentials server-side and scope cached results to the channel and query.
11. Collaborator search must not apply the location selector's physical-address filter. Location search should return place candidates with valid location data. Show identifying information sufficient to distinguish same-name Pages.
12. Keep search permission failures, request failures, and empty results distinguishable. An unavailable search must leave manual entry usable. Do not require the publisher to reconnect merely to solve missing App-level PPMA/PPCA approval.
13. Retain draft values through type switches according to existing form behavior, while only sending options applicable to the actual media item and publication type. Hide or explain inapplicable controls consistently; mixed Stories must not send photo IDs to video invitation endpoints.
14. Do not inherit Instagram's three-collaborator UI cap without a Facebook basis. Meta's documented ten invitations per Page per rolling 24 hours is a platform invitation quota, not a per-post count; platform quota errors use the normal error flow.
15. The manual collaborator guide uses the verified Meta Ad Library flow: choose All / All ads, search by Page display name, select the correct advertiser Page after checking username/region, and copy the numeric `view_all_page_id` value. It must distinguish this value from the ad card's Library ID.
16. Use the verified Coca-Cola United States example: `CocaColaUnitedStates`, associated Ad Library ID `820882001277849`. The guide may link to the recorded screenshots. Describe it as a verified identity/lookup example, not an invitation-eligibility test.
17. Preserve the official distinction for New Pages Experience: invitations require the appropriate delegate Page ID. The mapping from the example's Ad Library ID has not been confirmed; do not invent a conversion, claim that any numeric ID is eligible, or silently substitute profile IDs.

### Publishing contracts

18. Preserve the existing text/link/photo Feed AI behavior: publish first, then perform the existing AI update. Its bounded, logged best-effort failure behavior remains a deliberate existing exception.
19. Add Feed location through the supported `place` write parameter. Preserve existing link, photo attachment, description, title where applicable, and background behavior. Do not copy the background decoration's drop-and-republish fallback to the new options.
20. Ordinary Video creates through `/videos`, including the SDK-supported AI parameter when selected. After obtaining the video ID, use the official collaborators edge for the user-accepted ordinary-video assumption. Retain the created video ID and release URL before subsequent steps can fail.
21. For ordinary Video location, prefer reading the video's supported `post_id` field and updating `place` on the actual associated PagePost. Handle missing or ambiguous IDs as an existing-style publishing error; do not fabricate a compound ID. The distinct `location_source_id` parameter is not an undocumented alias for a visible place tag.
22. Reel publishing uses start/upload/processing/finalization through the dedicated Reel interface. Obtain and persist the video ID, send selected collaborator invitations before public finish where possible, and send AI/place at the documented publishing stage.
23. Video Story retains its upload/pending/finalize structure and adds the SDK-supported AI/place parameters at the appropriate publishing stage. Use its video ID with the official collaborators edge as the accepted combination, before public finish where possible.
24. Photo Story uses an unpublished Photo upload and the photo-story publishing interface. For location, use the source Photo's supported `place` write parameter; the associated PagePost `place` update is the other documented write-contract composition, not a reason to use an unsupported direct Photo update. For AI, use the Story's returned post ID with the PagePost AI write contract.
25. Keep video IDs, uploaded photo IDs, Story post IDs, PagePost IDs, publisher Page IDs, collaborator Page IDs, and place Page IDs distinct. The Photo node's unsupported direct Updating operation must not be used to implement AI/place.
26. Implement the included combinations based on their cited interface contracts and record their assumptions in developer-facing documentation. Do not remove them solely because there is no subtype-specific example, but do not claim that object suitability, inheritance, or final Facebook display has been verified.
27. Acceptance of an invitation request is sufficient for the publishing flow to proceed. Do not wait for the target Page to accept, continuously poll acceptance, or introduce a user-facing Pending/Accepted/Declined workflow.

### Progress and failure handling

28. Reuse pending-data progress and the existing mutation-intent/confirmation pattern. Separate independent external mutations into resumable steps, preserving the current video/post identity and which targets have been processed. Backend execution progress is not an invitation-status UI.
29. Account for transport-level retries as well as activity retries. Non-idempotent invitations and finish calls must not be blindly replayed after a lost response. Read back existing state when a supported query can establish the result; otherwise use the existing uncertain-result failure behavior rather than recreating content.
30. Before public publication, a clear parameter or invitation rejection normally fails the publication, as existing Instagram options do. Do not silently remove AI, collaborators, or location to publish through a different route.
31. Once the platform object has been created or published, preserve its ID/URL when later steps fail, using the existing published-result error pattern where appropriate. Never retry an invitation or location update by re-uploading the original content. Do not claim atomic rollback of invitations plus publication or exactly-once behavior across unrelated manual reruns.
32. Retain the existing workflow's authentication, timeout, media-processing, and error-notification conventions. Missing permissions, invalid identifiers, exhausted quota, unsupported content editing, and uncertain network results must not all be reclassified as the same "unsupported feature" conclusion.

### Permissions and delivery

33. The checked write contracts do not list a separate new AI/collaborator/place permission. Publishing still needs an appropriate Page token, `CREATE_CONTENT`, and the existing publishing scopes actually granted and approved.
34. Searching or reading third-party public Page metadata requires the relevant App-level PPMA or covering PPCA feature. App Review and Business Verification are external prerequisites; ordinary user reauthorization is not a substitute. Actual approval status and approval of the proposed use case are not presumed.
35. Manual entry must not quietly add a metadata lookup that requires these public-read features. A publisher may supply the ID and display label without enabling in-app public search.
36. Do not add special historical AI migrations or compatibility flags. Read the normal saved settings during publication; do not backfill already-published content.
37. Real Meta integration testing, test publishing, test invitations, App approval completion, or the user's optional test results are not code-acceptance gates. Supply the separate manual test document and accurately distinguish official contracts, implementation assumptions, simulated tests, and real observations.

## Testing Decisions

### Seams

1. **Primary seam: the existing Facebook publication lifecycle interface.** Exercise initial submission, pending checks, and finalization as the worker does. Replace only external platform HTTP behavior with the existing fake-platform adapter pattern. This is the highest existing seam that covers endpoint selection, object identity, sequencing, retries, and final outcomes without requiring Meta or a new testing framework.
2. **Small supplementary contract checks at existing entry seams:** use the established public-post HTTP harness for validation/settings round-trips, and the provider-settings form harness for user-visible interactions. These cover behavior that a provider lifecycle test cannot observe. Do not introduce an alternate production interface merely for tests.
3. **Workflow-focused tests only where orchestration behavior changes:** reuse the existing activity/workflow harness to establish that pending progress and already-created results survive the supported failure paths. Avoid duplicating the entire provider matrix at this level.

### What a good test proves

4. Test observable behavior: accepted/rejected inputs, persisted settings, outgoing Graph request contracts, whether publication/invitation side effects recur, visible form state, and the result exposed to existing callers. Do not assert private helper names, internal array layouts, arbitrary call counts unrelated to side-effect guarantees, or whole-module snapshots.
5. Use stateful fake Meta responses where necessary: model creation success followed by a lost response, processing delays, permission rejection, invalid IDs, explicit unsupported editing, and follow-up failure. A canned success response alone must not be called proof of platform capability.
6. Verify the capability matrix through the publication seam: existing Feed AI behavior, Feed place, ordinary Video AI/invites/associated-post place, Reel start-to-finish options, video Story AI/place/invites, and the accepted photo Story AI/place compositions.
7. Verify IDs and stages: invitations use the correct video ID and target Page string; video `post_id` is used for associated-post updates; a Photo ID is never substituted for a Story post ID; AI/place appear only on their intended endpoint and phase.
8. Verify explicit ordinary Video/Reel route selection and parameter-version alignment. Confirm that captions, supported titles, media references, and existing Feed/Story behavior are retained.
9. Verify lifecycle behavior: no waiting for acceptance, no new acceptance-state workflow, one target is not reinvited after recorded success, uncertain results do not cause blind publication replay, and post-publication failures do not restart the original upload.
10. Verify settings contracts through both editor and public input: optional selections, boolean validation, large numeric IDs kept as strings, invalid numeric JSON IDs rejected consistently with existing DTO conventions, deduplication, draft round-trips, and per-media applicability for mixed Stories.
11. Verify UI behavior: default manual mode, optional display label and ID fallback, numeric-format validation, add/remove/cancel, switching to search and back, distinct same-name results, channel-scoped searches, and retained values when controls become inapplicable.
12. Verify manual entry does not initiate a metadata request. Verify collaborator results are not filtered by address, location candidates use the place requirements, and denied/failed search leaves manual entry available without pretending the Page does not exist.
13. Treat the Page ID guide and its external links as documentation/UI content. The existing real lookup screenshots support the guide, not publication or invitation success.

### Prior art

14. The existing Azure/Meta/Google media suite already replaces platform fetches and exercises Facebook photos, videos, Story uploads, polling, and rejection behavior. Extend that style rather than creating a live Meta test suite.
15. The existing public publish-options suite uses a local Nest application and normal HTTP requests to check provider DTO validation and draft-setting persistence.
16. The existing Instagram location-settings and AI-settings suites render real settings through FormProvider and isolated SWR caches; they cover default/manual/search interactions and type switches.
17. Existing Instagram location tests demonstrate rejection without dropping selected options. Existing YouTube thumbnail tests and the published-result error mechanism demonstrate retaining a created platform object when a follow-up action fails.
18. Existing Facebook Story and Instagram publishing progress handling provide the prior art for mutation confirmation and avoiding duplicate public publication. Preserve their documented limits rather than asserting a stronger delivery guarantee.

### Code acceptance

19. Run focused Vitest suites for the changed contracts, UI, and lifecycle; run affected TypeScript checks and lint from the repository root using pnpm. Broaden tests only where changed shared modules or failures justify it.
20. Code acceptance requires the implementation to satisfy this spec and the local checks above. It does **not** require real Meta credentials, real Page publication, invitation acceptance, PPMA/PPCA approval, or completion/passing of the optional real-platform checklist.
21. Do not execute real Meta tests as part of this implementation task. Provide the user-facing manual test document separately. If the user later supplies real results, treat them as follow-up evidence; do not retroactively pretend local fake-platform tests established those outcomes.

## Out of Scope

- Automatic Reel/ordinary-Video classification or route selection from video attributes or selected options.
- A new general-purpose video probing/normalization pipeline solely for automatic classification.
- Historical data migrations, special compatibility flags, or retroactively modifying already-published content.
- A new collaborator invitation-status dashboard, acceptance notification system, ongoing acceptance polling, automatic acceptance, or invitation removal/rollback features.
- Substituting mentions, person tags, crossposting, sponsorship, or audience targeting for the agreed meanings of Collaborators and Location.
- Feed and photo Story collaborators while no corresponding official write entry has been identified. This is an implementation-scope decision, not a declaration that Meta forbids them globally.
- Direct Photo-node updates that the official contract does not support, guessed ID conversions, invented parameter aliases, or undocumented endpoint tricks.
- Redesigning the existing text/link/photo AI flow, Instagram's product behavior, the login model, storage architecture, or the general workflow framework.
- Obtaining Meta business verification/App Review approval or guaranteeing that a submitted search use case will be approved.
- Agent-run real Meta integration tests, real test posts, or real invitations. The separate manual guide is included, but executing it is optional user work and independent of code acceptance.

## Further Notes

- This spec uses the domain terms **AI Disclosure**, **Collaborators**, and **Location** from the repository [domain glossary](../../CONTEXT.md).
- The ordinary Video collaborator path is an explicit user-accepted assumption. The ordinary Video location, video Story collaborator, and photo Story AI/location combinations are deliberately included under the user's "official SDK or API support" rule; they are not claimed to have been proven against real Meta.
- The prototype has been exercised in Chrome for default manual mode, invalid IDs, adding a real-example identity, selecting a search fixture, and refresh reset. It is a review artifact with local data, not production publishing code.
- Real Page ID lookup was checked for Coca-Cola United States and Disneyland. In the additional Coca-Cola transparency-panel check, the visible panel did not show a Page ID, so the helper must not promise that route universally works.
- Current public-search approval, target Page eligibility, and the delegate-ID mapping remain factual limitations to document, not additional interview questions or real-testing gates.
- Supporting artifacts:
  - [Interaction prototype](prototype/index.html) and [run instructions](prototype/README.md)
  - [Optional real-platform manual testing](manual-platform-verification.md)
  - [Real Page ID lookup evidence](page-id-verification.md)
  - [Current code and test-pattern evidence](code-evidence.md)
  - [Official API/SDK, version, quota, and permission evidence](api-evidence.md)
  - [Audit of initially unconfirmed capability cells](unconfirmed-capabilities-audit.md)
  - [Other products' public documentation](other-platforms-evidence.md)
  - [Conversation decisions and superseded alternatives](map.md)
- Primary Meta references: [Reels publishing](https://developers.facebook.com/documentation/video-api/guides/reels-publishing/), [Stories publishing](https://developers.facebook.com/documentation/video-api/page-stories-api/), [Page Feed](https://developers.facebook.com/docs/graph-api/reference/page/feed/), [PagePost](https://developers.facebook.com/docs/graph-api/reference/page-post/), [Page search](https://developers.facebook.com/documentation/pages-api/search-pages/), and [official SDK](https://github.com/facebook/facebook-python-business-sdk/tree/27.0.0/facebook_business/adobjects).
