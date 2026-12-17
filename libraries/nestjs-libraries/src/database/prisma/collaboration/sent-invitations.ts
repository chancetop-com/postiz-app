import { publicationInvitations } from './invitation-history';
import {
  facebookCollaboratorId,
  type FacebookCollaboratorIds,
} from '@gitroom/nestjs-libraries/integrations/social/meta.collaboration';
import { BadRequestException, BadGatewayException } from '@nestjs/common';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import type {
  SentInvitation,
  SentInvitationDetail,
} from '@gitroom/helpers/utils/collaboration';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import type { PostsRepository } from '../posts/posts.repository';

export type SentInvitationFilters = {
  keywords?: string;
  startDate?: string;
  endDate?: string;
};

function readBound(value?: string) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new BadRequestException();
  const date = new Date(value);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value.replace(/(:\d\d)Z$/, '$1.000Z')
  ) {
    throw new BadRequestException();
  }
  return date;
}

// A sigma can be final in the search term but medial in the caption.
export function foldCaption(value: string) {
  return value.toLowerCase().replace(/ς/g, 'σ');
}

export function readSentFilters(filters: SentInvitationFilters) {
  if (filters.keywords !== undefined && typeof filters.keywords !== 'string')
    throw new BadRequestException();
  const startDate = readBound(filters.startDate);
  const endDate = readBound(filters.endDate);
  if (startDate && endDate && startDate > endDate)
    throw new BadRequestException();
  return {
    keywords: foldCaption(filters.keywords?.trim() ?? ''),
    startDate,
    endDate,
  };
}

type PublishedPost = Awaited<
  ReturnType<PostsRepository['sentInvitationPosts']>
>[number];

export type CollaborationPlatform = 'instagram' | 'facebook';
type Media = { path?: string; thumbnail?: string };
type Invitee = { label?: string; id?: string; name?: string };

function isVideo(item?: Media) {
  return typeof item?.path === 'string' && hasExtension(item.path, 'mp4');
}

// Match the publish paths: other post types may retain a hidden collaborator selection.
function eligibleMedia(
  provider: CollaborationPlatform,
  postType: string,
  invitees: Invitee[],
  media: Media[]
): SentInvitation['mediaType'] | null {
  if (provider === 'instagram') {
    if (
      postType === 'story' ||
      !invitees.some(
        (person) =>
          typeof person?.label === 'string' &&
          person.label.trim().replace(/^@+/, '').trim()
      )
    )
      return null;
    if (media.length > 1) return 'CAROUSEL_ALBUM';
    if (!media[0]?.path) return 'MEDIA';
    return isVideo(media[0]) ? 'REEL' : 'IMAGE';
  }
  if (
    !invitees.some(
      (person) => typeof person?.id === 'string' && /^\d+$/.test(person.id)
    )
  )
    return null;
  if (postType === 'reel' && media.length === 1 && isVideo(media[0]))
    return 'REEL';
  if (postType === 'video' && isVideo(media[0])) return 'VIDEO';
  if (postType === 'story' && media.some(isVideo)) return 'STORY';
  return null;
}

