import { SocialComments } from '@gitroom/frontend/components/social-comments/social-comments.page';
import {
  commentAlertsEnabled,
  socialCommentFeatures,
  socialCommentsEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function SocialCommentsPage() {
  if (!socialCommentsEnabled()) return redirect('/launches');
  return (
    <SocialComments
      features={{ ...socialCommentFeatures(), alerts: commentAlertsEnabled() }}
    />
  );
}
