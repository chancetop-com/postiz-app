import type { SocialCommentImportActivity } from '../activities/social-comment-import.activity';
import type { CommentImportJob } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment-import.service';

// Every channel gets one separately leased page. A failed activity is
// recoverable from its own lease and must not cancel the rest of the round.
export async function importCommentPages(
  worker: Pick<SocialCommentImportActivity, 'importSocialComments'>,
  jobs: CommentImportJob[]
) {
  const results = await Promise.allSettled(
    jobs.map((job) => worker.importSocialComments(job))
  );
  return results.some(
    (result) => result.status === 'fulfilled' && result.value
  );
}
