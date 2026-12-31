'use client';

import { FC } from 'react';
export const VideoFrame: FC<{
  url: string;
  autoplay?: boolean;
  className?: string;
  label?: string;
  onError?: () => void;
  onLoadedMetadata?: React.ReactEventHandler<HTMLVideoElement>;
}> = (props) => {
  const { url } = props;
  return (
    <video
      className={props.className ?? 'w-full h-full object-cover rounded-[4px]'}
      aria-label={props.label}
      onError={props.onError}
      onLoadedMetadata={props.onLoadedMetadata}
      src={url + '#t=0.1'}
      preload="metadata"
      autoPlay={!!props?.autoplay}
    />
  );
};
