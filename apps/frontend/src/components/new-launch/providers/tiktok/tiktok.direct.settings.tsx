'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import {
  allowsBrandedContent,
  directPostIssue,
  tikTokAccount,
  tikTokInteractions,
  TikTokIssue,
} from '@gitroom/helpers/utils/tiktok.direct';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { Input } from '@gitroom/react/form/input';
import { SelectControl } from '@gitroom/react/form/select';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { TikTokReviewContext, tikTokIssueText } from './tiktok.review';
import { useTikTokCreator, useVideoSeconds } from './use.tiktok.creator';

const defaults = {
  content_posting_method: 'DIRECT_POST',
  privacy_level: '',
  comment: false,
  duet: false,
  stitch: false,
  brand_organic_toggle: false,
  brand_content_toggle: false,
  autoAddMusic: 'no',
};

export function TikTokDirectSettings() {
  const { value } = useIntegration();
  const { getValues, register, watch, setValue } = useSettings();
  const t = useT();
  const path = value?.[0]?.image?.[0]?.path;
  const video = hasExtension(path, 'mp4');
  const upload = watch('content_posting_method') === 'UPLOAD';

  useEffect(() => {
    // UPLOAD and photo posts don't render the video controls, but those
    // booleans are still required by the shared settings DTO.
    for (const [name, initial] of Object.entries(defaults)) {
      if (getValues(name) == null) setValue(name, initial);
    }
    if (getValues('disclose') == null) {
      setValue(
        'disclose',
        !!(
          getValues('brand_content_toggle') || getValues('brand_organic_toggle')
        )
      );
    }
  }, [getValues, setValue]);

  return (
    <div className="flex flex-col gap-[14px] text-[14px]">
      <label>
        {t('tiktok_direct_method', 'Posting method')}
        <SelectControl
          className="w-full"
          {...register('content_posting_method')}
        >
          <option value="DIRECT_POST">
            {t(
              'post_content_directly_to_tiktok',
              'Post content directly to TikTok'
            )}
          </option>
          <option value="UPLOAD">
            {t(
              'upload_content_to_tiktok_without_posting',
              'Upload content to TikTok without posting it'
            )}
          </option>
        </SelectControl>
      </label>
      {path && !video && (
        <Input
          label={t('title', 'Title')}
          {...register('title')}
          maxLength={90}
        />
      )}
      {upload ? (
        <div>
          {video
            ? t(
                'tiktok_restriction_upload_video',
                'TikTok does not accept a title or message for an inbox video. Add text in the TikTok app.'
              )
            : t(
                'tiktok_direct_inbox',
                'Finish publishing from your TikTok inbox.'
              )}
        </div>
      ) : (
        <DirectFields path={path} />
      )}
      <div className={upload && video ? 'invisible h-0 overflow-hidden' : ''}>
        <Checkbox
          variant="hollow"
          label={t('made_with_ai', 'Made with AI')}
          {...register('made_with_ai', { value: false })}
        />
      </div>
    </div>
  );
}

