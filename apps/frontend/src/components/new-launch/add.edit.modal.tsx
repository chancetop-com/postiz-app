'use client';
import { tikTokAccount } from '@gitroom/helpers/utils/tiktok.direct';
import { canSelectForNewPost } from './channel-selection';
import 'reflect-metadata';
import {
  type Attachment,
  type Values,
  useLaunchStore,
  withChannelSettings,
} from '@gitroom/frontend/components/new-launch/store';
import dayjs from 'dayjs';
import { FC, useEffect, useRef, useState } from 'react';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { ManageModal } from '@gitroom/frontend/components/new-launch/manage.modal';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useShallow } from 'zustand/react/shallow';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface AddEditModalProps {
  dummy?: boolean;
  date: dayjs.Dayjs;
  integrations: Integrations[];
  allIntegrations?: Integrations[];
  selectedChannels?: string[];
  set?: any;
  focusedChannel?: string;
  addEditSets?: (data: any) => void;
  reopenModal: () => void;
  mutate: () => void;
  padding?: string;
  customClose?: () => void;
  onClose?: () => void;
  onlyValues?: Array<{
    content: string;
    id?: string;
    image?: Array<{
      id: string;
      path: string;
    }>;
  }>;
}

export const AddEditModal: FC<AddEditModalProps> = (props) => {
  const { setAllIntegrations, setDate, setIsCreateSet, setDummy } =
    useLaunchStore(
      useShallow((state) => ({
        setAllIntegrations: state.setAllIntegrations,
        setDate: state.setDate,
        setIsCreateSet: state.setIsCreateSet,
        setDummy: state.setDummy,
      }))
    );

  const integrations = useLaunchStore((state) => state.integrations);
  useEffect(() => {
    setDummy(!!props.dummy);
    setDate(props.date || newDayjs());
    setAllIntegrations(props.allIntegrations || []);
    setIsCreateSet(!!props.addEditSets);
  }, []);

  useEffect(() => {
    document.querySelector('body')?.classList.add('hideChatbase');
    return () => {
      document.querySelector('body')?.classList.remove('hideChatbase');
    };
  }, []);

  if (!integrations.length) {
    return null;
  }

  return <AddEditModalInner {...props} />;
};

function editorSettings(
  integration: Integrations,
  settings: Record<string, any>,
  state?: string
) {
  // Only a saved choice for this account can survive reopening the editor.
  // Never use a template's or a pre-upgrade post's audience for a new send.
  if (
    integration.identifier === 'tiktok' &&
    state !== 'PUBLISHED' &&
    (!state || settings?.audience_for !== tikTokAccount(integration))
  ) {
    return {
      ...settings,
      privacy_level: '',
      audience_for: '',
      comment: false,
      duet: false,
      stitch: false,
    };
  }
  if (
    integration.identifier !== 'browser-instagram' ||
    !Array.isArray(settings?.altText)
  )
    return settings;
  const { altText, ...rest } = settings;
  return rest;
}

