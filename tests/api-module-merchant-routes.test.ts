import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { ApiModule } from '@gitroom/backend/api/api.module';
import { AdminMerchantsController } from '@gitroom/backend/api/routes/admin-merchants.controller';
import { AuthMiddleware } from '@gitroom/backend/services/auth/auth.middleware';

// Regression for the review finding "routes are never mounted": the controller
// was imported and listed in the standalone testing modules of every merchant
// suite, but never registered on the real ApiModule, so every
// /admin/merchants* route was dead in the running application.
describe('ApiModule merchant routes', () => {
  it('mounts AdminMerchantsController on ApiModule behind AuthMiddleware', () => {
    const controllers =
      (Reflect.getMetadata('controllers', ApiModule) as unknown[]) || [];
    expect(controllers).toContain(AdminMerchantsController);

    const guarded: unknown[] = [];
    const recorder = {
      apply: (...middlewares: unknown[]) => ({
        forRoutes: (...routes: unknown[]) => {
          if (middlewares.includes(AuthMiddleware)) {
            guarded.push(...routes);
          }
        },
      }),
    };
    new ApiModule().configure(recorder as never);
    expect(guarded).toContain(AdminMerchantsController);
  });
});
