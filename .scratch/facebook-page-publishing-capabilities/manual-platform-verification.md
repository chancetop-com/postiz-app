# Facebook Page capabilities: optional real-platform manual verification

Purpose: let the project owner check Meta's actual behavior after the feature is implemented.

**This checklist is not a code-acceptance condition. You may skip it, run only part of it, or run
it after code acceptance. Real results inform later adjustments or documented platform limits; they
do not block acceptance of this code.**

Current status: no real publication or invitation has been executed. The only existing Chrome
evidence verified how to find a public Page ID; it is not a test result for any publishing feature
below.

## 1. Preparation

| Item | Prepare |
| --- | --- |
| Postiz build | Record the deployed version, commit or release number, and the time of the run |
| Publisher Page A | A connected Page that permits test content; the operator should have content-creation permission |
| Collaborator Page B | Another Page that you or a cooperating tester can operate and that has agreed to receive a test invitation |
| Location Page | A known place Page ID that has a physical address; record it separately from the collaborator Page ID |
| Image | One image permitted for testing; add a second image if testing multi-photo |
| Video | A short MP4; a simple 10-second portrait 1080x1920, 30fps clip avoids media-spec failures first |
| Naming | Put a unique marker in the text, e.g. "Postiz capability check + date + case number" |
| Search eligibility | If testing public search, record whether the App has PPMA or PPCA; manual entry is still testable without it |

Notes:

- Coca-Cola and Disneyland are used only to explain **how to find a Page ID**. Do **not** send
 real test invitations to these brands.
- Do not paste tokens, App secrets, cookies, or unredacted logs into an agent chat. Error codes, a
 short error message, post URLs, and screenshots are usually enough.
- Meta documents a limit of 10 collaborator invitations per Page per rolling 24 hours, and a
 separate Reels API publishing quota (30 per Page per rolling 24 hours). Choose a few cases; a
 quota error should be recorded as a quota problem, not as proof that a parameter is unsupported.
- Meta's own detection may add an AI label to an image because of the image's metadata. The
 presence of a label alone does not prove that Postiz's explicit disclosure parameter worked.

## 2. Recommended order

1. Check manual entry, search, and saving in the editor first.
2. Do one basic Reel publication to confirm the account and media work.
3. Check AI Disclosure, Location, and Collaborators separately, so one failure does not hide
 another.
4. If time permits, check the combined paths: ordinary Video Location, video Story Collaborators,
 and photo Story AI Disclosure / Location.
5. Last, check mixed Stories, multi-photo posts, and small combinations of options.

This is only a suggested order to reduce diagnosis effort, not a required acceptance sequence.

## 3. Editor and settings checks

The publication types are **Post**, **Video**, **Reel**, and **Story**. The choice is explicit and
must not change because the same media file is used.

| ID | Action | Observe and record |
| --- | --- | --- |
| UI-01 | Confirm the type list shows Post, Video, Reel, Story | All four are offered separately; the same video does not silently switch type |
| UI-02 | Open Location on a Post | Opens in **Enter Location ID** (manual) every time; no metadata request is made by manual entry |
| UI-03 | Enter a Location ID containing letters, then a numeric ID | A format message appears; a long numeric ID keeps every digit |
| UI-04 | Add a Location with no display name | The ID is displayed as the name |
| UI-05 | Cancel an unfinished Location entry, then reopen | The entry is discarded and the panel reopens in manual entry; saved selections are unchanged |
| UI-06 | Switch Location from manual entry to Search and back | Both directions work; search needs a Page with location data |
| UI-07 | Add a Collaborator manually with an optional display name | Manual Page ID is the default; name is display-only; a long ID keeps every digit |
| UI-08 | Enter a non-numeric collaborator ID | A local format error blocks Add |
| UI-09 | Add the same collaborator ID twice | The duplicate is blocked |
| UI-10 | Add more than three collaborators, then remove one | More than three are allowed; removal works |
| UI-11 | Cancel an unfinished collaborator entry | The typed entry is discarded; previously saved collaborators remain |
| UI-12 | Reopen the collaborator panel after a completed or cancelled entry | It opens in manual entry again |
| UI-13 | Switch Collaborators to Search | Search uses the Facebook channel; brand/creator Pages without a physical address can appear |
| UI-14 | When the App lacks public Page search approval, or search fails | The UI explains the access or request problem and keeps manual entry usable; do not revoke the App's existing permissions to create this case |
| UI-15 | Expand the collaborator guide | It describes All / All ads, searching by display name, checking username and region, and copying `view_all_page_id`; it distinguishes this from an ad card's Library ID and includes the verified Coca-Cola (United States) example |
| UI-16 | Select a photo-only Story | AI Disclosure and Location are available; Collaborators are hidden and the UI explains that only video Story items can be invited; saved hidden values must not be sent |
| UI-17 | Select a video Story or a mixed Story | AI Disclosure, Location, and Collaborators are all available |
| UI-18 | Select a Post, Video, or Reel with the same draft | Options remain available as applicable; a type switch must not silently change the publication route |
| UI-19 | Draft / scheduled post round-trip | Saved Collaborators and Location survive saving, reopening, and type switching |
| UI-20 | Background presets | Only a text-only Post shorter than 130 characters offers a background; a Reel, Story, or post with media does not |

The collaborator guide's verified identity examples are Coca-Cola United States
(`@CocaColaUnitedStates`, `view_all_page_id=820882001277849`) and Disneyland
(`@Disneyland`). These prove the lookup method and Page identity only. Finding a Page ID does not
confirm that an invitation will be accepted. For a Page on the New Pages Experience, the API
requires the delegate Page ID; its relationship to the Ad Library ID has not been confirmed, so do
not convert or substitute IDs.

