import { useCallback, useEffect, useRef, useState } from 'react';

type Preview = { id: string; previewUrl: string };

export function useAudioPreview() {
  const [playingId, setPlayingId] = useState('');
  const [selectedPreview, setSelectedPreview] = useState<
    '' | 'loading' | 'unavailable'
  >('');
  const player = useRef<HTMLAudioElement | undefined>(undefined);
  const pending = useRef<AbortController | undefined>(undefined);

  const stopPreview = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
    player.current?.pause();
    player.current = undefined;
    setPlayingId('');
    setSelectedPreview('');
  }, []);

  useEffect(() => stopPreview, [stopPreview]);

  const togglePreview = useCallback(
    (track: Preview) => {
      stopPreview();
      if (track.id === playingId || !track.previewUrl) return;
      const audio = new Audio(track.previewUrl);
      const finish = () => {
        if (player.current !== audio) return;
        player.current = undefined;
        setPlayingId('');
      };
      audio.onended = finish;
      player.current = audio;
      setPlayingId(track.id);
      audio.play().catch(finish);
    },
    [playingId, stopPreview]
  );

  const previewSelection = useCallback(
    async (
      id: string,
      load: (signal: AbortSignal) => Promise<Preview | undefined>
    ) => {
      stopPreview();
      if (id === playingId) return;
      const request = new AbortController();
      pending.current = request;
      setSelectedPreview('loading');
      const track = await load(request.signal).catch(() => undefined);
      if (request.signal.aborted) return;
      if (track?.previewUrl) togglePreview(track);
      else setSelectedPreview('unavailable');
    },
    [playingId, stopPreview, togglePreview]
  );

  return { playingId, selectedPreview, stopPreview, togglePreview, previewSelection };
}
