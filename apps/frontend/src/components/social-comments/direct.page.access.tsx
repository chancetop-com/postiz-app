import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export function DirectPageAccess() {
  const t = useT();
  return (
    <ListState
      message={t(
        'social_comments_direct_page',
        'Ask someone with direct access to the Facebook Page to authorize Instagram comments.'
      )}
    />
  );
}
