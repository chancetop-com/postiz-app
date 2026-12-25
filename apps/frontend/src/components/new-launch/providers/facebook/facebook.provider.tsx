'use client';

import {
  PostComment,
  withProvider,
} from '@gitroom/frontend/components/new-launch/providers/high.order.provider';
import {
  FacebookDto,
  FACEBOOK_PRESETS,
} from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/facebook.dto';
import { getPresetBackground } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.background';
import { Input } from '@gitroom/react/form/input';
import { Select } from '@gitroom/react/form/select';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { FacebookPreview } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.preview';
import { LocationSelector } from '@gitroom/frontend/components/new-launch/providers/location.selector';
import { FacebookManualLocation } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.manual.location';
import { FacebookCollaborators } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.collaborators';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useEffect } from 'react';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import {
  AutoLinkPreviewNote,
  useAutoLinkPreviewUrl,
} from '@gitroom/frontend/components/new-launch/providers/link.preview.card';

const postType = [
  {
    value: 'post',
    label: 'Post',
  },
  {
    value: 'video',
    label: 'Video',
  },
  {
    value: 'reel',
    label: 'Reel',
  },
  {
    value: 'story',
    label: 'Story',
  },
];

export const FacebookSettings = () => {
  const t = useT();
  const { register, watch, setValue } = useSettings();
  const { value } = useIntegration();
  const postCurrentType = watch('post_type');
  const preset = watch('text_format_preset_id');
  const location = watch('location');

  const isReel = postCurrentType === 'reel';
  const isVideo = postCurrentType === 'video';
  const isStory = postCurrentType === 'story';
  const autoLink = useAutoLinkPreviewUrl(!isStory);
  const mediaItems = (value || []).flatMap((item) => item.image || []);
  const hasVideo = mediaItems.some((item) => hasExtension(item.path, 'mp4'));
  // AI disclosure and Location apply to every Story item: photos take them
  // on the unpublished Photo upload and the Story post, videos at the Story
  // finish. Collaborators are only meaningful for video Story items.
  const storyWithoutVideo = isStory && !hasVideo;
  const collaboratorsAvailable = isReel || isVideo || (isStory && hasVideo);

  // Facebook background presets only render on text-only Page posts (no media).
  const hasMedia = mediaItems.length > 0;
  const presetAvailable =
    !isStory && postCurrentType !== 'reel' && !isVideo && !hasMedia;
  const selectedBg = getPresetBackground(preset);

  // Clear any selected background when it can no longer apply (story / media),
  // so a stray combination never reaches the provider.
  useEffect(() => {
    if (!presetAvailable && preset) {
      setValue('text_format_preset_id', '');
    }
  }, [presetAvailable, preset, setValue]);

  return (
    <>
      <div className="pt-[20px]">
        <Select
          label="Post Type"
          {...register('post_type', {
            value: 'post',
          })}
        >
          <option value="">
            {t('select_post_type', 'Select Post Type...')}
          </option>
          {postType.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </Select>
      </div>

      {!isStory && (
        <>
          <Input
            label={t(
              'link_preview_url',
              'Link preview URL (only for posts without media)'
            )}
            {...register('url')}
          />
          {autoLink && <AutoLinkPreviewNote />}
          <Input
            label={'Video Title (only for video Post or Reel)'}
            {...register('title')}
          />
        </>
      )}

      <>
        <div className="mb-[18px]">
          <Checkbox
            label={t(
              'facebook_made_with_ai',
              'Made with AI (text, photo posts, videos, Reels, and Stories)'
            )}
            {...register('made_with_ai')}
          />
        </div>
        <div className="mb-[18px]">
          <LocationSelector
            label={t('tiktok_location_label', 'Location')}
            value={location}
            searchFunction="searchPages"
            searchEmptyMessage={t(
              'facebook_location_search_empty',
              'No Facebook Pages with location data matched this search. Enter the Location ID manually instead.'
            )}
            searchPermissionMessage={t(
              'facebook_location_search_no_permission',
              'Page search is unavailable because this app has not been approved for Facebook public Page metadata access. Enter the Location ID manually instead.'
            )}
            searchErrorMessage={t(
              'facebook_location_search_error',
              'Facebook Page search could not be completed right now. Enter the Location ID manually instead.'
            )}
            manualEntry={{
              tabLabel: t(
                'facebook_location_mode_manual_id',
                'Enter Location ID'
              ),
              renderForm: ({ onSelect, onCancel }) => (
                <FacebookManualLocation
                  onSelect={onSelect}
                  onCancel={onCancel}
                />
              ),
            }}
            {...register('location')}
          />
        </div>
      </>

      {collaboratorsAvailable && (
        <div className="mb-[18px]">
          <FacebookCollaborators
            label={t('facebook_collaborators_label', 'Collaborators')}
            {...register('collaborators', { value: [] })}
          />
          <div className="text-[12px] opacity-70 mt-[8px]">
            {t(
              isVideo
                ? 'facebook_collaborators_note_video'
                : 'facebook_collaborators_note',
              isVideo
                ? 'Each selected Page is invited to the video right after it is published. Publishing does not wait for the Page to accept the invitation.'
                : 'Each selected Page is invited before the post is published. Publishing does not wait for the Page to accept the invitation.'
            )}
          </div>
        </div>
      )}

      {storyWithoutVideo && (
        <div className="text-[12px] opacity-70 mb-[18px]">
          {t(
            'facebook_story_collaborators_video_only',
            'Collaborators apply only to video Story items; photo Story items are never invited.'
          )}
        </div>
      )}

      {presetAvailable && (
        <>
          <Select
            label="Background (applies to text-only posts shorter than 130 characters, without a link preview URL)"
            hideErrors
            {...register('text_format_preset_id')}
            style={
              selectedBg
                ? { background: selectedBg.background, color: selectedBg.text }
                : undefined
            }
          >
            <option
              value=""
              style={{ background: '#ffffff', color: '#1c1e21' }}
            >
              {t('facebook_background_none', 'None (plain text)')}
            </option>
            {FACEBOOK_PRESETS.map((item) => {
              const bg = getPresetBackground(item.id);
              return (
                <option
                  key={item.id}
                  value={item.id}
                  style={
                    bg
                      ? { backgroundColor: bg.backgroundColor, color: bg.text }
                      : undefined
                  }
                >
                  {item.name}
                </option>
              );
            })}
          </Select>
          <div className="text-[12px] opacity-70 mt-[8px]">
            {t(
              'facebook_background_note',
              'Unofficial list: the colors shown are approximate, an unsupported background is dropped (published as plain text)'
            )}
          </div>
        </>
      )}
    </>
  );
};

export default withProvider<FacebookDto>({
  postComment: PostComment.COMMENT,
  minimumCharacters: [],
  SettingsComponent: FacebookSettings,
  CustomPreviewComponent: FacebookPreview,
  dto: FacebookDto,
  maximumCharacters: 63206,
});
