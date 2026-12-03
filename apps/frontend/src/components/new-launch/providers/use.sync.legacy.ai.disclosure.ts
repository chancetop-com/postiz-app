import { useEffect } from 'react';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';

/**
 * Syncs legacy `is_ai_generated` form values into `made_with_ai` when the new
 * field has not yet been set.
 */
export const useSyncLegacyAiDisclosure = () => {
  const { watch, setValue } = useSettings();
  const madeWithAi = watch('made_with_ai');
  const legacyAiGenerated = watch('is_ai_generated');

  useEffect(() => {
    if (madeWithAi === undefined && typeof legacyAiGenerated === 'boolean') {
      setValue('made_with_ai', legacyAiGenerated, { shouldDirty: false });
    }
  }, [madeWithAi, legacyAiGenerated, setValue]);
};
