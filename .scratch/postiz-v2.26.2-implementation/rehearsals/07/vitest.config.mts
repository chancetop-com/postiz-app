import { mergeConfig } from 'vitest/config';
import base from '../../../../vitest.config.mts';

export default mergeConfig(base, {
  test: {
    include: [
      '.scratch/postiz-v2.26.2-implementation/rehearsals/07/session.spec.ts',
    ],
  },
});
