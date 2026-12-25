'use client';

import {
  PostComment,
  withProvider,
} from '@gitroom/frontend/components/new-launch/providers/high.order.provider';
import { FC } from 'react';
import { useSyncLegacyAiDisclosure } from '@gitroom/frontend/components/new-launch/providers/use.sync.legacy.ai.disclosure';
import clsx from 'clsx';
import { Select } from '@gitroom/react/form/select';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { InstagramDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/instagram.dto';
import { InstagramCollaboratorsTags } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.tags';
import { InstagramAudioSelector } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.audio';
import { LocationSelector } from '@gitroom/frontend/components/new-launch/providers/location.selector';
import { InstagramManualLocation } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.manual.location';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { InstagramPreview } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.preview';
const postType = [
  {
    value: 'post',
    label: 'Post / Reel',
  },
  {
    value: 'story',
    label: 'Story',
  },
];

const graduationStrategies = [
  {
    value: 'MANUAL',
    label: 'Manual',
  },
  {
    value: 'SS_PERFORMANCE',
    label: 'Auto (based on performance)',
  },
];
const InstagramCollaborators: FC<{
  values?: any;
}> = (props) => {
  const t = useT();
  const { watch, register, setValue } = useSettings();
  const { integration } = useIntegration();
  const postCurrentType = watch('post_type');
  const location = watch('location');
  const isTrialReel = watch('is_trial_reel');
  useSyncLegacyAiDisclosure();
  // The Audio API and the paid partnership label are only available with
  // Facebook Login, not Instagram Login
  const isFacebookLogin = integration?.identifier === 'instagram';
  const isStory = postCurrentType === 'story';
  return (
    <>
      <Select
        label="Post Type"
        {...register('post_type', {
          value: 'post',
        })}
      >
        <option value="">{t('select_post_type', 'Select Post Type...')}</option>
        {postType.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>

      {integration?.identifier === 'instagram' && (
        <div
          className={clsx(
            isStory ? 'invisible h-0 overflow-hidden' : 'mt-[18px]'
          )}
        >
          <LocationSelector
            label={t('tiktok_location_label', 'Location')}
            value={location}
            searchEmptyMessage={t(
              'instagram_location_search_empty',
              'No Facebook Pages with location data matched this search. Enter the Location ID manually instead.'
            )}
            searchPermissionMessage={t(
              'instagram_location_search_no_permission',
              'Page search is unavailable because this app has not been approved for Facebook public Page metadata access. Enter the Location ID manually instead.'
            )}
            searchErrorMessage={t(
              'instagram_location_search_error',
              'Facebook Page search could not be completed right now. Enter the Location ID manually instead.'
            )}
            manualEntry={{
              tabLabel: t(
                'instagram_location_mode_manual_id',
                'Enter Location ID'
              ),
              renderForm: ({ onSelect, onCancel }) => (
                <InstagramManualLocation
                  onSelect={onSelect}
                  onCancel={onCancel}
                />
              ),
            }}
            {...register('location')}
          />
        </div>
      )}

      {!isStory && (
        <div className="mt-[18px]">
          <InstagramCollaboratorsTags
            label="Collaborators (max 3) - accounts can't be private"
            {...register('collaborators', {
              value: [],
            })}
          />
        </div>
      )}

      {postCurrentType === 'post' && (
        <div className="mt-[18px]">
          <InstagramAudioSelector
            label={t(
              'instagram_audio_label',
              'Audio (Reels only - single video)'
            )}
            disabled={!isFacebookLogin}
            {...register('audio')}
          />
        </div>
      )}

      <div className="mt-[18px]">
        <Checkbox
          {...register('made_with_ai', {
            value: false,
          })}
          label={t('made_with_ai', 'Made with AI')}
        />
      </div>

      {isFacebookLogin && (
        <div className="mt-[18px]">
          <Checkbox
            label={t('label_paid_partnership', 'Paid partnership')}
            {...register('paid_partnership')}
          />
        </div>
      )}

      {postCurrentType === 'post' && (
        <div className="mt-[18px] flex flex-col gap-[18px]">
          <Checkbox
            {...register('is_trial_reel', {
              value: false,
            })}
            label={t('trial_reel', 'Trial Reel (share only to non-followers first)')}
          />

          {isTrialReel && (
            <Select
              label="Graduation Strategy"
              {...register('graduation_strategy', {
                value: 'MANUAL',
              })}
            >
              {graduationStrategies.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}
    </>
  );
};
export default withProvider<InstagramDto>({
  postComment: PostComment.COMMENT,
  minimumCharacters: [],
  SettingsComponent: InstagramCollaborators,
  CustomPreviewComponent: InstagramPreview,
  dto: InstagramDto,
  maximumCharacters: 2200,
  comments: 'no-media'
});
