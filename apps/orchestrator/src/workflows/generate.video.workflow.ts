import { proxyActivities } from '@temporalio/workflow';
import type { VideoActivity } from '@gitroom/orchestrator/activities/video.activity';
import type { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';

const options = {
  startToCloseTimeout: '40 minute',
  taskQueue: 'main',
} as const;
const legacy = proxyActivities<VideoActivity>({
  ...options,
  retry: { maximumAttempts: 1 },
});
const recoverable = proxyActivities<VideoActivity>({
  ...options,
  retry: { maximumAttempts: 5 },
});

export async function generateVideoWorkflow({
  organizationId,
  body,
  mediaId,
  requestKey,
}: {
  organizationId: string;
  body: VideoDto;
  mediaId?: string;
  requestKey?: string;
}) {
  // Old histories have no stable operation identity and retain their single attempt.
  return mediaId
    ? recoverable.generateVideo(organizationId, body, mediaId, requestKey)
    : legacy.generateVideo(organizationId, body);
}
