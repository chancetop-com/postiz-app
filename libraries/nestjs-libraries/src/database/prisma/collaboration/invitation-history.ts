import type { Post } from '@prisma/client';
import { supportsInvitations } from '@gitroom/helpers/utils/collaboration';
import { v4 as uuidv4 } from 'uuid';

type Publication = Pick<
  Post,
  'integrationId' | 'publishedAt' | 'releaseId' | 'image' | 'settings'
>;
export type PublicationAttempt = Pick<
  Post,
  'organizationId' | 'integrationId' | 'releaseId' | 'publishedAt'
> & {
  invitationAttempt?: string;
  retrying?: boolean;
  // When the public video was confirmed. publishedAt above identifies the
  // previous release for the stale-write guard.
  facebookPublishedAt?: string;
  partialRelease?: Pick<Post, 'releaseId' | 'releaseURL'>;
  facebookVideo?: Pick<
    Post,
    'settings' | 'image' | 'releaseId' | 'releaseURL'
  > & {
    invited?: string[];
    storyIndex?: number;
  };
};
export type SubmittedPost = Publication & PublicationAttempt;

function parse(value: string | null) {
  try {
    return value && JSON.parse(value);
  } catch {
    return null;
  }
}

export function invitationMedia(item: { path?: string; thumbnail?: string }) {
  return { path: item?.path, thumbnail: item?.thumbnail };
}

// Local-only edits keep the release ID. Capture the original invitation
// fields from the locked row on the first edit, even when nobody was invited.
export function publicationInvitations(
  post: Publication & { state?: Post['state'] }
) {
  const settings = parse(post.settings);
  const saved = settings?.__sentInvitation;
  const original =
    post.releaseId && saved?.releaseId === post.releaseId ? saved : null;
  // A comment or a Facebook follow-up can fail after publication. Require
  // a receipt for this exact publication and channel to distinguish them
  // from failed uploads and unconfirmed selections.
  const confirmed =
    post.state !== 'ERROR' ||
    Boolean(
      original &&
        original.integrationId === post.integrationId &&
        original.publishedAt === post.publishedAt?.toISOString()
    );
  const source = original ?? settings;
  const images = original ? original.media : parse(post.image);
  return {
    confirmed,
    title: typeof settings?.title === 'string' ? settings.title.trim() : '',
    history: {
      releaseId: post.releaseId,
      integrationId: post.integrationId,
      publishedAt: post.publishedAt?.toISOString(),
      post_type: source?.post_type,
      collaborators: Array.isArray(source?.collaborators)
        ? source.collaborators
        : [],
      media: Array.isArray(images) ? images.map(invitationMedia) : [],
    },
  };
}

function attempt(settings: string | null) {
  const value = parse(settings)?.__invitationAttempt;
  return typeof value === 'string' ? value : undefined;
}

// A local edit can change both the date and group without replacing the
// publishing workflow. A true reschedule can reuse both, so rotate an opaque
// generation only when replacing the schedule, including a draft transition.
export function settingsForSave(
  settings: object,
  prior?: Post,
  reschedule = false
) {
  const published =
    !reschedule &&
    (prior?.state === 'PUBLISHED' || prior?.state === 'ERROR') &&
    prior.releaseId &&
    prior.publishedAt &&
    !prior.parentPostId
      ? publicationInvitations(prior)
      : undefined;
  return JSON.stringify({
    ...settings,
    __sentInvitation: published?.confirmed ? published.history : undefined,
    __invitationAttempt: reschedule
      ? uuidv4()
      : prior && attempt(prior.settings),
  });
}

export function rescheduledSettings(post: Post, provider?: string) {
  if (!supportsInvitations(provider)) return undefined;
  return settingsForSave(parse(post.settings), post, true);
}

export function currentSubmission(post: Post, submitted: PublicationAttempt) {
  return (
    post.organizationId === submitted.organizationId &&
    post.integrationId === submitted.integrationId &&
    !post.deletedAt &&
    !post.parentPostId &&
    (post.state === 'QUEUE' || post.state === 'PUBLISHED') &&
    attempt(post.settings) === submitted.invitationAttempt
  );
}

// Temporal serializes Date fields as ISO strings across activity boundaries.
export function samePublicationTime(post: Post, expected: PublicationAttempt) {
  return (
    post.publishedAt?.getTime() ===
    (expected.publishedAt
      ? new Date(expected.publishedAt).getTime()
      : undefined)
  );
}

// The current row can have newer editable fields than the submitted post.
export function publicationReceipt(
  settings: string | null,
  publication: Publication,
  video?: PublicationAttempt['facebookVideo']
) {
  const { history } = publicationInvitations(publication);
  if (video) {
    if (!Array.isArray(video.invited)) return {};
    if (video.storyIndex !== undefined)
      history.media = history.media.slice(
        video.storyIndex,
        video.storyIndex + 1
      );
    history.collaborators = history.collaborators.filter(
      (page: { id?: string }) =>
        typeof page?.id === 'string' &&
        /^\d+$/.test(page.id) &&
        video.invited.includes(page.id)
    );
    if (!history.collaborators.length) return {};
  }
  return {
    publishedAt: publication.publishedAt,
    settings: JSON.stringify({ ...parse(settings), __sentInvitation: history }),
  };
}

// Keep server fields away from the editor and provider. Only the publishing
// read carries the generation separately for the receipt activity.
export function editablePost<T extends { settings?: string | null }>(
  post: T,
  publishing = false
): T {
  if (
    !post.settings?.includes('"__sentInvitation"') &&
    !post.settings?.includes('"__invitationAttempt"')
  )
    return post;
  return {
    ...post,
    settings: settingsForSave(parse(post.settings)),
    ...(publishing && { invitationAttempt: attempt(post.settings) }),
  };
}
