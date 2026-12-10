# Meta Graph API v25.0 → v27.0: impact on Postiz

Research date: 2026-12-10. Sources are Meta's own developer documentation only
(developers.facebook.com). No authenticated Graph calls, no publishing, no
credentials read, no files changed outside this one.

Method: fetch the v25.0 and v27.0 changelogs, the Instagram Platform changelog,
and both versions of every relevant versioned reference page; normalise version
strings; diff the parameter/field/edge tables line by line. Guides that are not
version-scoped (Reels Publishing, Video Publishing, Facebook Stories, Pages
Search, Conversions API) were read as the current/latest-version contract.

---

> **Status: adopted.** The decision below was taken: `META_GRAPH_API_VERSION`
> is now `'v27.0'` for every consumer (commit `3c2c4594`), and the five
> per-flow aliases listed in this file were removed. The `v25.0` references,
> alias names and "the bump buys nothing" caveat below describe the state
> **before** that change and are kept as the evidence trail, not as current
> code. The owner explicitly accepted the one deviation this makes from spec
> Decision 7 (Instagram and the Conversions API inherit the bump).

## 1. Verdict

**Yes, the shared `META_GRAPH_API_VERSION` can be raised to `'v27.0'` for all
four consumers.** No documented v26.0 or v27.0 change removes, renames or
re-validates anything these four files call. Nothing found requires Instagram
or the Conversions API to stay on v25.0.

