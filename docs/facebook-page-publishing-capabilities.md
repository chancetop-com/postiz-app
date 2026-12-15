# Facebook Page publishing capabilities: AI Disclosure, Collaborators, and Location

This document records what the Facebook Page publisher implements for **AI Disclosure**,
**Collaborators**, and **Location**, and the basis for each capability. It separates
documented platform contracts from implementation combinations and accepted assumptions, and
records what has not been verified against real Meta. It is developer-facing documentation; it
is not a claim that the feature has been exercised against Meta.

The optional real-platform checks live in
[`manual-platform-verification.md`](../.scratch/facebook-page-publishing-capabilities/manual-platform-verification.md).
Running that guide is optional and independent of code acceptance.

## Publication types

The editor offers four explicit types, in this order: **Post**, **Video**, **Reel**, **Story**.
The choice is the user's; the provider does not infer Video versus Reel from duration, dimensions,
or selected options. Ordinary Video publishes through `POST /{page-id}/videos`; Reel publishes
through the dedicated `POST /{page-id}/video_reels` interface. A Story publishes each attached
media item as a separate Story.

**Post** covers text, link, single-photo, and multi-photo Feed content.
**Story** covers photo items, video items, and mixed items.

## Capability matrix and basis

Each cell states its basis as one of:

- **Documented contract** — an official endpoint/reference page or tutorial lists the parameter
 for that publishing path.
- **Official SDK write parameter** — the corresponding write method in an official Meta SDK
 (Python/PHP/Java) lists and transmits the parameter, but the web reference for that path does
 not list it.
- **Accepted combination / assumption** — built from documented write building blocks or an
 explicit project-owner decision. Object suitability, inheritance, and final Facebook display
 are not proven.

| Content type | AI Disclosure | Collaborators | Location |
| --- | --- | --- | --- |
| **Post** (text, link, single-photo, multi-photo Feed) | **Documented contract.** Publish the post, then update the PagePost `is_ai_generated` (v27). Existing best-effort behavior is preserved. | Not implemented. No write entry was found for Feed or Photo; this is an implementation-scope decision, not a claim that Meta forbids it. | **Documented contract.** `place` on the Feed create request. |
| **Video** (ordinary) | **Shipped flow.** After video processing finishes, apply the AI flag to the linked Page post. Label display still requires live verification. | **Accepted assumption.** The documented Video `collaborators` edge is applied to an ordinary Video upload. Meta's business guidance describes this edge for Reels; the ordinary-Video case was accepted by the project owner. | **Accepted combination.** Read the Video's documented `post_id`, then update the associated PagePost's documented `place`. Not verified for every video subtype or for final display. |
| **Reel** | **Documented contract.** `is_ai_generated` on the `video_reels` finish. | **Documented contract.** `POST /{video-id}/collaborators` from the Reels collaborators flow. | **Documented contract.** `place` on the `video_reels` finish. |
| **Story — video item** | **Official SDK write parameter.** `is_ai_generated` on the `video_stories` finish (v27 SDK). | **Accepted combination.** The Video `collaborators` edge is applied to the Story item's video ID. Suitability for Story-produced video IDs and the resulting collaboration are not proven. | **Official SDK write parameter.** `place` on the `video_stories` finish. The tutorial does not describe the location, and the reference page was unavailable during research. |
| **Story — photo item** | **Accepted combination.** Use the `post_id` returned by `/photo_stories` with the documented PagePost AI update (v27). Story-post editability is not proven. | Not implemented. No write entry was found for Photo/PagePost/photo Stories; scope decision only. | **Accepted combination.** `place` on the unpublished Photo upload (`POST /photos`, `published:false`). Whether the Story inherits or displays the source Photo location is not proven. |

The explicit accepted assumptions are therefore:

1. Ordinary Video **Collaborators**.
2. Ordinary Video **Location** via `post_id` → PagePost `place`.
3. Video Story **Collaborators**.
4. Photo Story **AI Disclosure** and **Location**.

## Shipped flows and version scoping

