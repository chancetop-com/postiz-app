import useSWR, { type SWRConfiguration } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

interface PickerChannel {
  id: string;
  internalId: string;
  refreshNeeded?: boolean;
  bindingId?: string | null;
}

export function usePickerChannels(
  enabled: boolean,
  config?: SWRConfiguration<PickerChannel[]>
) {
  const fetch = useFetch();
  return useSWR<PickerChannel[]>(
    enabled ? '/integrations/list' : null,
    async (path: string) => (await (await fetch(path)).json()).integrations,
    config
  );
}

export function pickerChannels(channels: PickerChannel[]) {
  const connected = channels.filter(
    (channel) => !channel.refreshNeeded && !channel.bindingId
  );
  // The login row already occupies one channel slot while the picker is open.
  return {
    connectedIds: connected.map((channel) => channel.internalId),
    used: connected.length - 1,
  };
}
