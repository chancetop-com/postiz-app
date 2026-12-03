'use client';

import { EventEmitter } from 'events';
import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import { TopTitle } from '@gitroom/frontend/components/launches/helpers/top.title.component';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useMediaUpload } from '@gitroom/react/helpers/use.media.upload';
import { browserMediaRole } from '@gitroom/helpers/utils/browser-publishing';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { MediaBox } from '@gitroom/frontend/components/media/media.component';
const postUrlEmitter = new EventEmitter();

export const MediaSettingsLayout = () => {
  const [showPostSelector, setShowPostSelector] = useState(false);
  const [media, setMedia] = useState(undefined);
  const [callback, setCallback] = useState<{
    callback: (tag: {
      id: string;
      name: string;
      path: string;
      thumbnail: string;
      alt: string;
    }) => void;
    // eslint-disable-next-line @typescript-eslint/no-empty-function
  } | null>({
    callback: (params: {
      id: string;
      name: string;
      path: string;
      thumbnail: string;
      alt: string;
    }) => {},
  } as any);
  useEffect(() => {
    postUrlEmitter.on(
      'show',
      (params: {
        media: any;
        callback: (url: {
          id: string;
          name: string;
          path: string;
          thumbnail: string;
          alt: string;
        }) => void;
      }) => {
        setCallback(params);
        setMedia(params.media);
        setShowPostSelector(true);
      }
    );
    return () => {
      setShowPostSelector(false);
      setCallback(null);
      setMedia(undefined);
      postUrlEmitter.removeAllListeners();
    };
  }, []);
  const close = useCallback(() => {
    setShowPostSelector(false);
    setCallback(null);
    setMedia(undefined);
  }, []);
  if (!showPostSelector) {
    return <></>;
  }
  return (
    <MediaComponentInner
      media={media}
      onClose={close}
      onSelect={callback?.callback!}
    />
  );
};

export const useMediaSettings = () => {
  return useCallback((media: any) => {
    return new Promise((resolve) => {
      postUrlEmitter.emit('show', {
        media,
        callback: (value: any) => {
          resolve(value);
        },
      });
    });
  }, []);
};

export const CreateThumbnail: FC<{
  onSelect: (blob: Blob, timestampMs: number) => void;
  media:
    | {
        id: string;
        name?: string;
        path: string;
        thumbnail?: string;
        alt?: string;
      }
    | undefined;
}> = (props) => {
  const { onSelect, media } = props;
  const { backendUrl, storageProvider } = useVariables();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [frameReady, setFrameReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [useProxy, setUseProxy] = useState(false);
  const [error, setError] = useState('');
  const direct =
    storageProvider === 'azure' ||
    media?.path.startsWith('/') ||
    media?.path.startsWith('blob:') ||
    (typeof window !== 'undefined' &&
      media?.path.startsWith(window.location.origin + '/'));
  const proxyUrl =
    backendUrl + '/public/stream?url=' + encodeURIComponent(media?.path || '');

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const time = event.currentTarget.valueAsNumber;
    if (video.currentTime === time) return;
    setFrameReady(false);
    setCurrentTime(time);
    video.currentTime = time;
  };

  const updateFrame = () => {
    const video = videoRef.current;
    if (!video || video.seeking || video.readyState < 2) return;
    setCurrentTime(video.currentTime);
    setFrameReady(true);
  };

  const captureFrame = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (
      !video ||
      !canvas ||
      !frameReady ||
      video.seeking ||
      video.readyState < 2
    )
      return;
    setIsCapturing(true);
    setError('');
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const timestampMs = Math.round(video.currentTime * 1000);
      ctx.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.8)
      );
      if (!blob) throw new Error();
      onSelect(blob, timestampMs);
    } catch {
      setError(
        'Could not capture this frame. Try another frame or upload a cover.'
      );
    } finally {
      setIsCapturing(false);
    }
  };

  const formatTime = useCallback((seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }, []);

  if (!media) return null;

  return (
    <div className="flex flex-col space-y-4">
      <div className="relative bg-black rounded-lg overflow-hidden">
        <video
          ref={videoRef}
          src={direct && !useProxy ? media.path : proxyUrl}
          className="w-full h-[200px] object-contain"
          onDurationChange={(event) => {
            const seconds = event.currentTarget.duration;
            setDuration(Number.isFinite(seconds) ? seconds : 0);
          }}
          onLoadedData={updateFrame}
          onSeeked={updateFrame}
          onSeeking={() => setFrameReady(false)}
          onError={() => {
            setFrameReady(false);
            setDuration(0);
            if (direct && !useProxy && /^https?:\/\//i.test(media.path)) {
              setUseProxy(true);
            } else {
              setError(
                'Could not load this video. You can upload a cover or choose one from the gallery.'
              );
            }
          }}
          muted
          playsInline
          preload="auto"
          crossOrigin="anonymous"
        />
        <canvas ref={canvasRef} className="hidden" />
      </div>

      {error && <p role="alert">{error}</p>}
      {duration > 0 && (
        <>
          <div className="flex flex-col space-y-2">
            <input
              type="range"
              aria-label="Video frame time"
              min="0"
              max={duration}
              step="0.1"
              value={currentTime}
              onChange={handleSeek}
              className="w-full h-2 bg-fifth rounded-lg appearance-none cursor-pointer slider"
              style={{
                background: `linear-gradient(to right, #4f46e5 0%, #4f46e5 ${
                  (currentTime / duration) * 100
                }%, #374151 ${(currentTime / duration) * 100}%, #374151 100%)`,
              }}
            />
            <div className="flex justify-between text-sm text-textColor">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={captureFrame}
              disabled={!frameReady || isCapturing}
              className="bg-forth text-white px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCapturing ? 'Capturing...' : 'Select This Frame'}
            </button>
          </div>
        </>
      )}

      <style jsx>{`
        .slider::-webkit-slider-thumb {
          appearance: none;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: #4f46e5;
          cursor: pointer;
          border: 2px solid #ffffff;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }

        .slider::-moz-range-thumb {
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: #4f46e5;
          cursor: pointer;
          border: 2px solid #ffffff;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }
      `}</style>
    </div>
  );
};

