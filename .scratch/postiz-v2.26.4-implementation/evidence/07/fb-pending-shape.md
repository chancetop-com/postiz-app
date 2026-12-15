# Facebook Ordinary Video `pendingData` Shape (Ticket 07 -> Ticket 12 Handoff)

**Source:**
- `libraries/nestjs-libraries/src/integrations/social/facebook.provider.ts` (`FacebookVideoPendingData`, `FacebookPendingData`, `checkPostStatus`, `checkAiVideoStatus`, `finalizeVideo`, `postNonStory`)
- `apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts` (`publicFacebookVideo`, `resolvePending`)

---

## 1. Exact TypeScript Shape (`FacebookVideoPendingData`)

```ts
type FacebookVideoPendingData = {
  postType: 'video';
  // Persisted as soon as /videos returns it. Every later step (AI disclosure,
  // invitations, the associated Page post location) reuses this id and never
  // uploads again.
  videoId: string;
  releaseURL: string;
  // The post row the activity attaches a PublishedWithError result to.
  postDbId: string;
  // AI disclosure wait/edit state. Absent on legacy in-flight records (which
  // are treated as no-AI) and when made_with_ai was false.
  madeWithAi?: boolean;
  started?: number;
  aiApplied?: boolean;
  place?: string;
  placeApplied?: boolean;
  // Collaborator Page IDs and the targets already invited, persisted with
  // the pending upload so a resumed post never re-invites a recorded Page.
  collaborators?: string[];
  invited?: string[];
};
```

Unchanged sibling variants in `FacebookPendingData`:
- `FacebookStoryPendingData`: `postType: 'story'`, `items`, `publishedCount`, `lastPostId`, `postDbId?`, `madeWithAi?`, `place?`, `collaborators?`, `attempting?`, `confirmed?`
- `FacebookReelPendingData`: `postType: 'reel'`, `videoId`, `uploadUrl?`, `mediaUrl?`, `uploaded?`, `description`, `title?`, `madeWithAi?`, `place?`, `collaborators?`, `invited?`, `attempting?`, `confirmed?`

---

## 2. Creation & Trigger Condition (`postNonStory`)

Triggered for ordinary videos (`post_type === 'video'` OR feed post `post_type === 'post'` / omitted whose first media path ends with `.mp4`).

1. `POST /{pageId}/videos` is sent **without** `is_ai_generated` (always `published: true`).
2. When `videoCollaborators.length || videoPlace || madeWithAi`, `post()` returns `status: 'pending'` with:
   - Required fields: `postType: 'video'`, `videoId`, `releaseURL: 'https://www.facebook.com/reel/' + videoId`, `postDbId: firstPost.id`.
   - Included iff `madeWithAi === true`: `madeWithAi: true`, `started: Date.now()`.
   - Included iff non-empty `videoPlace`: `place: videoPlace`.
   - Included iff non-empty `videoCollaborators`: `collaborators: videoCollaborators`.
3. When none of `videoCollaborators`, `videoPlace`, or `madeWithAi` are set, `post()` completes immediately without returning `pendingData`.

---

## 3. State Transitions & `resolvePending` Replay Invariants

`shouldApplyVideoAi(pendingData)` is:
```ts
Boolean(pendingData.madeWithAi) &&
typeof pendingData.started === 'number' &&
!pendingData.aiApplied
```

`hasPendingVideoFollowUps(pendingData)` is `true` iff any target in `collaborators` is not in `invited`, OR `Boolean(pendingData.place) && !pendingData.placeApplied`.

### Phase A: AI Processing Poll (`checkPostStatus` -> `checkAiVideoStatus`)
- Runs ONLY while `shouldApplyVideoAi(pendingData)` is `true`.
- Polls `GET /{videoId}?fields=status`.
- **`status.video_status === 'ready'`**: returns `{ status: 'ready', pendingData }` (keeps `aiApplied` unset so `finalizePost` -> `finalizeVideo` performs the Page post AI edit).
- **Not yet ready / transient status check error** within `AI_VIDEO_WAIT = 7 * 60 * 1000` (`Date.now() - pendingData.started <= 420_000`): returns `{ status: 'pending', pendingData }`.
- **`status.video_status === 'error'` OR timeout (`Date.now() - pendingData.started > 420_000`)**:
  - Logs `console.warn('Facebook did not add the AI generated label to the post', { postId, message })`.
  - If `hasPendingVideoFollowUps(pendingData)`: returns `{ status: 'ready', pendingData: { ...pendingData, aiApplied: true } }`.
  - Otherwise: returns `{ status: 'completed', postId: videoId, releaseURL }` without `aiApplied` transition and without throwing.

### Phase B: AI Page-Post Edit (`finalizePost` -> `finalizeVideo`)
- When `shouldApplyVideoAi(pendingData)` is `true`:
  1. Reads `GET /{videoId}?fields=post_id`.
  2. Resolves `pagePostId = id && !postIdStr.startsWith(id + '_') ? id + '_' + postIdStr : postIdStr`.
  3. Sends `POST /{pagePostId}` with `{ is_ai_generated: true }` via `setAiDisclosure`.
  4. On missing `post_id` or POST error: catches internally, emits `console.warn('Facebook did not add the AI generated label to the post', ...)`, NEVER throws and NEVER resends `/videos`.
  5. If `hasPendingVideoFollowUps(pendingData)`: returns `{ status: 'pending', pendingData: { ...pendingData, aiApplied: true } }` so collaborators/place run on subsequent `resolvePending` iterations.
  6. Otherwise: returns `{ status: 'completed', postId: videoId, releaseURL }`.

### Phase C: Serial Follow-Ups (`finalizeVideo`, once `shouldApplyVideoAi` is `false`)
- Invites next uninvited collaborator (`collaborators` vs `invited`), returning `{ status: 'pending', pendingData: { ...pendingData, invited: [...(pendingData.invited ?? []), nextCollaborator] } }` one target per `finalizePost` call.
- Once all collaborators are invited, if `place && !placeApplied`, reads `post_id`, updates `place`, and returns `{ status: 'pending', pendingData: { ...pendingData, placeApplied: true } }` (or `completed` after `placeApplied === true`).
- Collaborator or `place` errors still throw `PublishedWithError` (except `RefreshToken` / `Disconnect`).

---

## 4. Legacy In-Flight `pendingData` Compatibility (Ticket 12 Replay Case)

- Legacy pre-v2.26.4 `FacebookVideoPendingData` payloads already stored in Temporal workflow histories only contain `{ postType: 'video', videoId, releaseURL, postDbId, place?, placeApplied?, collaborators?, invited? }` and omit `madeWithAi`, `started`, and `aiApplied`.
- `shouldApplyVideoAi(pendingData)` evaluates to `false` whenever `madeWithAi` is absent/false OR `started` is not a `number` (`typeof pendingData.started === 'number'`), including partial payloads where `madeWithAi: true` lacks `started`.
- `checkPostStatus` skips `checkAiVideoStatus` completely (`return { status: 'ready', pendingData }`) and proceeds straight to `finalizeVideo` follow-ups (`collaborators` / `place`) or immediate completion if none remain.
- `publicFacebookVideo(pendingData, submitted)` in `post.workflow.v1.1.2.ts` continues to read only `data.postType === 'video'`, `data.postDbId`, `data.videoId`, `data.releaseURL`, and `data.invited`, so existing workflow determinism and published-video tracking (`rememberVideo`) are preserved.