function DirectFields({ path }: { path?: string }) {
  const { integration } = useIntegration();
  const {
    getValues,
    register,
    setValue,
    watch,
    setError,
    clearErrors,
    formState,
  } = useSettings();
  const t = useT();
  const report = useContext(TikTokReviewContext);
  const id = integration?.id;
  const account = integration && tikTokAccount(integration);
  const { data, error, isValidating, mutate } = useTikTokCreator(id, account);
  const creator =
    !isValidating && !error && data && 'creator' in data
      ? data.creator
      : undefined;
  const media = useMediaDirectory();
  const video = hasExtension(path, 'mp4');
  const seconds = useVideoSeconds(path && video ? media.set(path) : undefined);
  const audience = watch('privacy_level') || '';
  const disclose = !!watch('disclose');
  const organic = !!watch('brand_organic_toggle');
  const branded = disclose && !!watch('brand_content_toggle');
  const privacyRef = useRef<HTMLSelectElement>(null);
  const fieldId = useId();
  const pendingFocus = useRef(false);
  const [attempt, setPrivacyError] = useState<{
    issue: 'privacy' | 'audience';
  }>();
  const privacyError =
    attempt?.issue ||
    (formState.errors.privacy_level?.type === 'audience'
      ? 'audience'
      : undefined);
  const options = creator?.privacy_level_options ?? [];
  const noBrandAudience = !options.some(allowsBrandedContent);
  const restricted =
    noBrandAudience || (!!audience && !allowsBrandedContent(audience));
  const reason = tikTokIssueText(t, 'branded');
  const permissions = useMemo(
    () => tikTokInteractions(video, creator),
    [video, creator]
  );

  useEffect(() => {
    if (!creator) return;
    if (audience && !creator.privacy_level_options.includes(audience)) {
      setValue('privacy_level', '');
      setValue('audience_for', '');
      setError('privacy_level', { type: 'audience' });
    }
    for (const { field, visible, disabled } of permissions) {
      if ((!visible || disabled) && getValues(field)) {
        setValue(field, false);
      }
    }
  }, [audience, creator, getValues, setValue, setError, permissions]);

  // Switching to another account can temporarily disable the field while
  // its fresh permissions load. Focus only after the active portal is ready.
  useEffect(() => {
    if (!attempt || !creator || !pendingFocus.current) return;
    const frame = requestAnimationFrame(() => {
      const select = privacyRef.current;
      if (!select || select.disabled) return;
      select.focus();
      pendingFocus.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [attempt, creator]);

  const correct = useCallback(
    (issue?: TikTokIssue) => {
      if (issue === 'privacy' || issue === 'audience') {
        setValue('privacy_level', '');
        setValue('audience_for', '');
        pendingFocus.current = true;
        setPrivacyError({ issue });
      }
      if (issue && !['privacy', 'disclosure', 'branded'].includes(issue))
        void mutate();
    },
    [mutate, setPrivacyError, setValue]
  );

  const issue = directPostIssue(
    {
      privacy_level: audience,
      disclose,
      brand_content_toggle: branded,
      brand_organic_toggle: organic,
    },
    video,
    creator
  );
  const loading = t(
    'tiktok_direct_loading',
    'Checking TikTok posting permissions…'
  );
  const unavailable = error
    ? 'unavailable'
    : data && 'error' in data
    ? data.error
    : undefined;
  let blocked: string | undefined;
  if (isValidating) blocked = loading;
  else if (unavailable) blocked = tikTokIssueText(t, unavailable);
  else if (!creator) blocked = loading;
  else if (branded && noBrandAudience) blocked = reason;
  else if (issue && issue !== 'privacy' && issue !== 'audience')
    blocked = tikTokIssueText(t, issue);
  else if (video && seconds === undefined)
    blocked = t('tiktok_direct_measuring', 'Checking video duration…');
  else if (video && !seconds) blocked = tikTokIssueText(t, 'duration');
  else if (seconds && seconds > creator.max_video_post_duration_sec)
    blocked = tikTokIssueText(t, 'tooLong');

  useLayoutEffect(() => {
    if (!id) return;
    report(id, { blocked, branded, correct });
    return () => report(id);
  }, [id, blocked, branded, correct, report]);

  const labels = {
    PUBLIC_TO_EVERYONE: t('public_to_everyone', 'Public to everyone'),
    MUTUAL_FOLLOW_FRIENDS: t('mutual_follow_friends', 'Mutual follow friends'),
    FOLLOWER_OF_CREATOR: t('follower_of_creator', 'Follower of creator'),
    SELF_ONLY: t('self_only', 'Self only'),
  };
  const interactions = {
    comment: t('label_comments', 'Allow Comments'),
    duet: t('label_duet', 'Allow Duet'),
    stitch: t('label_stitch', 'Allow Stitch'),
  };
  return (
    <>
      {creator && (
        <div>
          <strong>{creator.creator_nickname}</strong> @
          {creator.creator_username}
          {video && (
            <div>
              {t('tiktok_direct_duration_label', 'Video duration')}{' '}
              {seconds ? Math.ceil(seconds * 1000) / 1000 : '—'} /{' '}
              {creator.max_video_post_duration_sec} s
            </div>
          )}
        </div>
      )}
      {blocked && (
        <div role="status" className="text-[13px]">
          {blocked}{' '}
          {!!unavailable && !isValidating && (
            <button
              type="button"
              className="underline"
              onClick={() => void mutate()}
            >
              {t('retry', 'Retry')}
            </button>
          )}
        </div>
      )}
      <div>
        <label htmlFor={fieldId}>
          {t('tiktok_direct_who', 'Who can see this post?')}
        </label>
        <SelectControl
          className="w-full"
          ref={privacyRef}
          name="privacy_level"
          id={fieldId}
          disabled={!creator}
          aria-invalid={!!privacyError}
          aria-describedby={fieldId + '-help'}
          value={options.includes(audience) ? audience : ''}
          onChange={(event) => {
            setValue('privacy_level', event.target.value, {
              shouldDirty: true,
              shouldValidate: true,
            });
            setValue('audience_for', event.target.value ? account : '');
            clearErrors('privacy_level');
            setPrivacyError(undefined);
          }}
        >
          <option value="">
            {t('tiktok_direct_select', 'Select who can see this post')}
          </option>
          {options.map((option) => {
            const disabled = branded && !allowsBrandedContent(option);
            return (
              <option
                key={option}
                value={option}
                disabled={disabled}
                title={disabled ? reason : undefined}
              >
                {labels[option]}
              </option>
            );
          })}
        </SelectControl>
        <div id={fieldId + '-help'} className="text-[13px]">
          {privacyError && (
            <div role="alert" className="text-red-400">
              {tikTokIssueText(t, privacyError)}
            </div>
          )}
          {branded && <div>{reason}</div>}
        </div>
      </div>
      <div className="flex flex-col gap-[10px]">
        {permissions.map(({ field, visible, disabled }) => {
          if (!visible) return null;
          return (
            <div key={field}>
              <Checkbox
                variant="hollow"
                name={field}
                label={interactions[field]}
                disabled={disabled}
              />
              {disabled && creator && (
                <div className="text-[12px]">
                  {t(
                    'tiktok_direct_disabled',
                    'Disabled in this TikTok account’s settings.'
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {path && !video && (
        <label>
          {t('tiktok_direct_auto_music', 'Automatically add music')}
          <SelectControl className="w-full" {...register('autoAddMusic')}>
            <option value="no">{t('no', 'No')}</option>
            <option value="yes">{t('yes', 'Yes')}</option>
          </SelectControl>
        </label>
      )}
      <Checkbox
        variant="hollow"
        name="disclose"
        label={t('tiktok_direct_disclose', 'Disclose commercial content')}
        onChange={({ target }) => {
          if (!target.value) {
            setValue('brand_content_toggle', false);
            setValue('brand_organic_toggle', false);
          }
        }}
      />
      <p>
        {t(
          'tiktok_direct_explain',
          'Turn this on if your post promotes yourself, a brand, goods or services.'
        )}
      </p>
      {disclose && (
        <div className="space-y-2 rounded-[10px] bg-newBgColorInner p-[12px]">
          <Checkbox
            variant="hollow"
            name="brand_organic_toggle"
            label={t('label_your_brand', 'Your brand')}
          />
          <p>
            {t(
              'you_are_promoting_yourself',
              'You are promoting yourself or your own brand.'
            )}
          </p>
          <div title={restricted ? reason : undefined}>
            <Checkbox
              variant="hollow"
              name="brand_content_toggle"
              label={t('label_branded_content', 'Branded content')}
              disabled={restricted && !branded}
            />
          </div>
          <p>
            {t(
              'you_are_promoting_another_brand',
              'You are promoting another brand or a third party.'
            )}
          </p>
          {restricted && !branded && <p>{reason}</p>}
          {(organic || branded) && (
            <strong>
              {branded
                ? t(
                    'tiktok_direct_paid',
                    'Your photo/video will be labeled as “Paid partnership”.'
                  )
                : t(
                    'tiktok_direct_organic',
                    'Your photo/video will be labeled as “Promotional content”.'
                  )}
            </strong>
          )}
        </div>
      )}
    </>
  );
}