export const MediaComponentInner: FC<{
  attachment?: boolean;
  onClose: () => void;
  onSelect: (media: {
    id: string;
    name: string;
    path: string;
    thumbnail: string;
    alt: string;
    thumbnailTimestamp?: number | null;
  }) => void;
  media:
    | {
        id: string;
        name?: string;
        path: string;
        thumbnail?: string;
        alt?: string;
        thumbnailTimestamp?: number;
      }
    | undefined;
}> = (props) => {
  const { onClose, onSelect, media, attachment } = props;
  const setActivateExitButton = useLaunchStore((e) => e.setActivateExitButton);
  const newFetch = useFetch();
  const upload = useMediaUpload();
  const modals = useModals();
  const [newThumbnail, setNewThumbnail] = useState<{
    file: File;
    preview: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [isEditingThumbnail, setIsEditingThumbnail] = useState(false);
  const [altText, setAltText] = useState<string>(media?.alt || '');
  const [loading, setLoading] = useState(false);
  const [thumbnail, setThumbnail] = useState<string | null>(
    props.media?.thumbnail || null
  );
  const [thumbnailTimestamp, setThumbnailTimestamp] = useState<number | null>(
    props.media?.thumbnailTimestamp ?? null
  );

  useEffect(
    () => () => {
      if (newThumbnail) URL.revokeObjectURL(newThumbnail.preview);
    },
    [newThumbnail]
  );

  const selectThumbnail = (file: File, timestamp: number | null) => {
    setNewThumbnail({ file, preview: URL.createObjectURL(file) });
    setThumbnailTimestamp(timestamp);
    setIsEditingThumbnail(false);
    setError('');
  };

  useEffect(() => {
    setActivateExitButton(false);
    return () => {
      setActivateExitButton(true);
    };
  }, []);

  const save = useCallback(async () => {
    if (!media) return;
    setLoading(true);
    setError('');
    try {
      let path = thumbnail || '';
      if (newThumbnail) {
        const { file } = newThumbnail;
        const confirmed = await upload(file, file.name, attachment ? 'media' : 'thumbnail');
        path = confirmed.path;
        if (!path) throw new Error('The uploaded cover has no address.');
        setThumbnail(path);
        setNewThumbnail(null);
      }
      if (attachment) {
        onSelect({ ...media, name: media.name || '', alt: altText, thumbnail: path, thumbnailTimestamp });
        onClose();
        return;
      }
      const response = await newFetch('/media/information', {
        method: 'POST',
        body: JSON.stringify({
          id: media.id,
          alt: altText,
          thumbnail: path,
          thumbnailTimestamp,
        }),
      });
      if (!response.ok) throw new Error('Could not save the video settings.');
      onSelect(await response.json());
      onClose();
    } catch {
      setError('Could not save media settings. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [
    media,
    attachment,
    newFetch,
    upload,
    onSelect,
    onClose,
    altText,
    newThumbnail,
    thumbnail,
    thumbnailTimestamp,
  ]);

  return (
    <div className="mt-[10px] flex flex-col gap-[20px]">
      <div className="flex flex-col space-y-2">
        <label className="text-sm text-textColor font-medium">
          Alt Text (for accessibility)
        </label>
        <input
          type="text"
          value={altText}
          onChange={(e) => setAltText(e.target.value)}
          placeholder="Describe the image/video content..."
          className="w-full px-3 py-2 bg-fifth border border-tableBorder rounded-lg text-textColor placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-forth focus:border-transparent"
        />
      </div>
      {media && browserMediaRole(media) === 'video' && (
        <>
          {/* Alt Text Input */}
          <div>
            {!isEditingThumbnail ? (
              <div className="flex flex-col">
                <div className="flex flex-col space-y-2">
                  <span className="text-sm text-textColor">Thumbnail:</span>
                  {(newThumbnail || thumbnail) && (
                    <img
                      src={newThumbnail?.preview || thumbnail}
                      alt="Current thumbnail"
                      className="max-w-full max-h-[500px] object-contain rounded-lg border border-tableBorder"
                    />
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-2 mt-[12px]">
                  <button
                    disabled={loading}
                    onClick={() => setIsEditingThumbnail(true)}
                    className="bg-third text-textColor px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 border border-tableBorder whitespace-nowrap"
                  >
                    Select Frame
                  </button>
                  <label className="bg-third text-textColor px-6 py-2 rounded-lg text-center cursor-pointer flex-1 border border-tableBorder whitespace-nowrap focus-within:ring-2">
                    Upload cover
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      disabled={loading}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) selectThumbnail(file, null);
                        event.currentTarget.value = '';
                      }}
                    />
                  </label>
                  <button
                    disabled={loading}
                    onClick={() =>
                      modals.openModal({
                        title: 'Media Library',
                        askClose: false,
                        closeOnEscape: true,
                        fullScreen: true,
                        size: 'calc(100% - 80px)',
                        height: 'calc(100% - 80px)',
                        children: (close) => (
                          <MediaBox
                            type="image-static"
                            closeModal={close}
                            setMedia={(m) => {
                              const [first] = m || [];
                              if (first) {
                                setNewThumbnail(null);
                                setThumbnail(first.path);
                                setThumbnailTimestamp(null);
                              }
                            }}
                          />
                        ),
                      })
                    }
                    className="bg-third text-textColor px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 border border-tableBorder whitespace-nowrap"
                  >
                    From Gallery
                  </button>
                  {(thumbnail || newThumbnail) && (
                    <button
                      disabled={loading}
                      onClick={() => {
                        setNewThumbnail(null);
                        setThumbnail(null);
                        setThumbnailTimestamp(null);
                      }}
                      className="bg-red-600 text-white px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 border border-red-700 whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div>
                {/* Back button */}
                <div className="flex justify-start">
                  <button
                    onClick={() => setIsEditingThumbnail(false)}
                    className="text-textColor hover:text-white transition-colors flex items-center space-x-2"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <path
                        d="M19 12H5M12 19L5 12L12 5"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>Back</span>
                  </button>
                </div>

                {/* Thumbnail Editor */}
                <CreateThumbnail
                  key={media.path}
                  onSelect={(blob: Blob, timestampMs: number) => {
                    selectThumbnail(
                      new File([blob], 'media.jpg', { type: blob.type }),
                      timestampMs
                    );
                  }}
                  media={media}
                />
              </div>
            )}
          </div>
        </>
      )}

      {error && <p role="alert">{error}</p>}
      {!isEditingThumbnail && (
        <div className="flex space-x-2 !mt-[20px]">
          <button
            disabled={loading}
            onClick={onClose}
            className="flex-1 bg-gray-600 text-white px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all"
          >
            Cancel
          </button>
          <button
            disabled={loading}
            onClick={save}
            className="flex-1 bg-forth text-white px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all"
          >
            Save Changes
          </button>
        </div>
      )}
    </div>
  );
};
