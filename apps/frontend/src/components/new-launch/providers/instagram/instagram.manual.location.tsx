'use client';

import { FC, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import type { ManualLocationSelection } from '@gitroom/frontend/components/new-launch/providers/location.selector';
import {
  MANUAL_INPUT_CLASS,
  FACEBOOK_PAGE_ID_PATTERN,
} from '@gitroom/frontend/components/new-launch/providers/page.id.field';
import { isSubmitEnter } from '@gitroom/frontend/components/new-launch/providers/search.ui';

/** Manual Facebook Page ID form and lookup guide for Instagram Business locations. */
export const InstagramManualLocation: FC<{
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
    'instagram_location_id_placeholder',
    'Facebook Page ID (e.g. 102938475610293)'
  );
  const namePlaceholder = t(
    'instagram_location_name_placeholder',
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
        ? `${t('instagram_location_id_prefix', 'ID')}: ${trimmedManualId}`
        : t('instagram_location_id_badge', 'Facebook Page ID'),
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
            'instagram_location_id_invalid',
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
          'instagram_location_id_hint',
          'Must be a Facebook Page ID that has an address set. Display name is only shown in Postiz.'
        )}
      </div>
      <div className="bg-newBgColor border-newTableBorder border rounded-[6px] p-[10px] flex flex-col gap-[6px] text-[12px]">
        <div className="flex items-center justify-between gap-[8px]">
          <div className="font-[500] text-textColor">
            {t(
              'instagram_location_find_id_title',
              'How to find a Facebook Page ID'
            )}
          </div>
          <a
            href="https://www.facebook.com/ads/library/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-textColor opacity-80 hover:opacity-100 underline shrink-0"
          >
            {t(
              'instagram_location_find_id_ad_library_link',
              'Open Meta Ad Library ↗'
            )}
          </a>
        </div>
        <ol className="list-decimal pl-[16px] flex flex-col gap-[4px] opacity-80">
          <li>
            {t(
              'instagram_location_find_id_step_place',
              'Make sure the target Facebook Page has a physical address (e.g. a store, landmark, or venue with an address or check-ins; brand-only Pages without an address will fail).'
            )}
          </li>
          <li>
            {t(
              'instagram_location_find_id_step_ad_library',
              'For any public place Page: open Meta Ad Library (facebook.com/ads/library), choose "All" for location and "All Ads" for category, select the Page from search, and copy the digits after view_all_page_id= in the URL.'
            )}
          </li>
          <li>
            {t(
              'instagram_location_find_id_step_business_suite',
              'For your own Page: go to Meta Business Suite → Settings → Accounts → Pages and copy the numeric Page ID shown under the Page.'
            )}
          </li>
        </ol>
      </div>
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
