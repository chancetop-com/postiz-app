import {
  isFacebookUsername,
  isInstagramUsername,
  isTikTokUsername,
} from '@gitroom/helpers/utils/profile.username';
import type { ReactNode } from 'react';

type Profile =
  | { instagramUsername: string | undefined }
  | { facebookUsername: string | undefined }
  | { tiktokUsername: string | undefined }
  | { facebookPageId: string | undefined };

export function profileByUsername(
  platform: string,
  username?: string,
  scopedId?: string
): Profile {
  const handle = username?.replace(/^@/, '');
  const publicName = handle !== scopedId ? handle : undefined;
  if (platform === 'facebook') return { facebookUsername: publicName };
  if (platform === 'tiktok-business') return { tiktokUsername: publicName };
  return {
    instagramUsername:
      platform === 'instagram' || platform === 'instagram-standalone'
        ? publicName
        : undefined,
  };
}

function profileUrl(profile: Profile) {
  if ('instagramUsername' in profile) {
    const username = profile.instagramUsername;
    return isInstagramUsername(username)
      ? `https://www.instagram.com/${username}/`
      : null;
  }
  if ('facebookUsername' in profile) {
    const username = profile.facebookUsername;
    return isFacebookUsername(username)
      ? `https://www.facebook.com/${username}/`
      : null;
  }
  if ('tiktokUsername' in profile) {
    const username = profile.tiktokUsername;
    return isTikTokUsername(username)
      ? `https://www.tiktok.com/@${username}`
      : null;
  }
  const id = profile.facebookPageId;
  return typeof id === 'string' && /^[1-9][0-9]*$/.test(id)
    ? `https://www.facebook.com/${id}/`
    : null;
}

export function SocialProfileLink(
  props: Profile & {
    children: ReactNode;
    tooltip?: { 'data-tooltip-id': string; 'data-tooltip-content': string };
  }
) {
  const href = profileUrl(props);
  if (!href) return <>{props.children}</>;
  return (
    <a
      href={href}
      {...props.tooltip}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-btnPrimary"
    >
      {props.children}
    </a>
  );
}