export const AddEditModalInner: FC<AddEditModalProps> = (props) => {
  const existingData = useExistingData();
  const modal = useModals();
  const toaster = useToaster();
  const t = useT();
  const [initialized, setInitialized] = useState(false);
  const { addOrRemoveSelectedIntegration, integrations } = useLaunchStore(
    useShallow((state) => ({
      integrations: state.integrations,
      addOrRemoveSelectedIntegration: state.addOrRemoveSelectedIntegration,
    }))
  );

  useEffect(() => {
    if (!existingData.integration && props?.set?.posts?.length) {
      for (const post of props?.set?.posts) {
        if (post.integration) {
          const integration = integrations.find(
            (i) => i.id === post.integration.id
          );
          if (integration && canSelectForNewPost(integration)) {
            addOrRemoveSelectedIntegration(
              integration,
              editorSettings(integration, post.settings)
            );
          }
        }
      }
    }

    if (existingData.integration) {
      const integration = integrations.find(
        (i) => i.id === existingData.integration
      );
      if (!integration) {
        toaster.show(
          t(
            'we_are_experiencing_some_difficulty_try_to_refresh_the_page',
            'We are experiencing some difficulty, try to refresh the page'
          ),
          'warning'
        );
        modal.closeAll();
        return;
      }
      addOrRemoveSelectedIntegration(
        integration,
        editorSettings(
          integration,
          existingData.settings,
          existingData.posts?.[0]?.state
        )
      );

      // the other channels the post was created with
      for (const sibling of existingData.siblings || []) {
        const siblingIntegration = integrations.find(
          (i) => i.id === sibling.integration
        );
        if (siblingIntegration) {
          addOrRemoveSelectedIntegration(
            siblingIntegration,
            editorSettings(
              siblingIntegration,
              sibling.settings,
              sibling.posts?.[0]?.state
            )
          );
        }
      }
    }

    if (!existingData.integration && props?.selectedChannels?.length) {
      for (const channel of props.selectedChannels) {
        const integration = integrations.find((i) => i.id === channel);
        if (integration && canSelectForNewPost(integration)) {
          addOrRemoveSelectedIntegration(integration, {});
        }
      }
    }
    setInitialized(true);
  }, []);

  if (!initialized) return null;
  return <AddEditModalInnerInner {...props} />;
};

// an existing post, as the values of the editor
const postValues = (
  posts: {
    id?: string;
    content: string;
    delay?: number;
    image?: unknown;
    media?: unknown;
  }[],
  legacyAlt?: string[]
): Values[] =>
  posts.map((post, index) => {
    const media = post.image ?? post.media;
    return {
      delay: post.delay || 0,
      content: /<p[\s>]/i.test(post.content)
        ? post.content
        : post.content
            .split('\n')
            .map((line) => `<p>${line}</p>`)
            .join(''),
      id: post.id || makeId(10),
      media: Array.isArray(media)
        ? media.map((item: Attachment, i: number) =>
            index === 0 && typeof legacyAlt?.[i] === 'string'
              ? { ...item, alt: legacyAlt[i] }
              : item
          )
        : [],
    };
  });

function inheritsSharedRows(shared: Values[], rows: Values[]) {
  return (
    shared.length === rows.length &&
    shared.every(
      (row, i) =>
        row.content === rows[i].content &&
        row.delay === rows[i].delay &&
        row.media.length === rows[i].media.length &&
        row.media.every((media, j) => media.id === rows[i].media[j].id)
    )
  );
}

function restoreAttachmentSettings(
  shared: Values[],
  rows: Values[],
  channel: string
) {
  return shared.map((row, i) => {
    // The service may rewrite the saved caption (e.g. short links). Match
    // attachments independently, preserving the order of duplicate images.
    const savedById = new Map<string, Attachment[]>();
    for (const saved of rows[i]?.media || []) {
      const copies = savedById.get(saved.id) || [];
      copies.push(saved);
      savedById.set(saved.id, copies);
    }
    return {
      ...row,
      media: row.media.map((media) => {
        const saved = savedById.get(media.id)?.shift();
        return saved
          ? withChannelSettings(media, channel, { ...media, ...saved })
          : media;
      }),
    };
  });
}

