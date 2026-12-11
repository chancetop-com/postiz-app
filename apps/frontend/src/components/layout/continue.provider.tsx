import React, { FC, useCallback, useEffect, useMemo } from 'react';
import { HttpStatusCode } from 'axios';
import { useRouter, useSearchParams } from 'next/navigation';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useSWRConfig } from 'swr';
import {
  pickerChannels,
  usePickerChannels,
} from '../launches/helpers/use-picker-channels';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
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
  const { mutate } = useSWRConfig();
  const searchParams = useSearchParams();
  const added = searchParams.get('added');
  const continueId = searchParams.get('continue');
  const router = useRouter();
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
  const refreshList = useCallback(() => {
    mutate('/integrations/list');
    const url = new URL(window.location.href);
    url.searchParams.delete('added');
    url.searchParams.delete('continue');
    router.push(url.toString());
  }, []);
  const Provider = useMemo(() => {
    if (!added) {
      return Null;
    }
    return (
      continueProviderList[added as keyof typeof continueProviderList] || Null
    );
  }, [added]);

  // the modal reads the list once, when it opens
  if (!added || !continueId || !integrations || isLoading) {
    return null;
  }

  const { connectedIds, used } = pickerChannels(integrations);
  return (
    <ContinueModal
      refreshList={refreshList}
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

const ModalContent: FC<{
  continueId: string;
  added: any;
  provider: any;
  closeModal: () => void;
  integrations: string[];
  channelQuota: { used: number; total: number };
}> = ({
  continueId,
  added,
  provider: Provider,
  closeModal,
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
        closeModal();
        return;
      }
      if (data?.pages) {
        const result = await response.json();
        toaster.show(pageSelectionMessage(result, data.pages), result.failed.length ? 'warning' : 'success');
        if (!result.saved.length) return;
      }
      closeModal();
    },
    [fetch, continueId, closeModal, toaster]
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

const ContinueModal: FC<{
  continueId: string;
  added: any;
  provider: any;
  integrations: string[];
  channelQuota: { used: number; total: number };
  refreshList: () => void;
}> = (props) => {
  const modals = useModals();

  useEffect(() => {
    modals.openModal({
      title: 'Configure Channel',
      children: (close) => (
        <ModalContent
          {...props}
          closeModal={() => {
            props.refreshList();
            close();
          }}
        />
      ),
    });
  }, []);

  return null;
};