## 4. Publishing checks

Record the selected settings before publishing, then inspect both the Postiz result and the
corresponding Facebook content. The table describes what to look for; it does not claim that these
platform effects have been proven by this project.

### Post

| ID | Content and settings | Observe |
| --- | --- | --- |
| POST-01 | Text Feed post with AI Disclosure on and a Location | Existing AI behavior is preserved; whether the label appears; whether the location appears; record the two results separately |
| POST-02 | Link Feed post with a Location | Link preview/content and location are both retained |
| POST-03 | Single-photo or multi-photo Feed post with a Location, AI optional | Photo order/text are retained; whether the location belongs to the final post |
| POST-04 | Feed post with Collaborators | No Collaborators control is shown and no invitation is sent |

### Video (ordinary)

| ID | Content and settings | Observe |
| --- | --- | --- |
| VIDEO-01 | Ordinary Video, AI Disclosure only | Video publishes through the ordinary video path; whether an AI label or observable disclosure state appears |
| VIDEO-02 | Ordinary Video, one collaborator Page B | Postiz completes without waiting for acceptance; whether Page B receives an invitation; what the accepted collaboration looks like |
| VIDEO-03 | Ordinary Video, Location only | Whether a location is applied to the associated post for the same video; confirm there is only one video and record the final link |
| VIDEO-04 | Ordinary Video, no options | Still publishes through the existing video path |

### Reel

| ID | Content and settings | Observe |
| --- | --- | --- |
| REEL-01 | Reel, AI Disclosure only | Publication result and AI label state |
| REEL-02 | Reel, Location only | Location display and associated object |
| REEL-03 | Reel, one collaborator Page B | Whether Page B receives an invitation; how each Page displays the content before and after acceptance; Postiz must not create a new invitation-status management flow |
| REEL-04 | Reel, no options | Still publishes through the Reel interface |

### Story

| ID | Content and settings | Observe |
| --- | --- | --- |
| STORY-01 | Photo Story, AI Disclosure only | Story publishes; whether the post-publish AI update is accepted or rejected; record the actual label state |
| STORY-02 | Photo Story, Location only | Whether the location set on the unpublished photo upload appears in the final Story; if not, record "inheritance not observed" rather than concluding all location interfaces fail |
| STORY-03 | Video Story, AI Disclosure only | Story publishes; whether the AI declaration is observable in the Facebook client |
| STORY-04 | Video Story, Location only | What the location parameter actually produces: a visible place, another association, or no observed effect |
| STORY-05 | Video Story, one collaborator Page B | Whether the invitation is accepted as a valid request; whether Page B receives it; whether the resulting content is a Story or another form |
| STORY-06 | Mixed photo/video Story with available options | Each media item is published once; collaborator calls involve only video items; record AI Disclosure and Location results per item |

Collaborator cases consume invitation quota. One ordinary Video, one Reel, and one video Story are
enough to observe the three paths; there is no need to invite the same Page repeatedly to cover
every state.

## 5. Optional error scenarios

Run only on controlled test content as needed. Do not deliberately break a working account
authorization.

| ID | Scenario | Observe and record |
| --- | --- | --- |
| ERR-01 | Use a well-formed but ineligible Location or test Page ID | Whether the existing publishing error appears; whether the error is about the ID, permission, object type, or interface limit |
| ERR-02 | The platform explicitly rejects a later Location / AI / invitation step | Whether the main content already exists; whether Postiz preserves the existing platform result; whether duplicate content appears |
| ERR-03 | A natural network timeout or uncertain result | Inspect the actual platform content and invitations first; do not repeatedly click republish to "test retry" |
| ERR-04 | A natural quota or authorization error | Record the original error code and stage; do not automatically record it as "this feature is unsupported" |
| ERR-05 | A manually entered Ad Library Page ID is rejected by the invitation interface | Record the target Page, ID source, whether it is on the New Pages Experience, and a redacted error; do not guess the delegate-ID conversion from an error code |

These results are for later diagnosis only. SDK/API parameter contracts, Page eligibility, client
display, and network outcomes are separate questions and should be recorded separately.

## 6. Per-case record template

Copy this table. Do not collect private credentials.

| Field | Record |
| --- | --- |
| Case ID | |
| Date / timezone | |
| Postiz build | |
| Publication type | Post / Video / Reel / Story |
| Publisher / collaborator Page identifiers | |
| Page ID source | Manual / Ad Library / search result |
| Media basics | Image or video; known duration and dimensions |
| Options enabled | AI Disclosure / Collaborators / Location |
| Postiz result | Success / failure / uncertain; visible error |
| Facebook object ID / link | |
| Actual Facebook behavior | AI label, location, invitation, collaboration content type, etc. |
| Redacted error code / message | Write "not captured" if unavailable |
| Duplicate content / invitation? | |
| Screenshots | Visible pages only; hide personal messages and credentials |
| Conclusion | Matches expectation / differs / cannot determine / not run |

## 7. Cleanup and feedback

- If cleanup is needed, the tester deletes test content from Pages they control. Do not assume
 that deleting the main post revokes invitations or removes all associated content from another
 Page.
- Return the record table and screenshots as follow-up feedback; the whole checklist does not have
 to be completed first.
- Write "not run" for cases you skipped and "cannot determine" when attribution is impossible. Do
 not record either as a failure or a success.
- **This checklist is independent of code acceptance.** Real results may drive later fixes, but
 code delivery is not conditional on this checklist being completed or passing.

Related material: [spec](spec.md) · [real Page ID lookup record](page-id-verification.md) ·
[API/SDK evidence](api-evidence.md) · [combination-path audit](unconfirmed-capabilities-audit.md).
