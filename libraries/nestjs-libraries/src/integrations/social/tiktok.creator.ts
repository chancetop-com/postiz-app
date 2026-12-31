import {
  directPostIssue,
  DirectOptions,
  tikTokAudiences,
  TikTokCreatorResult,
  TikTokIssue,
} from '@gitroom/helpers/utils/tiktok.direct';

// A quota or posting ban can come back as HTTP 200. Only expose display
// fields and known errors, never return TikTok's raw response to the editor.
export async function queryTikTokCreator(
  token: string
): Promise<TikTokCreatorResult> {
  try {
    const response = await fetch(
      'https://open.tiktokapis.com/v2/post/publish/creator_info/query/',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        signal: AbortSignal.timeout(10000),
      }
    );
    const { data, error } = await response.json();
    if (
      response.status === 401 ||
      ['access_token_invalid', 'scope_not_authorized'].includes(error?.code)
    ) {
      return { error: 'reconnect' };
    }
    if (
      response.status === 429 ||
      [
        'spam_risk_too_many_posts',
        'spam_risk_user_banned_from_posting',
        'reached_active_user_cap',
        'rate_limit_exceeded',
      ].includes(error?.code)
    )
      return { error: 'limited' };
    if (!response.ok || error?.code !== 'ok' || !data)
      return { error: 'unavailable' };

    const {
      creator_nickname,
      creator_username,
      comment_disabled,
      duet_disabled,
      stitch_disabled,
      max_video_post_duration_sec,
      privacy_level_options,
    } = data;
    if (
      typeof creator_nickname !== 'string' ||
      !creator_nickname.trim() ||
      typeof creator_username !== 'string' ||
      !creator_username.trim() ||
      !Array.isArray(privacy_level_options) ||
      ![comment_disabled, duet_disabled, stitch_disabled].every(
        (v) => typeof v === 'boolean'
      ) ||
      !Number.isFinite(max_video_post_duration_sec) ||
      max_video_post_duration_sec <= 0
    )
      return { error: 'unavailable' };
    const options = tikTokAudiences.filter((p) =>
      privacy_level_options.includes(p)
    );
    if (!options.length) return { error: 'unavailable' };
    return {
      creator: {
        creator_nickname,
        creator_username,
        comment_disabled,
        duet_disabled,
        stitch_disabled,
        max_video_post_duration_sec,
        privacy_level_options: options,
      },
    };
  } catch {
    return { error: 'unavailable' };
  }
}

export async function checkTikTokPermissions(
  token: string,
  account: string,
  settings: DirectOptions,
  video: boolean
): Promise<{ issue: TikTokIssue } | { maxSeconds: number }> {
  const invalid = directPostIssue(settings, video);
  if (invalid) return { issue: invalid };
  // Old drafts and jobs may contain the old automatic PUBLIC selection.
  if (!settings.audience_for) return { issue: 'privacy' };
  if (settings.audience_for !== account) return { issue: 'account' };
  const result = await queryTikTokCreator(token);
  if ('error' in result) return { issue: result.error };
  const issue = directPostIssue(settings, video, result.creator);
  return issue
    ? { issue }
    : { maxSeconds: result.creator.max_video_post_duration_sec };
}
