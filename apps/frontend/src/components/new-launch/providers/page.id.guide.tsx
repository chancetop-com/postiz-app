'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

/**
 * Static "how to find a Facebook Page ID" guide for manual Location entry.
 * A Location ID is a Facebook Page ID, so the Facebook Page feed Location and
 * the Instagram Business location share this guide; only the form chrome
 * around it differs per provider. Collaborator entry has its own guide,
 * because a collaborator Page does not need a location.
 */
export const PageIdLookupGuide: FC = () => {
  const t = useT();
  return (
    <div className="bg-newBgColor border-newTableBorder border rounded-[6px] p-[10px] flex flex-col gap-[6px] text-[12px]">
      <div className="flex items-center justify-between gap-[8px]">
        <div className="font-[500] text-textColor">
          {t('location_find_id_title', 'How to find a Facebook Page ID')}
        </div>
        <a
          href="https://www.facebook.com/ads/library/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-textColor opacity-80 hover:opacity-100 underline shrink-0"
        >
          {t('location_find_id_ad_library_link', 'Open Meta Ad Library ↗')}
        </a>
      </div>
      <ol className="list-decimal pl-[16px] flex flex-col gap-[4px] opacity-80">
        <li>
          {t(
            'location_find_id_step_place',
            'Make sure the target Facebook Page has a physical address (e.g. a store, landmark, or venue with an address or check-ins; brand-only Pages without an address will fail).'
          )}
        </li>
        <li>
          {t(
            'location_find_id_step_ad_library',
            'For any public place Page: open Meta Ad Library (facebook.com/ads/library), choose "All" for location and "All Ads" for category, select the Page from search, and copy the digits after view_all_page_id= in the URL.'
          )}
        </li>
        <li>
          {t(
            'location_find_id_step_business_suite',
            'For your own Page: go to Meta Business Suite → Settings → Accounts → Pages and copy the numeric Page ID shown under the Page.'
          )}
        </li>
      </ol>
    </div>
  );
};