export const AddEditModalInnerInner: FC<AddEditModalProps> = (props) => {
  const sharedPostIds = useRef<Record<string, Record<string, string>>>({});
  const existingData = useExistingData();
  const {
    reset,
    addGlobalValue,
    addInternalValue,
    global,
    setCurrent,
    internal,
    setTags,
    setEditor,
    setRepeater,
    selectedIntegrations,
    setChannelDate,
  } = useLaunchStore(
    useShallow((state) => ({
      reset: state.reset,
      addGlobalValue: state.addGlobalValue,
      addInternalValue: state.addInternalValue,
      setCurrent: state.setCurrent,
      global: state.global,
      internal: state.internal,
      setTags: state.setTags,
      setEditor: state.setEditor,
      setRepeater: state.setRepeater,
      selectedIntegrations: state.selectedIntegrations,
      setChannelDate: state.setChannelDate,
    }))
  );

  useEffect(() => {
    const channels = [existingData, ...(existingData.siblings || [])];
    // Hidden Set entries cannot supply another channel's default text or media.
    const savedPosts = (props.set?.posts ?? []).filter(
      (post: { integration?: { id: string } }) =>
        !post.integration ||
        selectedIntegrations.some(({ integration }) => integration.id === post.integration?.id)
    );
    const defaults =
      channels.find((channel) => channel.draftEditor)?.draftEditor?.shared ??
      savedPosts.find((post: any) => post.draftEditor?.shared)?.draftEditor
        .shared;
    // A Set or draft can be saved while a channel is unavailable. On reconnect
    // its last shared snapshot may differ from the first visible channel's.
    const inheritsSnapshot = (draft: NonNullable<typeof existingData.draftEditor>) =>
      !draft.overridesShared &&
      JSON.stringify(draft.shared) === JSON.stringify(defaults);
    let shared = postValues(
      [defaults, props.onlyValues, savedPosts[0]?.value].find(
        (rows) => rows?.length
      ) || [{ content: '', image: [] }]
    ).map((row) => ({ ...row, id: makeId(10) }));
    if (existingData.integration) {
      if (existingData?.posts?.[0]?.intervalInDays) {
        setRepeater(existingData.posts[0].intervalInDays);
      }
      setTags(
        // @ts-ignore
        existingData?.posts?.[0]?.tags?.map((p: any) => ({
          label: p.tag.name,
          value: p.tag.name,
        })) || []
      );

      for (const channel of channels) {
        const selected = selectedIntegrations.find(
          (p) => p.integration.id === channel.integration
        );
        if (!selected) continue;
        const legacyAlt =
          selected.integration.identifier === 'browser-instagram' &&
          Array.isArray(channel.settings?.altText)
            ? (channel.settings.altText as string[])
            : undefined;
        // A partially saved batch can have an older shared version on an unchecked
        // channel. Keep its effective content until the author elects to replace it.
        const rows = postValues(channel.posts, legacyAlt);
        sharedPostIds.current[channel.integration] = Object.fromEntries(
          shared.slice(0, rows.length).map((row, i) => [row.id, rows[i].id])
        );
        const inheritsShared = channel.draftEditor
          ? inheritsSnapshot(channel.draftEditor) &&
            // Older attachment edits may have changed the row without updating its draft snapshot.
            rows[0]?.media.length === shared[0]?.media.length &&
            rows[0]?.media.every(
              (media, index) => media.id === shared[0].media[index].id
            )
          : !!defaults?.length &&
            channel.posts[0]?.state === 'DRAFT' &&
            inheritsSharedRows(shared, rows);
        if (!inheritsShared) {
          addInternalValue(0, channel.integration, rows);
        } else {
          shared = restoreAttachmentSettings(shared, rows, channel.integration);
        }
        if (channel.integration !== existingData.integration) {
          setChannelDate(
            channel.integration,
            fromUtc(channel.posts[0].publishDate)
          );
        }
      }
      setCurrent(existingData.integration);
    } else {
      setEditor('normal');
      for (const post of savedPosts) {
        const channel = selectedIntegrations.find(
          (item) => item.integration.id === post.integration?.id
        );
        if (!channel) continue;
        const rows = postValues(
          post.value,
          channel.integration.identifier === 'browser-instagram'
            ? post.settings?.altText
            : undefined
        );
        if (
          post.draftEditor
            ? !inheritsSnapshot(post.draftEditor)
            : !inheritsSharedRows(shared, rows)
        ) {
          addInternalValue(0, channel.integration.id, rows);
        } else {
          shared = restoreAttachmentSettings(
            shared,
            rows,
            channel.integration.id
          );
        }
      }
    }

    if (props.focusedChannel) {
      setCurrent(props.focusedChannel);
    }

    addGlobalValue(0, shared);

    return () => {
      reset();
    };
  }, []);

  if (!global.length && !internal.length) {
    return null;
  }

  return (
    <>
      <style>{`#support-discord {display: none !important;}`}</style>
      <ManageModal {...props} sharedPostIds={sharedPostIds.current} />
    </>
  );
};
