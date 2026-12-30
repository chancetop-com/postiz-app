'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Verified Page IDs from .scratch/facebook-page-publishing-capabilities/page-id-verification.md
// and live-verified logged-out transparency / page-source checks.
const examples = {
  location: (t: ReturnType<typeof useT>) => ({
    pageId: '11081890741',
    profileId: '100064316636350',
    slug: 'Disneyland',
    description: 'Amusement & Theme Park',
    title: t('location_find_id_title', 'How to find a Facebook Page ID'),
    requirement: t(
      'location_find_id_step_place',
      'Make sure the target Facebook Page has a physical address (e.g. a store, landmark, or venue with an address or check-ins; brand-only Pages without an address will fail).'
    ),
    exampleTitle: t(
      'location_find_id_example_title',
      'Verified Ad Library example: Disneyland'
    ),
    link: t(
      'location_find_id_example_link',
      'Open the verified Disneyland example ↗'
    ),
    eligibility: '',
  }),
  collaborator: (t: ReturnType<typeof useT>) => ({
    pageId: '820882001277849',
    profileId: '100064359142431',
    slug: 'CocaColaUnitedStates',
    description: 'United States',
    title: t(
      'facebook_collaborator_find_id_title',
      "How to find a collaborator's Facebook Page ID"
    ),
    requirement: t(
      'facebook_collaborator_guide_requirement',
      'Must be a Facebook Page (not a personal profile). No physical address is required. Each Page can send up to 10 collaborator invitations in a rolling 24-hour window.'
    ),
    exampleTitle: t(
      'facebook_collaborator_example_title',
      'Verified Ad Library example: Coca-Cola (United States)'
    ),
    link: t(
      'facebook_collaborator_example_link',
      'Open the verified Coca-Cola example ↗'
    ),
    eligibility: t(
      'facebook_collaborator_eligibility_note',
      'Finding a Page ID does not confirm that the Page can be invited. For a Page on the New Pages Experience, the invitation API requires the delegate Page ID.'
    ),
  }),
};

// Facebook and Instagram locations both use a Facebook Page ID.
// Instagram collaborators use a username and do not render this guide.
export const PageIdLookupGuide: FC<{
  variant?: keyof typeof examples;
}> = ({ variant = 'location' }) => {
  const t = useT();
  const example = examples[variant](t);
  const { pageId, profileId, slug } = example;
  const urls = [
    'https://www.facebook.com/' + slug + '/?sk=about_profile_transparency',
    'https://www.facebook.com/profile.php?id=' +
      profileId +
      '&sk=about_profile_transparency',
  ];

  return (
    <div className="bg-newBgColor border-newTableBorder border rounded-[6px] p-[10px] flex flex-col gap-[6px] text-[12px]">
      <div className="flex items-center justify-between gap-[8px]">
        <div className="font-[500] text-textColor">{example.title}</div>
        <a
          href="https://www.facebook.com/ads/library/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-textColor opacity-80 hover:opacity-100 underline shrink-0"
        >
          {t('location_find_id_ad_library_link', 'Open Meta Ad Library ↗')}
        </a>
      </div>

      <div className="opacity-80">{example.requirement}</div>

      <ol className="list-decimal pl-[16px] flex flex-col gap-[4px] opacity-80">
        <li>
          {t(
            'page_id_find_step_business_suite',
            "For your own or a partner's Page: go to Meta Business Suite → Settings → Accounts → Pages and copy the numeric Page ID shown under the Page (if there is no Business Portfolio, switch to the Page in Meta Business Suite and copy the digits after asset_id= in the URL)."
          )}
        </li>
        <li>
          {t(
            'page_id_find_step_ad_library',
            'In Meta Ad Library, select “All” and “All ads”. Search by Page name and choose the Page under Advertisers. Check the username and region and skip generic Profile results. Copy the digits after view_all_page_id= in the address bar, even if the results fail to load while logged out. New or small Pages may not appear.'
          )}
        </li>
        <li>
          {t(
            'page_id_find_step_transparency_url',
            'If the Page is not in Ad Library: open the public Facebook Page URL while logged out of Facebook (for example, in a private/incognito window), append ?sk=about_profile_transparency (or &sk=about_profile_transparency if the URL already contains ?), dismiss the login popup, and copy the numeric Page ID under Page transparency.'
          )}
        </li>
        <li>
          {t(
            'page_id_find_step_page_source',
            'Or check View Page Source: open the public Facebook Page home, right-click → "View Page Source" (Ctrl+U / Cmd+Option+U), search for "associated_page_id" or "delegate_page", and copy the numeric id value (avoid searching bare "page_id", which can match the wrong 615... ID on posts).'
          )}
        </li>
      </ol>

      <div className="bg-newBgColorInner border-newTableBorder border rounded-[6px] p-[8px] flex flex-col gap-[4px]">
        <div className="font-[500] text-textColor">{example.exampleTitle}</div>
        <div className="opacity-80">
          @{slug} · {example.description}
        </div>
        <div className="opacity-80">view_all_page_id={pageId}</div>
        <a
          href={`https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&search_type=page&view_all_page_id=${pageId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-textColor opacity-80 hover:opacity-100 underline"
        >
          {example.link}
        </a>

        <div className="border-t border-newTableBorder pt-[4px] mt-[2px] flex flex-col gap-[2px]">
          <div className="font-[500] text-textColor">
            {t(
              'page_id_find_url_example_title',
              'Page transparency URL examples'
            )}
          </div>
          <div className="opacity-80">
            {t(
              'page_id_find_url_example_note',
              'Paste either URL into a window where you are logged out of Facebook. Page transparency shows Page ID {{pageId}}. Ignore {{profileId}} in the URL.',
              { pageId, profileId }
            )}
          </div>
          {urls.map((url) => (
            <code
              key={url}
              className="select-all break-all py-[2px] text-[11px]"
            >
              {url}
            </code>
          ))}
        </div>

        <div className="border-t border-newTableBorder pt-[4px] mt-[2px] flex flex-col gap-[2px]">
          <div className="font-[500] text-textColor">
            {t(
              'page_id_find_source_example_title',
              'View Page Source match on the Page home:'
            )}
          </div>
          <div className="opacity-80 break-all font-mono text-[11px]">
            &quot;associated_page_id&quot;:&quot;{pageId}&quot; ·
            &quot;delegate_page&quot;:&#123;&quot;id&quot;:&quot;{pageId}
            &quot;&#125;
          </div>
        </div>
      </div>

      <div className="opacity-80">
        {t(
          'page_id_find_pitfall_note',
          "Do not copy a personal profile ID, a 615... New Pages Experience URL ID, or an ad card's Library ID. If the Page still cannot be found, ask a Page admin to share the Page ID from Meta Business Suite."
        )}
      </div>

      {example.eligibility && (
        <div className="opacity-80">{example.eligibility}</div>
      )}
    </div>
  );
};
