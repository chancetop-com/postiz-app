import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import {
  VideoAbstract,
  VideoParams,
} from '@gitroom/nestjs-libraries/videos/video.interface';

export function isVideoAvailable(video?: {
  available?: boolean | (() => boolean);
}): boolean {
  if (!video) {
    return false;
  }
  return typeof video.available === 'function'
    ? Boolean(video.available())
    : Boolean(video.available);
}

@Injectable()
export class VideoManager {
  constructor(private _moduleRef: ModuleRef) {}

  isAvailable(video?: { available?: boolean | (() => boolean) }): boolean {
    return isVideoAvailable(video);
  }

  getAllVideos(): {
    identifier: string;
    title: string;
    dto: any;
    description: string;
    target: VideoAbstract<any>,
    tools: { functionName: string; output: string }[];
    placement: string;
    trial: boolean;
  }[] {
    return (Reflect.getMetadata('video', VideoAbstract) || [])
      .filter((f: any) => this.isAvailable(f))
      .map((p: any) => ({
        target: p.target,
        identifier: p.identifier,
        title: p.title,
        tools: p.tools,
        dto: p.dto,
        description: p.description,
        placement: p.placement,
        trial: p.trial,
      }));
  }

  checkAvailableVideoFunction(method: any) {
    const videoFunction = Reflect.getMetadata('video-function', method);
    return !videoFunction;
  }

  getVideoByName(
    identifier: string
  ): (VideoParams & { available: boolean; instance: VideoAbstract<any> }) | undefined {
    const video = (Reflect.getMetadata('video', VideoAbstract) || []).find(
      (p: any) => p.identifier === identifier
    );

    if (!video) {
      return undefined;
    }

    return {
      ...video,
      available: this.isAvailable(video),
      instance: this._moduleRef.get(video.target, {
        strict: false,
      }),
    };
  }
}
