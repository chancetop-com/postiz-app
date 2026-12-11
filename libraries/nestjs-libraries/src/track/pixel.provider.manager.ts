import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PixelProviderAbstract } from '@gitroom/nestjs-libraries/track/pixel.provider.interface';

@Injectable()
export class PixelProviderManager {
  constructor(private _moduleRef: ModuleRef) {}

  getProviders(): { name: string; provider: PixelProviderAbstract }[] {
    const metadata: { target: any; provider: string }[] =
      Reflect.getMetadata('pixel-provider', PixelProviderAbstract) || [];

    return metadata.map((m) => ({
      name: m.provider,
      provider: this._moduleRef.get<PixelProviderAbstract>(m.target, {
        strict: false,
      }),
    }));
  }
}
