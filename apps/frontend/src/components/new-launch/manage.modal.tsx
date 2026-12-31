'use client';
import { TikTokPostStatus } from './providers/tiktok/tiktok.post.status';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import {
  directPostIssue,
  TikTokIssue,
} from '@gitroom/helpers/utils/tiktok.direct';
import {
  TikTokConsent,
  TikTokReviewContext,
  TikTokTarget,
  tikTokIssueText,
  useTikTokReviews,
} from './providers/tiktok/tiktok.review';
import { canSelectForNewPost, mergeTemplatePosts } from './channel-selection';

import React, {
  FC,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AddEditModalProps } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { isBrowserChannel } from '@gitroom/helpers/utils/browser-publishing';
import { PicksSocialsComponent } from '@gitroom/frontend/components/new-launch/picks.socials.component';
import { EditorWrapper } from '@gitroom/frontend/components/new-launch/editor';
import { SelectCurrent } from '@gitroom/frontend/components/new-launch/select.current';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';
import {
  Providers,
  ShowAllProviders,
} from '@gitroom/frontend/components/new-launch/providers/show.all.providers';
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import {
  DatePicker,
  DatePickerPanel,
} from '@gitroom/frontend/components/launches/helpers/date.picker';
import { useShallow } from 'zustand/react/shallow';
import { RepeatComponent } from '@gitroom/frontend/components/launches/repeat.component';
import {
  Check,
  TagsComponent,
} from '@gitroom/frontend/components/launches/tags.component';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { capitalize, sortBy } from 'lodash';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { CopilotPopup } from '@copilotkit/react-ui';
import { DummyCodeComponent } from '@gitroom/frontend/components/new-launch/dummy.code.component';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';
import {
  SettingsIcon,
  SettingsOutlineIcon,
  ChevronDownIcon,
  CloseIcon,
  TrashIcon,
  DropdownArrowSmallIcon,
  PlusIcon,
  EyeIcon,
  TagIcon,
  RepeatIcon,
} from '@gitroom/frontend/components/ui/icons';
import {
  MobileTopBar,
  MobileTopBarAction,
} from '@gitroom/frontend/components/new-launch/mobile.top.bar';
import {
  BottomSheet,
  BottomSheetButton,
  BottomSheetHeader,
  BottomSheetRow,
} from '@gitroom/frontend/components/ui/bottom.sheet.component';
import { useHasScroll } from '@gitroom/frontend/components/ui/is.scroll.hook';
import { useShortlinkPreference } from '@gitroom/frontend/components/settings/shortlink-preference.component';
import dayjs from 'dayjs';
import { Button } from '@gitroom/react/form/button';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useClickOutside } from '@mantine/hooks';
import {
  MediaSettingsSection,
  useMediaSettingsValues,
} from '@gitroom/frontend/components/new-launch/media.settings.section';

function postContent(value: {
  content: string;
  delay?: number;
  media?: {
    id: string;
    path: string;
    alt?: string;
    thumbnail?: string;
    thumbnailTimestamp?: number;
  }[];
}) {
  return {
    content: value.content,
    delay: value.delay || 0,
    image: (value.media || []).map(
      ({ id, path, alt, thumbnail, thumbnailTimestamp }) => ({
        id,
        path,
        alt,
        thumbnail,
        thumbnailTimestamp,
      })
    ),
  };
}

