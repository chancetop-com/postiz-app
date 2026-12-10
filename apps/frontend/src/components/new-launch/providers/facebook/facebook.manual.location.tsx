'use client';

import { FC, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { ManualLocationSelection } from '@gitroom/frontend/components/new-launch/providers/location.selector';
import {
  FACEBOOK_PAGE_ID_PATTERN,
  MANUAL_INPUT_CLASS,
} from '@gitroom/frontend/components/new-launch/providers/page.id.field';
import { isSubmitEnter } from '@gitroom/frontend/components/new-launch/providers/search.ui';
import { PageIdLookupGuide } from '@gitroom/frontend/components/new-launch/providers/page.id.guide';

/**
 * Manual Facebook Page ID form for a Feed Location. It accepts a numeric Page
 * ID and an optional display name; it never looks the Page up (that needs
 * public Page search, a separate capability). Search mode is added to the
 * LocationSelector separately.
 */
export const FacebookManualLocation: FC<{
  onSelect: (selection: ManualLocationSelection) => void;
  onCancel: () => void;
}> = ({ onSelect, onCancel }) => {
  const t = useT();
  const [manualId, setManualId] = useState('');
  const [manualName, setManualName] = useState('');
  const trimmedManualId = manualId.trim();
  const isManualIdValid = FACEBOOK_PAGE_ID_PATTERN.test(trimmedManualId);
  const showManualIdError = trimmedManualId.length > 0 && !isManualIdValid;
  const idPlaceholder = t(
    'facebook_location_id_placeholder',
    'Facebook Page ID (e.g. 102938475610293)'
  );
  const namePlaceholder = t(
    'facebook_location_name_placeholder',
    'Display name (optional)'
  );

  const submitManualLocation = () => {
    if (!isManualIdValid) {
      return;
    }
    const trimmedName = manualName.trim();
    onSelect({
      location: {
        id: trimmedManualId,
        name: trimmedName || trimmedManualId,
      },
      subtitle: trimmedName
        ? `${t('facebook_location_id_prefix', 'ID')}: ${trimmedManualId}`
        : t('facebook_location_id_badge', 'Facebook Page ID'),
    });
  };

  return (
    <div className="bg-newBgColorInner border-newTableBorder border rounded-[8px] p-[12px] flex flex-col gap-[8px]">
      <input
        inputMode="numeric"
        aria-label={idPlaceholder}
        className={MANUAL_INPUT_CLASS}
        placeholder={idPlaceholder}
        value={manualId}
        onChange={(e) => setManualId(e.target.value)}
        onKeyDown={(event) => {
          if (isSubmitEnter(event)) {
            event.preventDefault();
            submitManualLocation();
          }
        }}
      />
      {showManualIdError && (
        <div className="text-[12px] text-red-400">
          {t(
            'facebook_location_id_invalid',
            'Location ID must contain digits only (e.g. 102938475610293).'
          )}
        </div>
      )}
      <input
        aria-label={namePlaceholder}
        className={MANUAL_INPUT_CLASS}
        placeholder={namePlaceholder}
        value={manualName}
        onChange={(e) => setManualName(e.target.value)}
        onKeyDown={(event) => {
          if (isSubmitEnter(event)) {
            event.preventDefault();
            submitManualLocation();
          }
        }}
      />
      <div className="text-[12px] opacity-70">
        {t(
          'facebook_location_id_hint',
          'Must be a Facebook Page ID that has an address set. Display name is only shown in Postiz.'
        )}
      </div>
      <PageIdLookupGuide />
      <div className="flex gap-[8px]">
        <button
          type="button"
          disabled={!isManualIdValid}
          className={clsx(
            'h-[34px] px-[14px] rounded-[6px] text-[13px]',
            isManualIdValid
              ? 'bg-btnPrimary text-white cursor-pointer'
              : 'bg-btnSimple text-textItemBlur cursor-not-allowed opacity-60'
          )}
          onClick={submitManualLocation}
        >
          {t('apply', 'Apply')}
        </button>
        <button
          type="button"
          className="h-[34px] px-[14px] rounded-[6px] text-[13px] bg-btnSimple text-btnText border border-newTableBorder hover:bg-boxHover cursor-pointer"
          onClick={onCancel}
        >
          {t('cancel', 'Cancel')}
        </button>
      </div>
    </div>
  );
};
