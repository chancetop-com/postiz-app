import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';

// Exercise the real storage predicate, configured when the test module boots.
export const streamDependency = (provide: import('@nestjs/common').Type) =>
  provide === MediaService
    ? {
        provide,
        useFactory: () =>
          new MediaService(
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never
          ),
      }
    : { provide, useValue: {} };