**But the bump buys nothing today and is not required.** v25.0 remains
supported until **July 29, 2028**. The one v27-only capability the product
relies on (editing a Page post's AI self-disclosure) is already pinned to v27
through `META_PAGE_POST_API_VERSION`.

**Biggest caveats**

1. Three calls are undocumented at *any* version, so their behaviour on v27
 cannot be confirmed from documentation: the version-prefixed
 `/pages/search`, `place` on `video_stories`, and `metric_type=total_value`.
 These are pre-existing unknowns, not regressions introduced by the bump,
 but they make a canary deployment necessary rather than optional.
2. Several flows already run on v27 (`META_REELS_API_VERSION`,
 `META_VIDEO_API_VERSION`, `META_PAGE_POST_API_VERSION`,
 `META_STORY_VIDEO_API_VERSION`), so the bump mostly collapses aliases; the
 code comments that say "stays on the shared v25 version" become stale and
 the `videoVersion` / `storyVideoVersion` ternaries become no-ops.
3. A **partial** migration ("Facebook on v27, Instagram/tracking on v25") must
 not reuse the same exported constant: `instagram.provider.ts`,
 `instagram.standalone.provider.ts` and `track.service.ts` import it from
 `facebook.provider.ts`. A partial move needs a new FB-only constant; leaving
 the shared one at v25 does that with one added line.

Recommendation: either keep v25 (safe, supported to 2028) or do one deliberate
all-consumer bump behind a canary. Do not split the constant without adding a
second one.

---

## 2. Per-consumer impact

| Consumer | Calls that would move v25 → v27 | Documented v26/v27 change affecting them | Residual risk |
| --- | --- | --- | --- |
| `facebook.provider.ts` | OAuth dialog + `oauth/access_token`, `/me`, `/me/permissions`, `/me/accounts`, `/me/businesses`, `owned_pages`, `client_pages`, page metadata, `/pages/search`, `/feed`, `/photos`, `/videos` (non-AI), `/video_stories` start, `/photo_stories`, page/post/video insights, `/debug_token`, `/me/subscribed_apps`, comment + reply, private replies | v26: New-Pages-Experience-only fields (`current_location`, `genre`, `network`, `parking`, `start_info`) return a version error — **none are requested**. v26 legacy-protocol changes — **none used**, and they already apply to v25 since 2026-10-27. v27: none for these endpoints | `/v27.0/pages/search` routing is undocumented (the guide's sample is unversioned) |
| `instagram.provider.ts` (IG via Facebook Login) | OAuth + token exchange, `/me/permissions`, account/business page discovery, page metadata, IG `POST /{ig-id}/media`, `media_publish`, `/comments`, insights (`metric_type=total_value`), `/music/search`, `/ig_audio` | IG changelog for 2026 records only additive, all-version changes; no v26/v27 breaking entry. IG reference states latest version is v27.0 | `metric_type=total_value` is absent from the current IG insights reference; `/music/search` has no current reference page at all |
| `instagram.standalone.provider.ts` | `GET https://graph.instagram.com/v27.0/me?fields=user_id,username,name,profile_picture_url` (token exchange/refresh stay unversioned) | None. Meta documents exactly this v27 call and these fields | None identified |
| `track.service.ts` (CAPI) | `POST https://graph.facebook.com/v27.0/{pixelId}/events` | None. CAPI docs use a v27.0 example and state each version is supported at least two years | None identified; cannot be exercised without a pixel |

Already on v27 today (unchanged by the bump): Page post edit
(`META_PAGE_POST_API_VERSION`), Reels start/upload/finish + collaborators
(`META_REELS_API_VERSION`), ordinary video when AI is selected
(`META_VIDEO_API_VERSION`), video-Story finish when AI/place is set
(`META_STORY_VIDEO_API_VERSION`).

---

## 3. Version lifecycle facts

Graph API changelog index:
<https://developers.facebook.com/documentation/development/graph-api/changelog>

| Version | Date introduced | Available until |
| --- | --- | --- |
| v27.0 | November 4, 2026 | TBD |
| v26.0 | July 29, 2026 | TBD |
| v25.0 | February 18, 2026 | **July 29, 2028** |

Quoted exactly from the `## Available Graph API Versions` table.

- v25.0 is **not** near expiry. v25 is still accepted and its reference pages
 are still served (they carry a generic "This document refers to an outdated
 version of Graph API" banner, which is informational only).
- Meta does not state a bare "each version lives ~2 years" sentence on the
 changelog index; the table above is the authoritative per-version schedule
 (observed spacing is ~2.4 years). The explicit "at least two years" wording
 appears only in the Conversions API docs (see §6.8).
- Endpoint versioning policy: "almost all Graph API endpoints are available
 through a versioned path", and dialogs are versioned too (the page shows a
 `v27.0/dialog/oauth` example):
 <https://developers.facebook.com/docs/apps/versions>

---

## 4. Documented changes v25 → v27, and whether they hit us

### 4.1 v27.0 changelog

Source: <https://developers.facebook.com/documentation/development/graph-api/changelog/version27.0>

Only two Graph API items; the rest of v27 is Marketing API (lead-form OTP,
ad-set device default, lookalike spec, catalog batch, `meta_moment_maker_spec`).

**(a) Pages API: edit post AI-generated self-disclosure — additive, v27 only.**

> "Starting with Graph API v27.0, apps can add or remove an existing post's
> AI-generated self-disclosure while editing the post. The affected endpoints
> accept a new optional Boolean `is_ai_generated` parameter:"
>
> "Applies to Graph API v27.0 and later, beginning November 4, 2026. This is an
> additive, non-breaking change and does not apply to older versions."

Impact: already used deliberately via `META_PAGE_POST_API_VERSION`. Not a
breaking change, and not triggered by the shared constant (on v25 the parameter
does not exist, which the v25 reference confirms — see §6.1).

**(b) `total_video_consumption_rate` deprecation — all versions.**

> "Applies to all versions, starting in early November 2026." … "it will no
> longer be returned on any Graph API version, including when video insights
> are requested as a field."

Impact: not requested by any consumer. Postiz asks for `total_video_views`,
`total_video_reactions_by_type_total`, `fb_reels_total_plays`,
`post_video_likes_by_reaction_type`, `post_video_social_actions`.

### 4.2 v26.0 changelog

Source: <https://developers.facebook.com/documentation/development/graph-api/changelog/version26.0>

**(a) Legacy Graph API protocol features — already live on every version.**

> "Applies to v26.0+ beginning July 29, 2026. Applies to all remaining
> supported Graph API versions beginning October 27, 2026."

Removed: `pretty` (ignored), `debug` (ignored — "The `debug_token` endpoint is
unaffected"), `date_format` (now an error), root `GET /?ids=...` (now an
error), `If-None-Match`/ETag/304.

Impact: none. A repository search shows no use of `pretty`, `debug`,
`date_format`, `?ids=`, `If-None-Match` or `/batch` in the four consumers.
Because these changes already apply to v25 since 2026-10-27, bumping cannot
regress them.

**(b) Legacy Page fields for New Pages Experience — v26+.**

> "For New Pages Experience pages, the `current_location`, `genre`, `network`,
> `parking`, and `start_info` fields are deprecated because they are no longer
> maintained. On v26.0 and later, requests for these fields return a version
> error."

Impact: none. The only Page field strings requested are
`id,username,name,access_token,picture.type(large)` and
`access_token,name,picture.type(large)`; neither `settings` nor any of the five
fields is read.

**(c) Commerce Order Management API removal (47 endpoints).** Not used.

**(d) Rights Manager field migration.** Not used.

### 4.3 v25.0 changelog (for completeness)

Source: <https://developers.facebook.com/documentation/development/graph-api/changelog/version25.0>

- Insights metric removals are flagged "Will apply to all versions when v26.0
 is released" and "will return an error if requested using any API version".
 The removed names are `page_impressions_*`, `post_impressions_*`,
 `total_video_impressions*`, `total_video_views_unique`, story
 `PAGE_STORY_IMPRESSIONS_*`. None of the metrics Postiz requests appear in the
 removal lists, and the four Page metrics it uses are still listed in the
 v27.0 Page Insights reference.
- `metadata=1` deprecated. Not used.
- Webhooks mTLS CA change (2026-03-31) is an infrastructure/trust-store item,
 not a versioned API change.

### 4.4 Instagram Platform changelog (2026)

Source: <https://developers.facebook.com/documentation/instagram-platform/changelog>

Every 2026 entry is "Applies to all versions": `media_url` omission for
copyrighted/download-disabled reels (2026-07-30), `is_ai_generated` at container
creation (2026-06-22), `link_clicks`, Instagram Audio API, `media_audio_type`,
new engagement/total metrics, Collaborative Media API, partnership label, likes
API, Creator Marketplace. There is **no** version-specific breaking entry for
v26 or v27, and no Instagram equivalent of the Graph v26 protocol changes.

The IG Media reference states the version explicitly:

> "`<LATEST_API_VERSION>` — The lastest API version is: v27.0 — API version."

<https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media>

---

## 5. Versioned reference diff (v25.0 vs v27.0)

Each page fetched at `https://developers.facebook.com/docs/graph-api/reference/v25.0/<path>/`
and `.../v27.0/<path>/`, HTML stripped, version strings normalised, line sets
compared. (Note: the newer `/documentation/development/graph-api/reference/...`
URLs return a client-rendered shell with no tables; the `/docs/graph-api/reference/vX.Y/...`
URLs serve the real content.)

| Reference object / edge | Differences v25 → v27 |
| --- | --- |
| `page-post` | **`is_ai_generated` boolean added to the POST update parameters** (only diff) |
| `post` | none |
| `page` | 8 lines added: lead-form `phone_otp_verification_type` and `ad_account_id` (Marketing API) |
| `page/feed` | none (v25 page only carries the generic outdated-version banner) |
| `page/photos` | none |
| `page/videos` | none |
| `page/video_reels` | none |
| `page/posts` | none |
| `page/insights` | none |
| `page/settings` | none |
| `page/subscribed_apps` | none |
| `page/messages` | none |
| `video`, `video/video_insights` | none |
| `user`, `user/accounts`, `user/permissions`, `user/businesses` | none |
| `business/owned_pages`, `business/client_pages` | none |
| `comment`, `comment/comments` | none |
| `debug_token` | none |

Interpretation: for every object and edge these providers touch, the v27.0
contract is byte-for-byte the v25.0 contract apart from the v27-only PagePost
AI parameter and unrelated Marketing API lead-form fields.

---

## 6. Confirmed facts requested

### 6.1 `is_ai_generated` edit on a PagePost is v27.0+

Confirmed twice: the v27.0 changelog quote in §4.1(a), and the reference diff —
the v27 PagePost update parameter table contains `is_ai_generated boolean`,
the v25 table does not.
<https://developers.facebook.com/docs/graph-api/reference/v27.0/page-post/>
<https://developers.facebook.com/docs/graph-api/reference/v25.0/page-post/>

### 6.2 PagePost `place` update parameter

Available on **both** v25.0 and v27.0. The update parameter table lists
`place place tag place` alongside `is_ai_generated`, `is_published`,
`scheduled_publish_time`; the only v25/v27 difference is the added
`is_ai_generated`.
<https://developers.facebook.com/docs/graph-api/reference/v27.0/page-post/>

### 6.3 `video_reels` finish parameters

The Page `video_reels` reference (identical on v25.0 and v27.0) lists:
`upload_phase enum {START, FINISH}` (Required), `video_id`, `video_state enum
{DRAFT, PUBLISHED, SCHEDULED}`, `title`, `is_ai_generated boolean — "A boolean
flag for developers to self-claim whether the video was created with AI"`,
`place numeric string`, `description`.
<https://developers.facebook.com/docs/graph-api/reference/v27.0/page/video_reels/>

The Reels Publishing guide's finish example uses
`upload_phase=finish&video_state=PUBLISHED&description=...` and says the
request can include "additional fields, like `description` … and `title`".
<https://developers.facebook.com/docs/video-api/guides/reels-publishing/>

### 6.4 `video_stories` finish parameters

Documented: `video_id`, `upload_phase=finish`, and

> "`is_ai_generated` set to `true` to disclose that the video was created or
> edited using AI (optional; defaults to `false`)"

`place` does **not** appear anywhere in the Facebook Stories API page (the only
match for the string is the word "values" in a formatting note). So the claim
that `place` is a documented v27 video-Story finish parameter is **not**
supported by the current guide — see §7.2.
<https://developers.facebook.com/documentation/video-api/page-stories-api>

Photo stories: `POST /{page-id}/photo_stories` takes `photo_id` only; the guide
does not document `place` on that call (Postiz uploads the unpublished photo
with `place` via `/photos` instead, which is documented).
<https://developers.facebook.com/documentation/video-api/page-stories-api>

### 6.5 `pages/search` on v27

Documented as `GET /pages/search` with `q` and `fields`, **without** a version
prefix in the sample request, and with these identity requirements:

> "A User access token and the app secret if the app user is logged into
> Facebook." / "An App access token with the Page Public Metadata Access
> feature if the app user is not logged into Facebook and is searching for
> public Page information." / "An App access token with the Page Public
> Content Access feature … competitive analysis."

<https://developers.facebook.com/documentation/pages-api/search-pages>

There is no versioned reference page (`/v25.0/page/search/`,
`/v27.0/page/search/`, `/page-search/` all 404), so v27 routing of the
version-prefixed form Postiz uses is **unverified** — see §7.1.

### 6.6 `GET /{video-id}/collaborators` and `POST …/collaborators`

The Reels guide documents the POST as:

> "send a POST request to the /video-id/collaborators endpoint with the
> target_id parameter set to the ID for the collaborator's Facebook Page."

and the GET as returning the invitation status of `Accepted`, `Declined`, or
`Pending`, with the example body:

```json
{ "id": "video-id", "name": "collaborators-page-name",
 "invite_status": "Accepted", "invitation_link": "facebook-url-for-invitation" }
```

`id`, `name`, `invite_status`, `invitation_link` are the documented response
fields; there is no formal field table and no documented `fields=` list. Note
the example's `id` is the **video** id, not the collaborator Page id — the
semantics of `id` in the GET response are ambiguous (see §7.6).
<https://developers.facebook.com/docs/video-api/guides/reels-publishing/>

### 6.7 `GET /{video-id}?fields=status` → `publishing_phase.publish_status`

Documented values: `publish_status` is `published` or `not_published` (plus
`publish_time`); `video_status` is `ready`, `processing`, `expired` or `error`;
`uploading_phase.status` / `processing_phase.status` are `in_progress`,
`not_started`, `complete` or `error`.
<https://developers.facebook.com/documentation/video-api/page-stories-api>

### 6.8 Conversions API `/events` on v27

> "To send new events, make a `POST` request to this API's `/events` edge from
> this path: `https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events?access_token={TOKEN}`."

The page's concrete example is `https://graph.facebook.com/v27.0/<PIXEL_ID>/events`,
and the versioning note reads:

> "Marketing and Graph APIs have different version deprecation schedules. Our
> release cycle is aligned with the Graph API, so every version is supported
> for at least two years. This exception is only valid for the Conversions API."

<https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api>

### 6.9 Instagram `/me` on graph.instagram.com at v27

Meta documents exactly the call the standalone provider makes, including the
four fields, on the v27 path:

> `GET "https://graph.instagram.com/v27.0/me?fields=user_id,username&access_token=..."`

and the field table lists `id`, `user_id`, `username`, `name`, `account_type`,
`profile_picture_url`, `followers_count`, `follows_count`, `media_count`.
<https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started>

`graph.instagram.com/v27.0/...` also appears in the content-publishing and
insights examples, so v27 is live on that host.
<https://developers.facebook.com/documentation/instagram-platform/content-publishing>
<https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights>

---

## 7. Still unverified (not inferred)

1. **Version-prefixed `/pages/search` on v27.** The only primary doc shows an
 unversioned `graph.facebook.com/pages/search`. No versioned reference page
 exists. Whether `/v27.0/pages/search` routes is untested and undocumented.
 This is the largest single unknown for the Facebook provider, because
 location and collaborator selection depend on it. (The same uncertainty
 already exists for v25; I could not find a doc that justifies any version
 prefix.)
2. **`place` on `POST /{page-id}/video_stories`.** Absent from the Facebook
 Stories API guide at every stage. Prior repo evidence finds the parameter
 only in the official SDKs (Python/PHP 25.0.3, Java v25.0.4 and 27.x), never
 in web docs. Whether the v25 *or* v27 server accepts it, and whether the
 Story displays it, is unverified. (The current code already sends it on v27,
 so bumping changes nothing here.)
3. **`is_ai_generated` on ordinary `POST /{page-id}/videos`.** Not in the
 Page Videos reference for v25 or v27, and not in the Video Publishing guide.
 Prior evidence: present in the 26.x/27.x official SDKs, absent from the
25.0.x SDKs. Server-side acceptance on v25 vs v27 is unverified. Again, the
 current code only sends it on v27 already.
4. **`metric_type=total_value`.** Not documented in the current IG Media
 Insights reference, whose parameter table lists only `breakdown`, `metric`,
 `period` (period values now include `total_over_range`). `total_value` is
 documented as a *response* object. Whether v27 accepts the `metric_type`
 request parameter is unverified — a live insights call is the only way to
 confirm.
5. **`/music/search`.** No current primary reference exists: the Graph Music
 reference and Music API pages return 404. Its availability on v25 or v27
 cannot be confirmed from docs. (Pre-existing, not bump-specific.)
6. **`GET /{video-id}/collaborators` field semantics.** The documented example
 shows `id` = the video id; the POST response separately shows
 `collaborator_id`. Whether `fields=id,invite_status` returns the
 collaborator's Page id (which the code matches against `target_id`) is not
 documented.
7. **Undocumented runtime differences.** These findings are documentation
 diffs, not live probes. Any v27-side validation change that Meta did not
 publish (stricter unknown-parameter handling, silent field drops, error-code
 changes) cannot be ruled out without a staging app calling both versions.
8. **Instagram platform version scoping.** The Instagram changelog is
 date-based, not version-based, and states "Applies to all versions" for
 every 2026 entry. I found no Instagram-specific v26/v27 breaking list, but
 absence of an entry is not proof that no Instagram-side change shipped.

---

## 8. Files and constants referenced

- `/Users/chancetio/Desktop/Web/postiz-app/libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts`
 — `META_GRAPH_API_VERSION = 'v25.0'` (line 47), `META_V27_API_VERSION`
 (line 65) and the four aliases at lines 72, 81, 86, 95.
- `/Users/chancetio/Desktop/Web/postiz-app/libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts`
- `/Users/chancetio/Desktop/Web/postiz-app/libraries/nestjs-libraries/src/integrations/social/instagram.standalone.provider.ts`
- `/Users/chancetio/Desktop/Web/postiz-app/libraries/nestjs-libraries/src/track/track.service.ts`
- `/Users/chancetio/Desktop/Web/postiz-app/libraries/nestjs-libraries/src/integrations/social/page.search.ts`
 (builds the versioned `/pages/search` URL)

No other file imports `META_GRAPH_API_VERSION`; a repository-wide search found
only these four consumers.