export const ManageModal: FC<AddEditModalProps & {
  sharedPostIds: Record<string, Record<string, string>>;
}> = (props) => {
  const t = useT();
  const fetch = useFetch();
  const ref = useRef(null);
  const existingData = useExistingData();
  const [loading, setLoading] = useState(false);
  const toaster = useToaster();
  const modal = useModals();
  const [showSettings, setShowSettings] = useState(false);
  // Wait for the portal target. Mounting into a detached node first runs
  // each provider's initial permission query twice.
  const [settingsHost, setSettingsHost] = useState<HTMLDivElement | null>(null);
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [mobileSheet, setMobileSheet] = useState<
    'channels' | 'settings' | 'tags' | 'repeat' | 'date' | null
  >(null);
  const [showPostNow, setShowPostNow] = useState(false);
  const postNowRef = useClickOutside<HTMLDivElement>(() => {
    setShowPostNow(false);
  });
  const { data: shortlinkPreferenceData } = useShortlinkPreference();

  const { addEditSets, mutate, customClose, dummy, onClose } = props;

  const {
    selectedIntegrations,
    hide,
    date,
    setDate,
    repeater,
    setRepeater,
    tags,
    setTags,
    integrations,
    setSelectedIntegrations,
    locked,
    current,
    activateExitButton,
    setHide,
    channelDates,
    setChannelDate,
    stripLinks,
  } = useLaunchStore(
    useShallow((state) => ({
      hide: state.hide,
      setHide: state.setHide,
      date: state.date,
      setDate: state.setDate,
      channelDates: state.channelDates,
      setChannelDate: state.setChannelDate,
      current: state.current,
      repeater: state.repeater,
      setRepeater: state.setRepeater,
      tags: state.tags,
      setTags: state.setTags,
      selectedIntegrations: state.selectedIntegrations,
      integrations: state.integrations,
      setSelectedIntegrations: state.setSelectedIntegrations,
      locked: state.locked,
      activateExitButton: state.activateExitButton,
      stripLinks: state.stripLinks,
    }))
  );
  // the other channels of an existing post show and move only their own date
  const channelDate = channelDates[current];
  const pickerDate = channelDate || date;
  const setPickerDate = useCallback(
    (newDate: dayjs.Dayjs) => {
      if (channelDate) {
        return setChannelDate(current, newDate);
      }

      setDate(newDate);
    },
    [channelDate, current]
  );

  // the date sheet applies its changes only on save
  const [dateDraft, setDateDraft] = useState(date);

  // the channels the post already has, each with its own post, in the order
  // of the channels at the top of the editor
  const existingPosts = sortBy(
    [existingData, ...(existingData.siblings || [])],
    (p) => integrations.findIndex((i) => i.id === p.integration)
  );
  // the channel in view, or the one that was opened
  const channel =
    existingPosts.find((p) => p.integration === current) || existingData;
  // the date of the channel already passed
  const passed = (p: (typeof existingPosts)[number]) =>
    dayjs().isAfter((channelDates[p.integration] || date).utc());
  // the channel is scheduled and still waits for the date it was saved with
  const waiting = (p: (typeof existingPosts)[number]) =>
    p.posts?.[0]?.state === 'QUEUE' &&
    dayjs().isBefore(dayjs.utc(p.posts[0].publishDate));
  // a channel of the post as the channels dialogs list it
  const channelRow = (p: (typeof existingPosts)[number]) => {
    const integration = integrations.find((i) => i.id === p.integration);
    const state = p.posts?.[0]?.state;
    return {
      id: p.integration,
      name: integration?.name,
      picture: integration?.picture,
      identifier: integration?.identifier,
      status:
        state === 'PUBLISHED'
          ? t('published', 'Published')
          : state === 'ERROR'
          ? t('channel_failed', 'Failed')
          : state === 'DRAFT'
          ? t('draft', 'Draft')
          : passed(p) && !waiting(p)
          ? t('channel_posting_now', 'Posting now')
          : t('scheduled', 'Scheduled'),
    };
  };

  useEffect(() => {
    if (hide) {
      setHide(false);
    }
  }, [hide]);

  const currentIntegrationText = useMemo(() => {
    if (current === 'global') {
      return (
        <div className="flex items-center gap-[10px]">
          <div className="relative mobile:hidden">
            <SettingsIcon size={15} className="text-white" />
          </div>
          <div>{t('settings', 'Settings')}</div>
        </div>
      );
    }

    const currentIntegration = integrations.find((p) => p.id === current)!;

    return (
      <div className="flex items-center gap-[10px]">
        {/* a brand mark can't be covered: the settings icon sits next to it,
            and on this colored bar it is the white version (see isBrandMark) */}
        <div
          className={clsx(
            'mobile:hidden',
            isBrandMark(currentIntegration.identifier)
              ? 'flex items-center gap-[6px]'
              : 'relative'
          )}
        >
          <PlatformIcon
            identifier={currentIntegration.identifier}
            size={20}
            white
            iconClassName="w-[20px] h-[20px] rounded-[4px]"
          />
          <SettingsIcon
            size={15}
            className={clsx(
              'text-white',
              !isBrandMark(currentIntegration.identifier) &&
                'absolute -end-[5px] -bottom-[5px]'
            )}
          />
        </div>
        <div>
          {currentIntegration.name} {t('channel_settings', 'Settings')}
        </div>
      </div>
    );
  }, [current]);

  const selectableChannels = useMemo(
    () => integrations.filter(canSelectForNewPost),
    [integrations]
  );

  const changeCustomer = useCallback(
    (customer: string) => {
      if (existingData.integration || locked) return;
      const neededIntegrations = selectableChannels.filter(
        (p) => p?.customer?.id === customer
      );
      setSelectedIntegrations(
        neededIntegrations.map((p) => ({
          settings: {},
          selectedIntegrations: p,
        }))
      );
    },
    [existingData.integration, locked, selectableChannels, setSelectedIntegrations]
  );

  const askClose = useCallback(async () => {
    if (!activateExitButton || dummy) {
      return;
    }

    if (
      await deleteDialog(
        t(
          'are_you_sure_you_want_to_close_this_modal_all_data_will_be_lost',
          'Are you sure you want to close this modal? (all data will be lost)'
        ),
        t('yes_close_it', 'Yes, close it!')
      )
    ) {
      if (customClose) {
        customClose();
        return;
      }
      (onClose || modal.closeAll)();
    }
  }, [activateExitButton, dummy]);

  const deletePost = useCallback(async () => {
    setLoading(true);
    if (existingData.siblings?.length) {
      const hasPublished = existingPosts.some(
        (p) => p.posts?.[0]?.state === 'PUBLISHED'
      );
      const groups = await new Promise<string[]>((resolve) => {
        modal.openModal({
          id: 'delete-post-channels',
          title: t('delete_post', 'Delete Post'),
          onClose: () => resolve([]),
          children: (
            <ChannelsChecklist
              description={
                <>
                  {t(
                    'delete_post_choose_channels',
                    'Choose the channels to delete it from.'
                  )}
                  {hasPublished && (
                    <div className="mt-[10px] text-[14px]">
                      {t(
                        'delete_published_post_note',
                        'A published post is removed from Postiz only and stays live where it was published.'
                      )}
                    </div>
                  )}
                </>
              }
              channels={existingPosts.map((p) => ({
                ...channelRow(p),
                checked: true,
              }))}
              needsChannel={true}
              confirmLabel={(ids) =>
                !ids.length
                  ? t('delete_post', 'Delete Post')
                  : ids.length === 1
                  ? t('delete_from_one_channel', 'Delete from 1 channel')
                  : t(
                      'delete_from_channels',
                      'Delete from {{channels}} channels',
                      { channels: ids.length }
                    )
              }
              onConfirm={(ids) => {
                modal.closeById('delete-post-channels');
                resolve(
                  existingPosts
                    .filter((p) => ids.includes(p.integration))
                    .map((p) => p.group!)
                );
              }}
            />
          ),
        });
      });

      if (!groups.length) {
        setLoading(false);
        return;
      }

      await Promise.all(
        groups.map((group) =>
          fetch(`/posts/${group}`, {
            method: 'DELETE',
          })
        )
      );
      mutate();
      (onClose || modal.closeAll)();
      return;
    }

    if (
      !(await deleteDialog(
        t(
          'are_you_sure_you_want_to_delete_post',
          'Are you sure you want to delete this post?'
        ) +
          (existingData.posts?.[0]?.state === 'PUBLISHED'
            ? ` ${t(
                'delete_this_published_post_note',
                'It is removed from Postiz only and stays live where it was published.'
              )}`
            : ''),
        t('yes_delete_it', 'Yes, delete it!')
      ))
    ) {
      setLoading(false);
      return;
    }
    await fetch(`/posts/${existingData.group}`, {
      method: 'DELETE',
    });
    mutate();
    (onClose || modal.closeAll)();
    return;
  }, [existingData, mutate, modal, integrations, date, channelDates]);

  const { reviews, report } = useTikTokReviews();
  const tikTokTargets: TikTokTarget[] = useMemo(() => {
    if (dummy || addEditSets) return [];
    return selectedIntegrations.flatMap(({ integration }) => {
      const review = reviews[integration.id];
      if (!review) return [];
      return [
        {
          ...review,
          id: integration.id,
          name: integration.name,
          date: (channelDates[integration.id] || date).format(
            'YYYY-MM-DD HH:mm Z'
          ),
        },
      ];
    });
  }, [reviews, selectedIntegrations, channelDates, date, dummy, addEditSets]);
  // An existing multi-channel post lets the user uncheck a blocked account
  // in the confirmation dialog. Only its final selection must be complete.
  const tikTokBlocked =
    existingData.integration && selectedIntegrations.length > 1
      ? undefined
      : tikTokTargets.find((target) => target.blocked)?.blocked;
  const tikTokNotice = tikTokTargets.length ? (
    <TikTokConsent channels={tikTokTargets} />
  ) : null;

  const schedule = useCallback(
    (type: 'draft' | 'now' | 'schedule' | 'update') => async () => {
      let republish = false;
      let selectedIds: Set<string> | undefined;
      const editorChannels = selectedIntegrations.map(
        ({ integration }) =>
          existingPosts.find((p) => p.integration === integration.id) || {
            ...existingData,
            integration: integration.id,
            posts: [],
          }
      );
      const chooseChannels =
        !!existingData.integration && editorChannels.length > 1;
      // the channels saved as another type, the rest are saved as `type`
      const saveAs: Record<string, 'draft' | 'schedule' | 'update'> = {};
      const saveTypeOf = (id: string) => saveAs[id] || type;
      // the channels that already went out, or are scheduled to a date that
      // passed
      const published = existingPosts.filter(
        (p) =>
          p.posts?.[0]?.state === 'PUBLISHED' ||
          (p.posts?.[0]?.state === 'QUEUE' &&
            dayjs().isAfter((channelDates[p.integration] || date).utc()))
      );

      // the save that leaves a channel in its state
      const asItIs = (p: (typeof existingPosts)[number]) =>
        p.posts?.[0]?.state === 'DRAFT'
          ? 'draft'
          : p.posts?.[0]?.state === 'QUEUE' && !published.includes(p)
          ? 'schedule'
          : 'update';

      const isRecurring =
        !!repeater || !!existingData?.posts?.[0]?.intervalInDays;

      // a post with other channels asks which of them the save applies to
      if (chooseChannels) {
        // the opened channel is a draft, the save schedules it
        const scheduling = existingData?.posts?.[0]?.state === 'DRAFT';
        const rows = editorChannels.map((p) => {
          const state = p.posts?.[0]?.state;
          // the save leaves the channel in its state
          const same = asItIs(p) === type;
          // the channel went out, or is going out right now
          const out = published.includes(p) && !waiting(p);
          // a channel that went out goes out again
          const again = (type === 'schedule' || type === 'now') && out;
          // a channel whose date already passed goes out right away
          const late = type === 'schedule' && !out && passed(p);
          // a published channel stays published on a draft
          const locked = type === 'draft' && state === 'PUBLISHED';
          return {
            ...channelRow(p),
            ...(locked
              ? { status: t('channel_stays_published', 'Stays published') }
              : {}),
            locked,
            // a channel that would go out right away starts ticked only when
            // it failed, or is the draft in view
            checked:
              !locked &&
              (same ||
                type === 'update' ||
                (!out &&
                  (!late ||
                    state === 'ERROR' ||
                    (state === 'DRAFT' && p === channel)))),
            effect:
              again && type === 'schedule' && state === 'PUBLISHED' && passed(p)
                ? {
                    ticked: t(
                      'channel_will_post_again_now',
                      'will be posted again now'
                    ),
                    unticked: t(
                      'channel_tick_to_post_again_now',
                      'tick to post it again now'
                    ),
                  }
                : again
                ? {
                    ticked: t(
                      'channel_will_post_again',
                      'will be posted again'
                    ),
                    unticked: t(
                      'channel_tick_to_post_again',
                      'tick to post it again'
                    ),
                  }
                : late
                ? {
                    ticked: t('channel_will_post_now', 'will be posted now'),
                    unticked: t(
                      'channel_tick_to_post_now',
                      'tick to post it now'
                    ),
                  }
                : undefined,
          };
        });

        // the channels saved as `type`, the others keep their state
        let ticked = rows.filter((p) => p.checked).map((p) => p.id);

        // nothing to ask when the save leaves no channel to choose
        if (rows.some((p) => !p.locked)) {
          const answer = await new Promise<string[] | undefined>((resolve) => {
            modal.openModal({
              id: 'change-post-channels',
              title:
                type === 'draft'
                  ? t('save_as_draft', 'Save as Draft')
                  : type === 'now'
                  ? t('post_now', 'Post Now')
                  : scheduling
                  ? t('schedule', 'Schedule')
                  : t('update', 'Update'),
              onClose: () => resolve(undefined),
              children: (
                <ChannelsChecklist
                  description={
                    <>
                      {type === 'draft'
                        ? t(
                            'draft_post_choose_channels',
                            'Choose the channels to move to drafts.'
                          )
                        : type === 'now'
                        ? t(
                            'post_now_choose_channels',
                            'Choose the channels to post now.'
                          )
                        : scheduling
                        ? t(
                            'schedule_post_choose_channels',
                            'Choose the channels to schedule.'
                          )
                        : t(
                            'update_post_choose_channels',
                            'Choose the channels to post or reschedule.'
                          )}

                      {isRecurring &&
                        type !== 'draft' &&
                        !!published.length && (
                          <div className="mt-[10px] text-[14px]">
                            {t(
                              'republish_recurring_note',
                              'This is a recurring post: your changes apply to all future recurrences starting now.'
                            )}
                          </div>
                        )}
                    </>
                  }
                  needsChannel
                  tikTokTargets={type === 'draft' ? [] : tikTokTargets}
                  channels={rows}
                  confirmLabel={(ids) => {
                    // the ticked channels the save moves to another state
                    const moving = editorChannels.filter(
                      (p) => ids.includes(p.integration) && asItIs(p) !== type
                    );
                    if (type === 'update' || !moving.length) {
                      return t(
                        'just_update_post_details',
                        'Just update the post details'
                      );
                    }
                    if (type === 'draft') {
                      return t('save_as_draft', 'Save as Draft');
                    }
                    // channels whose date already passed are posted now
                    const now = type === 'now' || moving.every(passed);
                    if (type === 'now' || scheduling) {
                      return now
                        ? t('post_now', 'Post Now')
                        : t('schedule', 'Schedule');
                    }
                    return now
                      ? t('update_and_post_now', 'Update and post now')
                      : t('update_and_reschedule', 'Update and reschedule');
                  }}
                  onConfirm={(ids) => {
                    modal.closeById('change-post-channels');
                    resolve(ids);
                  }}
                />
              ),
            });
          });

          if (!answer) {
            return;
          }

          ticked = answer;
        }

        if (!ticked.length) return;
        selectedIds = new Set(ticked);

        republish =
          (type === 'now' || type === 'schedule') &&
          published.some((p) => ticked.includes(p.integration));
      }

      // the single channel that would go out again, or right away
      const republishing = chooseChannels
        ? []
        : published.filter((p) => editorChannels.includes(p));

      if ((type === 'now' || type === 'schedule') && republishing.length) {
        // the post still waits for its saved date, only the editor's date passed
        const waits = republishing.every(waiting);
        const channels = republishing
          .map(
            (p) =>
              `${integrations.find((i) => i.id === p.integration)?.name} ${t(
                'republish_at',
                'at'
              )} ${(channelDates[p.integration] || date).format(
                'DD/MM/YYYY HH:mm'
              )}`
          )
          .join(', ');
        // it closes on a choice, so a save that then fails its checks shows
        // the channel to fix
        const whatToDo = await new Promise((resolve) => {
          modal.openModal({
            id: 'republish-post',
            title: t('what_do_you_want_to_do', 'What do you want to do?'),
            onClose: () => resolve(undefined),
            children: (
              <div className="flex flex-col">
                <div className="text-[20px] mb-[20px]">
                  {waits ? (
                    t(
                      'post_date_passed_post_now_warning',
                      'The date of this post already passed, so it will be posted now.'
                    )
                  ) : (
                    <>
                      {t(
                        'post_already_published_republish_warning',
                        'This post was already published. Republishing will publish it again to'
                      )}{' '}
                      {channels}.
                    </>
                  )}
                  {isRecurring && (
                    <div className="mt-[10px]">
                      {t(
                        'republish_recurring_note',
                        'This is a recurring post: your changes apply to all future recurrences starting now.'
                      )}
                    </div>
                  )}
                </div>
                <TikTokConsent channels={tikTokTargets} />
                <div className="flex w-full gap-[10px]">
                  <div className="flex-1 flex">
                    <Button
                      type="button"
                      className="flex-1"
                      onClick={() => {
                        modal.closeById('republish-post');
                        resolve('update');
                      }}
                    >
                      {t(
                        'just_update_post_details',
                        'Just update the post details'
                      )}
                    </Button>
                  </div>
                  <div className="flex-1 flex">
                    <Button
                      type="button"
                      className="flex-1"
                      onClick={() => {
                        modal.closeById('republish-post');
                        resolve('republish');
                      }}
                    >
                      {waits
                        ? t('post_now', 'Post Now')
                        : t('republish_the_post', 'Republish the post')}
                    </Button>
                  </div>
                </div>
              </div>
            ),
          });
        });

        if (!whatToDo) {
          return;
        }

        if (whatToDo === 'update') {
          for (const p of republishing) {
            saveAs[p.integration] = 'update';
          }
        }

        if (whatToDo === 'republish') {
          republish = true;
        }
      }

      setLoading(true);

      // Pull the local values to build the payload, but rely on the server
      // (`/posts/valid`) for the actual validation — checkValidity now lives
      // server-side so it can't be bypassed.
      const savesDraft = (id: string) =>
        saveTypeOf(id) === 'draft' ||
        (saveTypeOf(id) === 'update' &&
          existingPosts.find((p) => p.integration === id)?.posts[0]?.state ===
            'DRAFT');
      const allValues = await ref.current.getAllValues(selectedIds);

      const integrationById = (id: string) =>
        selectedIntegrations.find((p) => p.integration.id === id);

      const focus = (id: string, where: 'fix' | 'preview') => {
        integrationById(id)?.ref?.current?.[where]?.();
      };
      const correctTikTok = (id: string, issue?: TikTokIssue) => {
        const target = integrationById(id);
        const message =
          issue === 'privacy'
            ? t(
                'tiktok_direct_choose_before',
                'Choose who can see this post before publishing.'
              )
            : issue
            ? tikTokIssueText(t, issue)
            : reviews[id]?.blocked || tikTokIssueText(t, 'unavailable');
        toaster.show(
          `TikTok (${target?.integration.name}) — ${message}`,
          'warning'
        );
        setShowPostNow(false);
        focus(id, 'fix');
        setMobileTab('edit');
        setShowSettings(true);
        setLoading(false);
        reviews[id]?.correct(issue);
      };

      const directTargets = new Set<string>();
      const receiptIds: string[] = [];
      for (const post of allValues) {
        if (
          dummy ||
          addEditSets ||
          savesDraft(post.id) ||
          post.identifier !== 'tiktok' ||
          post.settings?.content_posting_method === 'UPLOAD'
        )
          continue;
        const review = reviews[post.id];
        if (!review || review.blocked) return correctTikTok(post.id);
        const issue = directPostIssue(post.settings || {}, false);
        if (issue) return correctTikTok(post.id, issue);
        if (!post.settings.audience_for && saveTypeOf(post.id) !== 'update') {
          return correctTikTok(post.id, 'privacy');
        }
        if (saveTypeOf(post.id) !== 'update') directTargets.add(post.id);
      }

      const group = existingData.group || makeId(10);

      const hasDraftEditor = existingData.integration
        ? existingPosts.some((p) => p.draftEditor)
        : selectedIntegrations.some(({ integration }) =>
            isBrowserChannel(integration.identifier)
          );
      const posts = allValues.map((post: any) => {
        const saved = existingPosts.find((p) => p.integration === post.id);
        const savedIds = new Set(saved?.posts.map((row) => row.id));
        const isDraft = savesDraft(post.id);
        const rows = isDraft && !hasDraftEditor ? post.draftValues : post.values;
        const savedRowId = (id: string, index: number) => {
          if (
            (!hasDraftEditor && !isBrowserChannel(post.identifier)) ||
            savedIds.has(id)
          )
            return id;
          if (index === 0) return saved?.posts[0]?.id;
          return props.sharedPostIds[post.id]?.[id];
        };
        const value = rows.map((row: any, index: number) => ({
          id: savedRowId(row.id, index),
          ...postContent(row),
        }));
        // In a mixed draft, retain an unsupported native channel's existing
        // replies verbatim. Shared reply edits belong to eligible channels.
        if (
          isDraft &&
          hasDraftEditor &&
          !post.supportsComments &&
          !isBrowserChannel(post.identifier)
        ) {
          for (const row of saved?.posts.slice(1) ?? []) {
            value.push({
              id: row.id,
              ...postContent({
                ...row,
                media: Array.isArray(row.image) ? row.image : [],
              }),
            });
          }
        }
        // the automation is saved on the post, not with its settings
        const { automationId, ...settings } = post.settings || {};
        return {
          integration: {
            id: post.id,
          },
          // every channel of an existing post updates its own post
          group: saved?.group || group,
          ...(channelDates[post.id]
            ? {
                date: channelDates[post.id].toISOString(),
              }
            : {}),
          automationId: automationId || '',
          settings,
          ...(isDraft && hasDraftEditor
            ? {
                draftEditor: {
                  overridesShared: post.draftEditor.overridesShared,
                  shared: post.draftEditor.shared.map(postContent),
                },
              }
            : {}),
          value,
        };
      });

      if (!dummy) {
        const validResponse = await fetch('/posts/valid', {
          method: 'POST',
          body: JSON.stringify({ type, posts }),
        });

        if (!validResponse.ok) {
          if (validResponse.status !== 402) {
            const { message } = await validResponse.json().catch(() => ({}));
            toaster.show(
              typeof message === 'string'
                ? message
                : t('post_save_failed', 'Could not save the post'),
              'warning'
            );
          }
          setLoading(false);
          return;
        }

        const checkAllValid = await validResponse.json();

        const notEnoughChars = checkAllValid.filter(
          (p: any) =>
            p.emptyContent &&
            !(saveTypeOf(p.id) === 'draft' && isBrowserChannel(p.identifier))
        );

        for (const item of notEnoughChars) {
          toaster.show(
            `${capitalize(item.identifier.split('-')[0])} (${item.name}):` +
              ' ' +
              t(
                'post_needs_content_or_image',
                'Your post should have at least one character or one image.'
              ),
            'warning'
          );
          setLoading(false);
          focus(item.id, 'preview');
          return;
        }

        // a channel saved as a draft gets these checks once it's scheduled
        const notDrafts = checkAllValid.filter(
          (p: any) => saveTypeOf(p.id) !== 'draft'
        );

        for (const item of notDrafts) {
          if (item.valid === false) {
            if (item.tiktokIssue) return correctTikTok(item.id, item.tiktokIssue);
            toaster.show(
              `${capitalize(item.identifier.split('-')[0])} (${item.name}): ${
                item.settingsError ||
                t('please_fix_your_settings', 'Please fix your settings')
              }`,
              'warning'
            );
            focus(item.id, 'fix');
            setLoading(false);
            setShowSettings(true);
            return;
          }

          if (item.errors !== true) {
            toaster.show(
              `${capitalize(item.identifier.split('-')[0])} (${item.name}): ${
                item.errors
              }`,
              'warning'
            );
            focus(item.id, 'preview');
            setLoading(false);
            setShowSettings(false);
            return;
          }

          if (item.tooLong) {
            toaster.show(
              `${item.name} (${item.identifier}) ${t(
                'post_is_too_long',
                'post is too long, please fix it'
              )}`,
              'warning'
            );
            focus(item.id, 'preview');
            setLoading(false);
            return;
          }
        }
      }

      const shortlinkPreference = shortlinkPreferenceData?.shortlink || 'ASK';

      let shortLink = false;

      if (!dummy && shortlinkPreference !== 'NO') {
        const shortLinkUrl = await (
          await fetch('/posts/should-shortlink', {
            method: 'POST',
            body: JSON.stringify({
              messages: allValues
                // platforms that remove links won't keep shortlinks either
                .filter(
                  (p: any) =>
                    !(
                      stripLinks[p.id] ??
                      integrationById(p.id)?.integration?.stripLinks
                    )
                )
                .flatMap((p: any) => p.values.flatMap((a: any) => a.content)),
            }),
          })
        ).json();

        if (shortLinkUrl.ask) {
          if (shortlinkPreference === 'YES') {
            // Automatically shortlink without asking
            shortLink = true;
          } else {
            // ASK: Show the dialog
            shortLink = await deleteDialog(
              t(
                'shortlink_urls_question',
                'Do you want to shortlink the URLs? it will let you get statistics over clicks'
              ),
              t('yes_shortlink_it', 'Yes, shortlink it!'),
              undefined,
              t('no_original_urls', 'No, original URLs')
            );
          }
        }
      }

      const data = {
        type,
        ...(republish ? { republish } : {}),
        ...(repeater ? { inter: repeater } : {}),
        tags,
        shortLink,
        date: date.toISOString(),
        posts,
      };

      if (dummy) {
        modal.openModal({
          title: '',
          children: <DummyCodeComponent code={data} />,
          classNames: {
            modal: 'w-[100%] bg-transparent text-textColor',
          },
          size: '100%',
          withCloseButton: false,
          closeOnEscape: true,
          closeOnClickOutside: true,
        });

        setLoading(false);
      }

      if (!dummy) {
        if (addEditSets) {
          addEditSets({
            ...data,
            posts: mergeTemplatePosts(props.set?.posts ?? [], posts, selectableChannels),
          });
        } else {
          // every type of save is its own request, the drafts last, since a
          // draft save skips the checks the others still run
          let saved = false;
          for (const requestType of ['update', 'schedule', 'now', 'draft']) {
            const request = {
              type: requestType,
              posts: posts.filter(
                (p: any) => saveTypeOf(p.integration.id) === requestType
              ),
            };
            if (!request.posts.length) {
              continue;
            }

            const response = await fetch('/posts', {
              method: 'POST',
              body: JSON.stringify({ ...data, ...request }),
            });

            if (!response.ok) {
              if (response.status !== 402) {
                const { message, tiktokIssue, integrationId } = await response
                  .json()
                  .catch(() => ({}));
                if (tiktokIssue && integrationId) {
                  if (saved) mutate();
                  return correctTikTok(integrationId, tiktokIssue);
                }
                toaster.show(
                  typeof message === 'string'
                    ? message
                    : t('post_save_failed', 'Could not save the post'),
                  'warning'
                );
              }
              // the channels saved before the failure show in the calendar
              if (saved) {
                mutate();
              }
              setLoading(false);
              return;
            }
            if (
              request.posts.some((p: any) =>
                directTargets.has(p.integration.id)
              )
            ) {
              const results = await response.json().catch(() => []);
              for (const result of Array.isArray(results) ? results : []) {
                if (result.postId && directTargets.has(result.integration))
                  receiptIds.push(result.postId);
              }
            }
            saved = true;
          }
        }

        if (!addEditSets) {
          mutate();
          if (!receiptIds.length)
            toaster.show(
              directTargets.size
                ? t(
                    'tiktok_direct_status_error',
                    'Post saved. Could not check the status. Check the calendar before posting again.'
                  )
                : !existingData.integration
                ? t('added_successfully', 'Added successfully')
                : t('updated_successfully', 'Updated successfully')
            );
        }
        if (customClose) {
          setTimeout(() => {
            customClose();
          }, 2000);
        }

        if (!addEditSets) {
          (onClose || modal.closeAll)();
          if (receiptIds.length) {
            modal.openModal({
              title: t('tiktok_direct_status', 'TikTok posting status'),
              withCloseButton: true,
              onClose: () => mutate(),
              children: (
                <>
                  {receiptIds.map((id) => (
                    <TikTokPostStatus key={id} id={id} />
                  ))}
                </>
              ),
            });
          }
        }
      }
    },
    [
      ref,
      repeater,
      tags,
      date,
      channelDates,
      current,
      integrations,
      selectedIntegrations,
      addEditSets,
      selectableChannels,
      props.set,
      props.sharedPostIds,
      dummy,
      shortlinkPreferenceData,
      stripLinks,
      reviews,
      tikTokTargets,
      t,
    ]
  );

  const scheduleLabel = dummy
    ? t('create_output', 'Create output')
    : !existingData?.integration
    ? t('add_to_calendar', 'Add to calendar')
    : existingData?.posts?.[0]?.state === 'DRAFT'
    ? t('schedule', 'Schedule')
    : t('update', 'Update');

  const mobileActions: MobileTopBarAction[] = addEditSets
    ? [
        {
          label: t('save_set', 'Save Set'),
          variant: 'primary',
          onClick: schedule('draft'),
        },
      ]
    : [
        {
          label: scheduleLabel,
          disabled: !!tikTokBlocked,
          variant: 'primary',
          onClick: schedule('schedule'),
        },
        ...(!dummy
          ? [
              {
                label: t('post_now', 'Post Now'),
                variant: 'secondary' as const,
                disabled: !!tikTokBlocked,
                onClick: schedule('now'),
              },
            ]
          : []),
        {
          label: t('save_as_draft', 'Save as Draft'),
          variant: 'tertiary',
          onClick: schedule('draft'),
        },
      ];

  // the settings sheet links to the channel settings only when there are any
  const hasChannelSettings = useMemo(() => {
    const identifiers =
      current === 'global'
        ? selectedIntegrations.map((p) => p.integration.identifier)
        : [integrations.find((p) => p.id === current)?.identifier];

    return identifiers.some(
      (identifier) =>
        !!getProviderSettingsMeta(
          Providers.find((p) => p.identifier === identifier)?.component
        )?.SettingsComponent
    );
  }, [current, selectedIntegrations, integrations]);

  const mediaSettingsValues = useMediaSettingsValues();
  const hasMediaSettings = mediaSettingsValues.some((p) => p.media?.length);
  const tikTokMedia = (
    current === 'global' ? tikTokTargets.length : reviews[current]
  )
    ? mediaSettingsValues[0]?.media?.[0]?.path
    : undefined;

  // on phones, the settings, tags, repeat and delete live in a settings sheet
  const settingsButton = !dummy && (
    <div
      onClick={() => setMobileSheet('settings')}
      className="hidden mobile:flex shrink-0 w-[32px] h-[44px] justify-end items-center cursor-pointer text-[#A3A3A3]"
    >
      <SettingsOutlineIcon />
    </div>
  );

  // phones have no room for the preview column, it replaces the editor instead
  const previewButton = (
    <div
      onClick={() => setMobileTab(mobileTab === 'preview' ? 'edit' : 'preview')}
      className={clsx(
        'hidden mobile:flex shrink-0 w-[32px] h-[44px] justify-end items-center cursor-pointer',
        mobileTab === 'preview' ? 'text-[#FC69FF]' : 'text-[#A3A3A3]'
      )}
    >
      <EyeIcon />
    </div>
  );

  return (
    <div className="w-full h-full flex-1 p-[40px] mobile:p-0 mobile:h-auto mobile:min-h-full flex relative">
      <div className="flex flex-1 min-w-0 bg-newBgColorInner rounded-[20px] mobile:rounded-none flex-col">
        <MobileTopBar
          onBack={askClose}
          actions={mobileActions}
          notice={tikTokNotice}
          disabled={selectedIntegrations.length === 0 || loading || locked}
          loading={loading}
        >
          <DatePicker
            onChange={setPickerDate}
            date={pickerDate}
            onOpen={() => {
              setDateDraft(pickerDate);
              setMobileSheet('date');
            }}
          />
        </MobileTopBar>
        <div className="flex-1 flex mobile:contents">
          <div
            className={clsx(
              'flex flex-col flex-1 min-w-0 border-e border-newBorder mobile:border-e-0',
              mobileTab === 'preview' && 'mobile:flex-none'
            )}
          >
            <div className="bg-newBgColor h-[65px] rounded-s-[20px] !rounded-b-[0] mobile:hidden flex items-center gap-[12px] px-[20px] text-[20px] font-[600]">
              {t('create_post_title', 'Create Post')}
              <CreationMethodBadge
                creationMethod={existingData?.posts?.[0]?.creationMethod}
                size="sm"
              />
            </div>
            <div className="flex-1 flex flex-col gap-[16px]">
              <div
                className={clsx(
                  // mobile:flex wins over hidden, the settings sheet opens above the editor on phones
                  'flex-1 relative mobile:flex mobile:flex-col',
                  showSettings && 'hidden'
                )}
              >
                <div
                  id="social-content"
                  className="gap-[32px] mobile:gap-[16px] flex flex-col pe-[8px] pt-[20px] ps-[20px] mobile:px-[16px] mobile:pt-[12px] mobile:static mobile:flex-1 absolute top-0 left-0 w-full h-full mobile:h-auto overflow-x-hidden overflow-y-scroll mobile:overflow-y-visible scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner"
                >
                  <div
                    className={clsx(
                      'flex w-full',
                      !existingData.integration && 'mobile:hidden'
                    )}
                  >
                    <div className="flex flex-1">
                      <PicksSocialsComponent toolTip={true} />
                    </div>
                    <div className="mobile:hidden">
                      {/* an existing post keeps its channels */}
                      {!dummy && !locked && !existingData.integration && (
                        <SelectCustomer
                          onChange={changeCustomer}
                          integrations={selectableChannels}
                        />
                      )}
                    </div>
                    {!!existingData.integration && (
                      <>
                        <div className="hidden mobile:flex items-center">
                          <CreationMethodBadge
                            creationMethod={
                              existingData?.posts?.[0]?.creationMethod
                            }
                            size="sm"
                          />
                        </div>
                        {previewButton}
                        {settingsButton}
                      </>
                    )}
                  </div>
                  <div className="flex flex-1 gap-[6px] mobile:gap-[16px] flex-col">
                    <div className="flex mobile:items-center mobile:gap-[4px]">
                      <div className="flex-1 mobile:flex-initial mobile:min-w-0">
                        {(!existingData.integration ||
                          !!existingData.siblings?.length ||
                          existingData.draftEditor) && <SelectCurrent />}
                      </div>
                      {!existingData.integration && (
                        <>
                          <div
                            onClick={() => setMobileSheet('channels')}
                            className="hidden mobile:flex shrink-0 w-[44px] h-[44px] rounded-[8px] bg-btnSimple justify-center items-center cursor-pointer"
                          >
                            <PlusIcon size={24} />
                          </div>
                          <div className="hidden mobile:block flex-1" />
                          {previewButton}
                          {settingsButton}
                        </>
                      )}
                    </div>
                    <div
                      className={clsx(
                        'flex-1 flex',
                        tikTokMedia && 'flex-col',
                        mobileTab === 'preview' && 'mobile:hidden'
                      )}
                    >
                      {!hide && tikTokMedia && (
                        <div className="text-[14px] mb-[8px] font-[500]">
                          TikTok ·{' '}
                          {hasExtension(tikTokMedia, 'mp4')
                            ? t(
                                'tiktok_direct_caption',
                                'Video caption / title'
                              )
                            : t('tiktok_direct_description', 'Description')}
                        </div>
                      )}
                      {!hide && <EditorWrapper totalPosts={1} value="" />}
                    </div>
                    <div
                      id="social-empty"
                      className={clsx(
                        'pb-[16px] mobile:pb-0'
                        // current !== 'global' && 'hidden'
                      )}
                    />
                  </div>
                </div>
              </div>
              {/* on phones the settings open as a bottom sheet */}
              <div
                className={clsx('contents', !showSettings && 'mobile:hidden')}
              >
                {showSettings && (
                  <div
                    onClick={() => setShowSettings(false)}
                    className="hidden mobile:block fixed inset-0 z-[599] bg-popup backdrop-blur-[8px] animate-fadeIn touch-none"
                  />
                )}
                <div
                  id="wrapper-settings"
                  className={clsx(
                    'pb-[20px] px-[20px] select-none',
                    showSettings &&
                      'flex-1 flex pt-[20px] mobile:fixed mobile:inset-x-0 mobile:bottom-0 mobile:z-[600] mobile:max-h-[90%] mobile:p-0',
                    current === 'global' && !hasMediaSettings && 'hidden'
                  )}
                >
                  <div className="flex-1 flex flex-col rounded-[12px] gap-[12px] overflow-hidden bg-newSettings mobile:rounded-none mobile:rounded-t-[24px] mobile:gap-0 mobile:pt-[8px] mobile:pb-[24px] mobile:bg-newBgColorInner mobile:animate-fade">
                    <div className="hidden mobile:contents">
                      <BottomSheetHeader
                        title={currentIntegrationText}
                        onClose={() => setShowSettings(false)}
                      />
                    </div>
                    <div
                      onClick={() => setShowSettings(!showSettings)}
                      className={clsx(
                        'bg-[#612BD3] rounded-[12px] flex items-center gap-[8px] cursor-pointer p-[12px] mobile:hidden',
                        showSettings ? '!rounded-b-none' : ''
                      )}
                    >
                      <div className="flex-1 text-[14px] font-[600] text-white">
                        {currentIntegrationText}
                      </div>
                      <div>
                        <ChevronDownIcon
                          rotated={showSettings}
                          className="text-white"
                        />
                      </div>
                    </div>
                    <div
                      className={clsx(
                        !showSettings ? 'hidden' : 'flex-1',
                        'text-[14px] text-textColor font-[500] relative mobile:min-h-0 mobile:overflow-y-auto mobile:overscroll-contain'
                      )}
                    >
                      <div className="absolute mobile:static left-0 top-0 w-full h-full mobile:h-auto flex flex-col overflow-x-hidden overflow-y-auto scrollbar scrollbar-thumb-newBgColorInner scrollbar-track-newColColor">
                        <MediaSettingsSection />
                        <div
                          ref={setSettingsHost}
                          id="social-settings"
                          className="flex flex-col gap-[20px] bg-newBgColor mobile:bg-transparent"
                        />
                      </div>
                    </div>
                    <div className="hidden mobile:contents">
                      <BottomSheetButton
                        label={t('done', 'Done')}
                        onClick={() => setShowSettings(false)}
                      />
                    </div>
                    <style>
                      {`#social-settings [data-id="${current}"] {display: block !important;}`}
                    </style>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div
            className={clsx(
              'w-[580px] tablet:w-[440px] mobile:!w-full flex flex-col mobile:flex-1',
              mobileTab === 'edit' && 'mobile:hidden'
            )}
          >
            <div className="bg-newBgColor h-[65px] rounded-e-[20px] !rounded-b-[0] mobile:hidden flex items-center px-[20px] text-[20px] font-[600]">
              <div className="flex-1">{t('post_preview', 'Post Preview')}</div>
              <div className="cursor-pointer mobile:hidden">
                <CloseIcon onClick={askClose} className="text-[#A3A3A3]" />
              </div>
            </div>
            <div className="flex-1 relative">
              <Scrollable
                scrollClasses="!pe-[20px]"
                className="absolute mobile:static top-0 p-[20px] pe-[8px] mobile:p-[16px] left-0 w-full h-full mobile:h-auto overflow-x-hidden overflow-y-scroll mobile:overflow-y-visible scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner"
              >
                <TikTokReviewContext.Provider value={report}>
                  {settingsHost && <ShowAllProviders ref={ref} />}
                </TikTokReviewContext.Provider>
              </Scrollable>
            </div>
          </div>
        </div>
        {tikTokNotice && (
          <div className="mobile:hidden px-[20px] pe-[230px] py-[10px] max-h-[25vh] overflow-y-auto">
            {tikTokNotice}
          </div>
        )}
        <div className="select-none h-[84px] py-[20px] border-t border-newBorder flex items-center mobile:hidden">
          <div className="flex-1 flex ps-[20px] gap-[8px]">
            {/* keep a single tags component mounted, the tags sheet has its own */}
            {!dummy && mobileSheet !== 'tags' && (
              <TagsComponent
                name="tags"
                label={t('tags', 'Tags')}
                initial={tags}
                onChange={(e) => {
                  setTags(e.target.value);
                }}
              />
            )}

            {!dummy && (
              <RepeatComponent repeat={repeater} onChange={setRepeater} />
            )}
          </div>
          <div className="pe-[20px] flex items-center justify-end gap-[8px]">
            {existingData?.integration && (
              <button
                onClick={deletePost}
                className="cursor-pointer flex text-[#FF3F3F] gap-[8px] items-center text-[15px] font-[600]"
              >
                <div>
                  <TrashIcon />
                </div>
                <div>{t('delete_post', 'Delete Post')}</div>
              </button>
            )}
            <DatePicker onChange={setPickerDate} date={pickerDate} />
            {!addEditSets && (
              <button
                disabled={
                  selectedIntegrations.length === 0 || loading || locked
                }
                onClick={schedule('draft')}
                className="relative cursor-pointer disabled:cursor-not-allowed px-[20px] h-[44px] bg-btnSimple justify-center items-center flex rounded-[8px] text-[15px] font-[600]"
              >
                {loading && (
                  <div className="absolute left-[50%] top-[50%] -translate-y-[50%] -translate-x-[50%]">
                    <div className="animate-spin h-[20px] w-[20px] border-4 border-textColor border-t-transparent rounded-full" />
                  </div>
                )}
                <div className={clsx(loading && 'invisible')}>
                  {t('save_as_draft', 'Save as Draft')}
                </div>
              </button>
            )}
            {addEditSets && (
              <button
                className="text-white text-[15px] font-[600] min-w-[180px] btnSub disabled:cursor-not-allowed disabled:opacity-80 outline-none gap-[8px] flex justify-center items-center h-[44px] rounded-[8px] bg-[#612BD3] ps-[20px] pe-[16px]"
                disabled={
                  selectedIntegrations.length === 0 || loading || locked
                }
                onClick={schedule('draft')}
              >
                Save Set
              </button>
            )}
            {!addEditSets && (
              <div
                ref={postNowRef}
                title={tikTokBlocked}
                className="group cursor-pointer relative"
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && showPostNow) {
                    event.stopPropagation();
                    setShowPostNow(false);
                  }
                }}
              >
                <button
                  disabled={
                    selectedIntegrations.length === 0 ||
                    loading ||
                    locked ||
                    !!tikTokBlocked
                  }
                  onClick={schedule('schedule')}
                  className="text-white relative min-w-[180px] btnSub disabled:cursor-not-allowed disabled:opacity-80 outline-none gap-[8px] flex justify-center items-center h-[44px] rounded-[8px] bg-[#612BD3] ps-[20px] pe-[44px]"
                >
                  {loading && (
                    <div className="absolute left-[50%] top-[50%] -translate-y-[50%] -translate-x-[50%]">
                      <div className="animate-spin h-[20px] w-[20px] border-4 border-white border-t-transparent rounded-full" />
                    </div>
                  )}
                  <div
                    className={clsx(
                      'text-[15px] font-[600]',
                      loading && 'invisible'
                    )}
                  >
                    {selectedIntegrations.length === 0
                      ? t('check_circles_above', 'Check the circles above')
                      : scheduleLabel}
                  </div>
                </button>
                {!dummy && (
                  <button
                    type="button"
                    aria-label={t(
                      'tiktok_direct_actions',
                      'Show publishing options'
                    )}
                    aria-expanded={showPostNow}
                    disabled={
                      selectedIntegrations.length === 0 ||
                      loading ||
                      locked ||
                      !!tikTokBlocked
                    }
                    onClick={() => setShowPostNow(!showPostNow)}
                    className="absolute end-0 top-0 h-full w-[42px] flex justify-center items-center focus-visible:ring-2 rounded-[8px]"
                  >
                    <DropdownArrowSmallIcon
                      className={clsx(
                        'group-hover:rotate-180 text-white',
                        showPostNow && 'rotate-180'
                      )}
                    />
                  </button>
                )}

                {!dummy && (
                  <button
                    onClick={schedule('now')}
                    disabled={
                      selectedIntegrations.length === 0 ||
                      loading ||
                      locked ||
                      !!tikTokBlocked
                    }
                    className={clsx(
                      'rounded-[8px] z-[300] disabled:cursor-not-allowed disabled:opacity-80 absolute bottom-[100%] -left-[12px] p-[12px] w-[206px] bg-newBgColorInner',
                      showPostNow ? 'flex' : 'hidden group-hover:flex'
                    )}
                  >
                    <div className="text-white rounded-[8px] bg-[#D82D7E] h-[44px] w-full flex justify-center items-center post-now">
                      {t('post_now', 'Post Now')}
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {mobileSheet === 'channels' && (
        <BottomSheet
          title={t('select_channels', 'Select Channels')}
          onClose={() => setMobileSheet(null)}
          button={{
            label: t('done', 'Done'),
            onClick: () => setMobileSheet(null),
            disabled: selectedIntegrations.length === 0,
          }}
        >
          {!dummy && !locked && !existingData.integration && (
            <div className="flex pb-[8px] empty:hidden">
              <SelectCustomer
                onChange={changeCustomer}
                integrations={selectableChannels}
              />
            </div>
          )}
          <PicksSocialsComponent list={true} />
        </BottomSheet>
      )}
      {mobileSheet === 'settings' && (
        <BottomSheet
          title={t('settings', 'Settings')}
          onClose={() => setMobileSheet(null)}
        >
          <div className="flex flex-col gap-[12px] pb-[30px]">
            {(hasChannelSettings || hasMediaSettings) && (
              <BottomSheetRow
                icon={<SettingsOutlineIcon size={24} />}
                label={
                  current === 'global'
                    ? t('channels_settings', 'Channel Settings')
                    : `${integrations.find((p) => p.id === current)?.name} ${t(
                        'channel_settings',
                        'Settings'
                      )}`
                }
                onClick={() => {
                  setMobileSheet(null);
                  setShowSettings(true);
                }}
              />
            )}
            <BottomSheetRow
              icon={<TagIcon width={24} height={24} />}
              label={t('add_tag', 'Add Tag')}
              onClick={() => setMobileSheet('tags')}
            />
            <BottomSheetRow
              icon={<RepeatIcon size={24} />}
              label={t('repeat_post', 'Repeat Post')}
              onClick={() => setMobileSheet('repeat')}
            />
            {existingData?.integration && (
              <div
                onClick={deletePost}
                className="flex items-center gap-[12px] py-[8px] cursor-pointer text-[#FF3F3F]"
              >
                <TrashIcon size={24} />
                <div className="text-[15px] font-[600]">
                  {t('delete_post', 'Delete Post')}
                </div>
              </div>
            )}
          </div>
        </BottomSheet>
      )}
      {mobileSheet === 'tags' && (
        <BottomSheet
          title={t('add_tag', 'Add Tag')}
          onClose={() => setMobileSheet(null)}
          button={{
            label: t('done', 'Done'),
            onClick: () => setMobileSheet(null),
          }}
        >
          <TagsComponent
            name="tags"
            label={t('tags', 'Tags')}
            initial={tags}
            onChange={(e) => {
              setTags(e.target.value);
            }}
            list={true}
          />
        </BottomSheet>
      )}
      {mobileSheet === 'date' && (
        <BottomSheet
          title={t('change_date_or_time', 'Change Date or Time')}
          onClose={() => setMobileSheet(null)}
          button={{
            label: t('save', 'Save'),
            onClick: () => {
              setPickerDate(dateDraft);
              setMobileSheet(null);
            },
          }}
        >
          <DatePickerPanel
            date={dateDraft}
            onChange={setDateDraft}
            sheet={true}
          />
        </BottomSheet>
      )}
      {mobileSheet === 'repeat' && (
        <BottomSheet
          title={t('repeat_post', 'Repeat Post')}
          onClose={() => setMobileSheet(null)}
          button={{
            label: t('done', 'Done'),
            onClick: () => setMobileSheet(null),
          }}
        >
          <RepeatComponent
            repeat={repeater}
            onChange={setRepeater}
            list={true}
          />
        </BottomSheet>
      )}
      <CopilotPopup
        className="mobile:!z-[460] mobile:!bottom-[112px]"
        hitEscapeToClose={false}
        clickOutsideToClose={true}
        instructions={`
You are an assistant that help the user to schedule their social media posts,
Here are the things you can do:
- Add a new comment / post to the list of posts
- Delete a comment / post from the list of posts
- Add content to the comment / post
- Activate or deactivate the comment / post

Post content can be added using the addPostContentFor{num} function.
After using the addPostFor{num} it will create a new addPostContentFor{num+ 1} function.
`}
        labels={{
          title: t('your_assistant', 'Your Assistant'),
          initial: t(
            'assistant_initial_message',
            'Hi! I can help you to refine your social media posts.'
          ),
        }}
      />
    </div>
  );
};

const Scrollable: FC<{
  className: string;
  scrollClasses: string;
  children: ReactNode;
}> = ({ className, scrollClasses, children }) => {
  const ref = useRef(undefined);
  const hasScroll = useHasScroll(ref);
  return (
    <div className={clsx(className, hasScroll && scrollClasses)} ref={ref}>
      {children}
    </div>
  );
};

const ChannelsChecklist: FC<{
  description: ReactNode;
  channels: {
    id: string;
    name?: string;
    picture?: string;
    identifier?: string;
    status: string;
    effect?: { ticked: string; unticked: string };
    checked: boolean;
    locked?: boolean;
  }[];
  needsChannel?: boolean;
  tikTokTargets?: TikTokTarget[];
  confirmLabel: (ids: string[]) => string;
  onConfirm: (ids: string[]) => void;
}> = ({
  description,
  channels,
  needsChannel,
  confirmLabel,
  onConfirm,
  tikTokTargets,
}) => {
  const t = useT();
  const [ids, setIds] = useState(
    channels.filter((p) => p.checked).map((p) => p.id)
  );
  const targets = tikTokTargets?.filter(({ id }) => ids.includes(id)) || [];
  const selectable = channels.filter((p) => !p.locked);
  const allSelected = selectable.every((p) => ids.includes(p.id));
  return (
    <div className="flex flex-col">
      <div className="text-[20px] mb-[10px]">{description}</div>
      {selectable.length > 5 && (
        <div
          onClick={() =>
            setIds((ticked) => [
              ...ticked.filter((id) => !selectable.some((p) => p.id === id)),
              ...(allSelected ? [] : selectable.map((p) => p.id)),
            ])
          }
          className="py-[10px] text-[14px] font-[600] flex items-center gap-[10px] cursor-pointer select-none"
        >
          <Check onChange={() => {}} value={allSelected} />
          <div>{t('select_all', 'Select all')}</div>
        </div>
      )}
      <div className="flex flex-col mb-[20px] max-h-[320px] overflow-y-auto scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
        {channels.map((p) => (
          <div
            key={p.id}
            onClick={() =>
              setIds((ticked) =>
                ticked.includes(p.id)
                  ? ticked.filter((id) => id !== p.id)
                  : [...ticked, p.id]
              )
            }
            className={clsx(
              'py-[10px] text-[14px] font-[500] flex items-center gap-[10px] cursor-pointer select-none',
              p.locked && 'opacity-50 pointer-events-none'
            )}
          >
            <div className={clsx(p.locked && 'invisible')}>
              <Check onChange={() => {}} value={ids.includes(p.id)} />
            </div>
            <div className="relative shrink-0">
              <img
                className="w-[24px] h-[24px] rounded-full"
                src={p.picture || '/no-picture.jpg'}
                alt=""
              />
              {!!p.identifier && (
                <SafeImage
                  src={`/icons/platforms/${p.identifier}.png`}
                  className="rounded-full absolute z-10 -bottom-[5px] -end-[5px] border border-fifth"
                  alt={p.identifier}
                  width={15}
                  height={15}
                />
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-[10px]">
              <div className="truncate max-w-full">{p.name}</div>
              <div className="text-[12px] opacity-60">
                {[
                  p.status,
                  p.effect?.[ids.includes(p.id) ? 'ticked' : 'unticked'],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </div>
        ))}
      </div>
      <TikTokConsent channels={targets} />
      <Button
        type="button"
        disabled={
          (needsChannel && !ids.length) ||
          targets.some(({ blocked }) => !!blocked)
        }
        onClick={() => onConfirm(ids)}
      >
        {confirmLabel(ids)}
      </Button>
    </div>
  );
};