All Meta calls use one Graph version: `META_GRAPH_API_VERSION = v27.0`. It is shared by
Facebook, Instagram (Facebook Login), Instagram Standalone, and the Conversions API. The v25 and
v27 references expose the same objects and edges these providers use. v27 is required for the
PagePost AI-disclosure edit. The video Story flow uses SDK parameters for AI disclosure
and location. The ordinary video flow uses the Page post edit described below.
One version therefore avoids mixing
contracts inside a single post. The reasoning and per-endpoint evidence are in
[`graph-api-25-to-27-impact.md`](../.scratch/facebook-page-publishing-capabilities/graph-api-25-to-27-impact.md).

### Post

- Photo media is uploaded unpublished through `POST /v27.0/{page-id}/photos` with
 `published:false`; the post is then created through `POST /v27.0/{page-id}/feed` with
 `message`, optional `link`, `attached_media`, and `place` (when Location is selected).
 Text-only backgrounds use `text_format_preset_id` only when no media is present and the
 message is within the background limit.
- **AI Disclosure:** after the post exists, `POST /v27.0/{post-id}` with
 `{ "is_ai_generated": true }`. This is the existing best-effort behavior: a 30-second deadline,
 failures logged, and the publication still succeeds. It is a deliberate exception, not the
 pattern used for the other content types.
- **Location:** `place` is sent on the Feed create request.
- **Collaborators:** no control is rendered and no invitation call runs.

### Video (ordinary)

- Create the video with `POST /v27.0/{page-id}/videos` using `file_url`, `description`,
 optional `title` and `published:true`.
- The video is public as soon as that create call succeeds. The returned video ID and release
 URL are persisted before any follow-up step, and the media is never uploaded again.
- When AI disclosure is selected, wait up to seven minutes for processing, then edit
 the linked Page post. This also covers a feed post whose first attachment is a video.
 On timeout, processing error or edit failure, record a warning and continue with
 the remaining steps. Never send the video again.
- **Collaborators:** after creation, one target at a time, `POST /v27.0/{video-id}/collaborators`
 with `target_id`. The invitation request is sent without a preceding read, so an unavailable
 collaborator edge cannot block a target that was never invited. Only after that request fails is
 `GET /v27.0/{video-id}/collaborators?fields=id,invite_status` read back: a recorded invitation
 (`Pending`, `Accepted` or `Declined`) means it is not repeated, and an unreadable state stops the
 post rather than risking a duplicate. A plain Post never sends collaborators.
- **Location:** `GET /v27.0/{video-id}?fields=post_id`, then `POST /v27.0/{post-id}` with
 `{"place":"<page-id>"}`. A missing or ambiguous `post_id` is a publishing error; the provider
 does not fabricate a compound ID and does not use `location_source_id` as an alias.
- A collaborator or location failure surfaces the published-result error and preserves
 the video ID and URL. AI disclosure failures only produce a warning.

### Reel

- Requires exactly one video. Start `POST /v27.0/{page-id}/video_reels?upload_phase=start`
 and persist the returned video ID, upload URL and media URL immediately; the bytes are sent in
 the next step (same session, so a retry re-uploads into it rather than starting a second Reel),
 then the video node is polled until processing completes.
- **Collaborators:** before the public finish, one target at a time,
 `POST /v27.0/{video-id}/collaborators?target_id=...`, with the same
 `GET ...?fields=id,invite_status` read-back, which runs only after a failed request.
- **Finish:** `POST /v27.0/{page-id}/video_reels` with `upload_phase=finish`, `video_id`,
 `video_state=PUBLISHED`, `description`, optional `title`, plus `is_ai_generated=true` and/or
 `place` when selected. The finish is the public publish: it is not retried by the transport.
 When the finish fails without a definite rejection (a 5xx or a lost response),
 `GET /v27.0/{video-id}?fields=status` is read once. A `status.publishing_phase.publish_status`
 of `published` completes the post with the Reel URL. Anything else fails the post through the
 normal error flow: the original error is re-raised, so a 5xx is a definite failure and a lost
 response reaches the existing guard as "may have already published". A 4xx rejection carrying
 the Graph error body fails the post immediately, without a status read.
- Notes: the caption travels as `description`; `title` is a documented finish parameter.

### Story — video item

- Upload: `POST /v27.0/{page-id}/video_stories?upload_phase=start`, then upload the media, then
 wait for processing.
- **Collaborators:** per video item, before that item's finish,
 `POST /v27.0/{item-video-id}/collaborators`, with a `GET` read-back on the same item video ID
 after a failed request.
 Each item is invited through its own video ID; photo items are never sent to this edge and a
 photo ID is never substituted.
