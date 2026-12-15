import { mergeConfig } from 'vitest/config';
import base from '../../../../vitest.config.mts';

export default mergeConfig(base, {
  test: {
    include: [
      '.scratch/postiz-v2.26.4-implementation/rehearsals/12/fb-pending-replay.spec.ts',
    ],
  },
});
