import useSWRMutation from 'swr/mutation';
import { useCustomProviderFunction } from './use.custom.provider.function';
import { useIntegration } from './use.integration';

type AudioQuery = { q: string; type: string };

// Preview URLs are short-lived. Only load them on demand for this channel.
export function useProviderAudioSearch(name: 'audioSearch' | 'musicSearch') {
  const { integration } = useIntegration();
  const { get } = useCustomProviderFunction();
  const { trigger } = useSWRMutation<unknown, Error, string, AudioQuery | undefined>(
    [integration?.id, name].join('/'),
    (_, { arg }) => get(name, arg),
    { populateCache: false, revalidate: false }
  );
  return trigger;
}
