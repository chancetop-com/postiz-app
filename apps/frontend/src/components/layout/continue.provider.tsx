import React, {
  FC,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { HttpStatusCode } from 'axios';
import { useSearchParams } from 'next/navigation';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { SWRConfig, useSWRConfig } from 'swr';
import {
  pickerChannels,
  usePickerChannels,
} from '../launches/helpers/use-picker-channels';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
import type { ContinueProviderProps } from '@gitroom/frontend/components/new-launch/providers/continue-provider/with-continue-provider';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { pageSelectionMessage } from '../launches/page-selection-result';

export const Null: FC<{
  onSave: (data: any) => Promise<void>;
  existingId: string[];
}> = () => null;

export const ContinueProvider: FC = () => {
  const searchParams = useSearchParams();
  const added = searchParams.get('added');
  const continueId = searchParams.get('continue');
  const user = useUser();
  const { data: integrations, isLoading } = usePickerChannels(true, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: [],
  });
  const Provider = useMemo(() => {
    if (!added) {
      return Null;
    }
    return (
      continueProviderList[added as keyof typeof continueProviderList] || Null
    );
  }, [added]);

  if (!added || !continueId || !integrations || isLoading) {
    return null;
  }

  const { connectedIds, used } = pickerChannels(integrations);
  return (
    <ContinueModal
      key={`${added}:${continueId}`}
      added={added}
      continueId={continueId}
      integrations={connectedIds}
      channelQuota={{
        used,
        total: user?.totalChannels || 0,
      }}
      provider={Provider}
    />
  );
};

interface PickerProps {
  continueId: string;
  added: string;
  provider: FC<ContinueProviderProps> & { multiple?: boolean };
  integrations: string[];
  channelQuota: { used: number; total: number };
}

const ModalContent: FC<
  PickerProps & { refreshChannelsAndCloseIfActive: () => void }
> = ({
  continueId,
  added,
  provider: Provider,
  refreshChannelsAndCloseIfActive,
  integrations,
  channelQuota,
}) => {
  const fetch = useFetch();
  const toaster = useToaster();

  const onSave = useCallback(
    async (data: any) => {
      const response = await fetch(
        `/integrations/provider/${continueId}/connect`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
      if (
        response.status !== HttpStatusCode.Ok &&
        response.status !== HttpStatusCode.Created
      ) {
        if (response.status !== HttpStatusCode.PaymentRequired) {
          const errorData = await response.json().catch(() => ({}));
          toaster.show(
            errorData.message || 'Failed to save channel configuration',
            'warning'
          );
        }
        refreshChannelsAndCloseIfActive();
        return;
      }
      if (data?.pages) {
        const result = await response.json();
        toaster.show(
          pageSelectionMessage(result, data.pages),
          result.failed.length ? 'warning' : 'success'
        );
        if (!result.saved.length) return;
      }
      refreshChannelsAndCloseIfActive();
    },
    [fetch, continueId, refreshChannelsAndCloseIfActive, toaster]
  );

  return (
    <IntegrationContext.Provider
      value={{
        date: newDayjs(),
        value: [],
        allIntegrations: [],
        integration: {
          editor: 'normal',
          additionalSettings: '',
          display: '',
          time: [
            {
              time: 0,
            },
          ],
          id: continueId,
          type: '',
          name: '',
          picture: '',
          inBetweenSteps: true,
          changeNickName: false,
          changeProfilePicture: false,
          identifier: added,
        },
      }}
    >
      <Provider
        onSave={onSave}
        existingId={Provider.multiple ? [] : integrations}
        allowMultiple={!!channelQuota.total}
        maxNew={Math.max(1, channelQuota.total - channelQuota.used)}
        connectedIds={integrations}
        channelQuota={channelQuota}
      />
    </IntegrationContext.Provider>
  );
};

const ContinueModal: FC<PickerProps> = (props) => {
  const { openModal, closeById } = useModals();
  const { mutate } = useSWRConfig();
  const id = useId();
  // Background list updates must not restart an open selection.
  const [picker] = useState(props);

  useEffect(() => {
    let active = true;
    openModal({
      id,
      title: 'Configure Channel',
      onClose: () => {
        active = false;
        const url = new URL(window.location.href);
        url.searchParams.delete('added');
        url.searchParams.delete('continue');
        // Clear the picker route before another badge click can supersede it.
        window.history.replaceState(null, '', url);
      },
      // Provider keys are shared across logins. Fetch candidates anew on every open.
      children: (close) => (
        <SWRConfig value={{ provider: () => new Map() }}>
          <ModalContent
            {...picker}
            refreshChannelsAndCloseIfActive={() => {
              mutate('/integrations/list');
              // A save can finish after the user dismissed this picker.
              if (active) close();
            }}
          />
        </SWRConfig>
      ),
    });
    return () => {
      if (active) closeById(id);
      active = false;
    };
  }, [closeById, id, mutate, openModal, picker]);

  return null;
};
