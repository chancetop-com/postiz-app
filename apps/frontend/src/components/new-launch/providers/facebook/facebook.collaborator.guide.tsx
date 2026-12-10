'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Verified Page ID of Coca-Cola (United States), used as the worked example
// in the manual collaborator guide.
const COCA_COLA_PAGE_ID = '820882001277849';

/**
 * Static "how to find a Page ID" guide for manual collaborator entry. It
 * follows the recorded lookup evidence in the spec's prototype dir
 * (coca-search.png, coca-page.png, README.md) and page-id-verification.md;
 * those review artifacts are not shipped in the app bundle, so only the
 * public Ad Library page is linked.
 */
export const FacebookCollaboratorGuide: FC = () => {
  const t = useT();
  return (
    <div className="bg-newBgColor border-newTableBorder border rounded-[6px] p-[10px] flex flex-col gap-[6px] text-[12px]">
      <div className="flex items-center justify-between gap-[8px]">
        <div className="font-[500] text-textColor">
          {t(
            'facebook_collaborator_find_id_title',
            "How to find a collaborator's Facebook Page ID"
          )}
        </div>
        <a
          href="https://www.facebook.com/ads/library/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-textColor opacity-80 hover:opacity-100 underline shrink-0"
        >
          {t(
            'facebook_collaborator_find_id_ad_library_link',
            'Open Meta Ad Library ↗'
          )}
        </a>
      </div>
      <ol className="list-decimal pl-[16px] flex flex-col gap-[4px] opacity-80">
        <li>
          {t(
            'facebook_collaborator_find_id_step_country',
            'Choose All for location and All ads for the ad category.'
          )}
        </li>
        <li>
          {t(
            'facebook_collaborator_find_id_step_search',
            'Search the Page display name, then pick the Page under Advertisers. Check the Facebook username and region so you do not choose a same-name Page.'
          )}
        </li>
        <li>
          {t(
            'facebook_collaborator_find_id_step_copy',
            'Copy the digits after view_all_page_id= in the address bar. That is the Page ID, not the Library ID shown on an ad card.'
          )}
        </li>
      </ol>

      <div className="bg-newBgColorInner border-newTableBorder border rounded-[6px] p-[8px] flex flex-col gap-[4px]">
        <div className="font-[500] text-textColor">
          {t(
            'facebook_collaborator_example_title',
            'Verified example: Coca-Cola (United States)'
          )}
        </div>
        <div className="opacity-80">@CocaColaUnitedStates · United States</div>
        <div className="opacity-80">view_all_page_id={COCA_COLA_PAGE_ID}</div>
        <a
          href={`https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&search_type=page&view_all_page_id=${COCA_COLA_PAGE_ID}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-textColor opacity-80 hover:opacity-100 underline"
        >
          {t(
            'facebook_collaborator_example_link',
            'Open the verified Coca-Cola example ↗'
          )}
        </a>
      </div>

      <div className="opacity-80">
        {t(
          'facebook_collaborator_eligibility_note',
          'Finding a Page ID does not confirm that the Page can be invited. For a Page on the New Pages Experience, the invitation API requires the delegate Page ID; its relationship to the Ad Library ID is not confirmed, so this guide does not convert or substitute IDs.'
        )}
      </div>
      <div className="opacity-80">
        {t(
          'facebook_collaborator_library_id_note',
          'If the Page cannot be found, ask the collaborator to send their Page ID. Do not copy any other number from the Page.'
        )}
      </div>
    </div>
  );
};