- **Finish:** `POST /v27.0/{page-id}/video_stories` with `upload_phase=finish`, `video_id`, and
 `is_ai_generated=true` and/or `place` when selected.
- The finish is the public publish and is never retried by the transport. A 5xx answer fails
 the post through the normal error flow; the video Story has no documented read that proves
 publication. A lost response on the first item reaches the same terminal failure. Once earlier
 items are live, any failure on a later item preserves the last published item's ID and URL
 through the published-result error.
- Each item is published one at a time through an arm → confirm → publish handshake, so a run
 that dies mid-publish does not replay the public finish. If a later item fails after earlier
 items are live, the post fails with the published-result error that keeps the last published
 item's ID and URL.

### Story — photo item

- Upload: `POST /v27.0/{page-id}/photos` with `url`, `published:false`, and `place` when Location
 is selected.
- Publish: `POST /v27.0/{page-id}/photo_stories?photo_id=...`. The response `post_id` is the
 Story post ID, not the uploaded Photo ID.
- **AI Disclosure:** after the Story is live, `POST /v27.0/{story-post-id}` with
 `{"is_ai_generated": true}`. A failure is reported as a published-result error that preserves
 the Story ID and URL; the Story is not republished.
- **Collaborators:** none. A photo-only Story does not carry a collaborator list, even if a
 hidden selection exists.

### Mixed Story

Video and photo items follow their own rules within the same Story. Every media item is published
exactly once. Collaborator invitations run only for video items, through their own video IDs;
photo items never reach the invitation edge. AI Disclosure and Location are applied per item on
the path that applies to that item's media kind.

## Sent invitations and worker upgrades

When a later invitation or location update fails, the calendar retains the error.
Sent shows only Pages with confirmed invitations on the public video. For a partial
Story, the preserved Story post ID must identify a completed video item. Invitations
on an unfinished item do not establish publication.

Deploy the API, workflow and publishing activity workers together. Drain old activity
workers before enabling new submissions. Older workers can write an unguarded release
ID and URL before reporting a failed follow-up. The new workflow can settle that exact
queued video if the channel, attempt, ID and URL still match. It cannot prevent the
older worker's initial write or recover media snapshots that worker never returned.
Pre-patch workflows retain their original activity contract.

## What has not been verified on real Meta

No real Meta publication, invitation, or parameter probe was executed for this feature. The
following remain unverified:

- That Meta accepts, stores, reads back, or displays any of the write parameters described here
 on real objects. This especially applies to parameters documented only by the official SDK:
 ordinary Video `is_ai_generated`, video Story `place`, and the PagePost update used for photo
 Story AI.
- That an ordinary `/videos` object accepts the Video collaborator edge, that a target Page is
 eligible, and how co-authorship is displayed.
- That a video Story item's video ID accepts the Video collaborator edge, and what the resulting
 Story collaboration looks like.
- That a video Story finish accepts `place`, and whether a location is displayed.
- That a photo Story inherits or displays the `place` set on its source Photo upload.
- That a Story `post_id` is editable through the PagePost AI contract.
- That every ordinary Video returns a usable `post_id`, and that the resulting PagePost `place`
 produces a visible location on the video post.
- That Feed and Reel `place` values produce the expected visible location.
- That the AI self-disclosure is displayed as expected after the update call, including when
 Meta's own AI detection also adds a label.
- The public Page search approval status and the New Pages Experience delegate-ID mapping (see
 below).

A successful HTTP response would still not be proof of storage or display. The local tests below
assert request contracts only.

## Known factual limits

### Page search approval (PPMA / PPCA)

Searching third-party public Pages requires an App-level **Page Public Metadata Access (PPMA)**
feature, or a **Page Public Content Access (PPCA)** feature that covers it. These require App
Review and Business Verification. They are not user login scopes, and reconnecting a channel does
not grant them. The current App's approval status is not established by the repository, and
requesting `pages_read_engagement` in OAuth does not guarantee third-party public Page search.

`searchPages` therefore returns a structured outcome:

- `ok` with data — matches were returned (Location search keeps Pages with valid location data;
 Collaborator search also keeps Pages without an address).