export function sentInvitation(
  post: PublishedPost,
  provider: CollaborationPlatform
): SentInvitation | null {
  const { history: settings, title, confirmed } = publicationInvitations(post);
  if (!confirmed) return null;
  const media: Media[] = settings.media;
  const mediaType = eligibleMedia(
    provider,
    settings.post_type,
    settings.collaborators,
    media
  );
  if (
    !mediaType ||
    !(mediaType === 'STORY' ? /^\d+(_\d+)?$/ : /^\d+$/).test(post.releaseId)
  )
    return null;
  // Only videos receive Story invitations. Postiz records the last published
  // Story's URL, which may point to an unrelated photo.
  const last = media[media.length - 1];
  const story = mediaType === 'STORY';
  const preview = story
    ? isVideo(last)
      ? last
      : media.find(isVideo)
    : media[0];
  const path = typeof preview?.path === 'string' ? preview.path : null;
  const thumbnail =
    typeof preview?.thumbnail === 'string' ? preview.thumbnail : null;
  // The Instagram publisher saves the profile as a fallback when the
  // permalink read fails. A single path segment cannot identify a post.
  const profile =
    provider === 'instagram' &&
    /^https?:\/\/(?:www\.)?instagram\.com\/[^/?#]+\/?(?:[?#]|$)/i.test(
      post.releaseURL || ''
    );
  return {
    postId: post.releaseId,
    publishedAt: post.publishedAt.toISOString(),
    caption:
      stripHtmlValidation('normal', post.content, false, true).trim() ||
      title ||
      post.title ||
      '',
    mediaType,
    thumbnailUrl: thumbnail || (isVideo(preview) ? null : path),
    ...(path && isVideo(preview) && { videoUrl: path }),
    ...(path && thumbnail && !isVideo(preview) && { imageUrl: path }),
    // Only Instagram carousels group multiple items into the same invitation.
    ...(mediaType === 'CAROUSEL_ALBUM' && {
      additionalMediaUrls: media
        .slice(1)
        .flatMap(({ path }) =>
          typeof path === 'string' && path ? [path] : []
        ),
    }),
    permalink:
      profile || (story && preview !== last) ? null : post.releaseURL || null,
  };
}

export function readSentCursor(cursor: string) {
  if (typeof cursor !== 'string' || !/^[\w-]{1,512}$/.test(cursor))
    throw new BadRequestException();
  const [time, id, extra] = Buffer.from(cursor, 'base64url')
    .toString()
    .split('/');
  const publishedAt = new Date(time);
  if (
    !id ||
    !/^[\w-]+$/.test(id) ||
    extra !== undefined ||
    !Number.isFinite(publishedAt.getTime()) ||
    publishedAt.toISOString() !== time
  )
    throw new BadRequestException();
  return { publishedAt, id };
}

export function sentCursor(post: PublishedPost) {
  return Buffer.from(post.publishedAt.toISOString() + '/' + post.id).toString(
    'base64url'
  );
}

type Collaborator = FacebookCollaboratorIds & {
  username?: string;
  name?: string;
  invite_status?: string;
};

function pageName(name: unknown) {
  return typeof name === 'string' ? name.trim() : '';
}

function savedPages(post: PublishedPost) {
  const pages = new Map<string, string>();
  for (const page of publicationInvitations(post).history.collaborators) {
    if (typeof page?.id !== 'string' || !/^\d+$/.test(page.id)) continue;
    pages.set(page.id, pageName(page.name) || pages.get(page.id) || '');
  }
  return pages;
}

// The documented Facebook status edge is only available for Reels.
export function unqueryableCollaborators(
  post: PublishedPost
): SentInvitationDetail {
  return {
    queryable: false,
    collaborators: Array.from(
      savedPages(post),
      ([facebookPageId, counterpartyName]) => ({
        counterpartyName,
        facebookPageId,
        status: null,
      })
    ),
  };
}

export function liveCollaborators(
  data: Collaborator[],
  post: PublishedPost,
  provider: CollaborationPlatform
): SentInvitationDetail {
  const facebook = provider === 'facebook';
  if (
    !Array.isArray(data) ||
    data.some((entry) => !entry || typeof entry !== 'object')
  )
    throw new BadGatewayException();
  const saved = savedPages(post);
  return {
    queryable: true,
    collaborators: data
      .filter((entry) => facebook || entry.invite_status !== 'Declined')
      .map((entry) => {
        const facebookPageId = facebook
          ? facebookCollaboratorId(entry)
          : undefined;
        const name = facebook
          ? pageName(entry.name) ||
            (facebookPageId && saved.get(facebookPageId))
          : entry.username;
        const status = entry.invite_status;
        return {
          counterpartyName: typeof name === 'string' ? name : '',
          ...(facebookPageId && { facebookPageId }),
          status:
            status === 'Pending' ||
            status === 'Accepted' ||
            (facebook && status === 'Declined')
              ? status
              : null,
        };
      }),
  };
}
