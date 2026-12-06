export const dynamic = 'force-dynamic';
import { AdminMerchantProfilesComponent } from '@gitroom/frontend/components/admin/admin-merchant-profiles.component';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';

export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Merchant Profiles`,
  description: '',
};

export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px]">
      <AdminMerchantProfilesComponent />
    </div>
  );
}