- `ok` with an empty array — a genuine no-match answer.
- `no_permission` — the App lacks PPMA/PPCA; the UI explains the access problem and keeps manual
 entry available.
- `error` — a transport or Graph request failure, also distinct from a no-match answer.

The search runs with the login user token stored on the integration, not the Page token; results
stay server-side and are scoped by channel and query. The collaborator guide still allows a
publisher to supply an ID and display name manually without enabling public search. Manual entry
never performs a metadata lookup.

### New Pages Experience delegate Page ID

Meta's invitation guidance requires the **delegate Page ID** for a Page on the New Pages
Experience. The Ad Library lookup described in the collaborator guide yields a
`view_all_page_id` value (the verified example is Coca-Cola United States,
`820882001277849`). That lookup identifies a public Page; it does not prove invitation
eligibility, and no official mapping from the Ad Library ID to a delegate Page ID has been
established. The guide does not convert IDs, claim that a numeric ID is eligible, or substitute
profile IDs. The verified lookup examples (Coca-Cola United States and Disneyland) are identity
and lookup-method evidence only.

### Invitation quota

Meta documents a limit of **10 collaborator invitations per Page per rolling 24 hours**. This is
a platform invitation quota, not a per-post collaborator cap. The UI therefore does not inherit
Instagram's three-collaborator limit. An exhausted quota is surfaced through the normal error
flow with dedicated wording, distinct from permission and ID errors.

The Reels publishing guide separately documents a limit of 30 API Reel publishes per Page per
rolling 24 hours. That is a publishing quota, not an invitation limit.

## Evidence boundaries

### Local simulated tests

Code acceptance is based on local Vitest suites that replace Meta's HTTP behavior with a fake
platform. They prove Postiz's request contracts, sequencing, and state handling — not platform
behavior. Relevant suites:

- `tests/azure-meta-google-media.test.ts` — Facebook provider lifecycle: Feed `place`, the
 existing Feed AI update, photo Story place and AI, Reel start/finish with AI and place,
 ordinary Video creation and AI version, ordinary Video invitations and `post_id` place, video
 Story AI/place/per-item invitations, collaborator read-back and no-repeat behavior, uncertain
 results, and preserving a created object when a follow-up fails.
- `tests/facebook-location-search.test.ts` — `searchPages` token use, location filtering,
 collaborator inclusion, candidate cap, and `ok` / `no_permission` / `error` outcomes.
- `tests/facebook-location-settings.test.tsx`,
 `tests/facebook-collaborators-settings.test.tsx`,
 `tests/facebook-reel-settings.test.tsx` — editor selectors, manual default, search switching,
 validation, draft retention, guide content, and Story applicability.
- `tests/publish-options-public-api.test.ts` — DTO validation and draft round-trips for the
 public post interface.

A passing fake-platform test is code-acceptance evidence. It is not evidence that Meta accepted a
parameter, saved it, displayed it, delivered an invitation, or formed a collaboration. A canned
success response is not proof of platform capability.

### Real-platform observations

No real publication or invitation results exist for this feature. The only real-platform evidence
collected during research is the public Ad Library Page ID lookup recorded in
[`page-id-verification.md`](../.scratch/facebook-page-publishing-capabilities/page-id-verification.md).
That evidence verifies a user-executable lookup method and two Page identities; it does not test
publishing, invitations, location display, AI disclosure, or delegate-ID eligibility. In the
additional Coca-Cola transparency-panel check, the visible panel did not show a Page ID, so the
guide does not promise that route universally works.

## References

- Capability and version research:
 [`api-evidence.md`](../.scratch/facebook-page-publishing-capabilities/api-evidence.md)
- Initially unconfirmed cells and accepted combinations:
 [`unconfirmed-capabilities-audit.md`](../.scratch/facebook-page-publishing-capabilities/unconfirmed-capabilities-audit.md)
- Page ID lookup evidence:
 [`page-id-verification.md`](../.scratch/facebook-page-publishing-capabilities/page-id-verification.md)
- Optional real-platform guide:
 [`manual-platform-verification.md`](../.scratch/facebook-page-publishing-capabilities/manual-platform-verification.md)
- Primary Meta references: Page Feed, Page Photos, Page Video Reels, Reels publishing, video
 Stories, PagePost, Page search, and the v27 Graph API changelog (linked in the research files
 above).
