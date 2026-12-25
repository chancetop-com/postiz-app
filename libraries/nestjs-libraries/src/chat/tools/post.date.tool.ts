import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  actorFrom,
  checkAuth,
} from '@gitroom/nestjs-libraries/chat/auth.context';

export type PostDateScheduleCheck = (organization: {
  id: string;
  createdAt?: string | Date;
}) => Promise<void>;

export const POST_DATE_SCHEDULE_CHECK = 'POST_DATE_SCHEDULE_CHECK';

@Injectable()
export class PostDateTool implements AgentToolInterface {
  constructor(
    private _postsService: PostsService,
    @Optional()
    @Inject(POST_DATE_SCHEDULE_CHECK)
    private _scheduleCheck?: PostDateScheduleCheck
  ) {}
  name = 'postDateTool';
  optionalOnSelfHosted = true;

  setScheduleCheck(check: PostDateScheduleCheck) {
    this._scheduleCheck = check;
  }

  run() {
    return createTool({
      id: 'postDateTool',
      mcp: {
        annotations: {
          title: 'Update Post Date',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      description: `
Move an existing post (scheduled or draft) that was NOT published yet to a new publish date.
Only the date changes - the content, the settings, the attachments and the state stay exactly as they are: a scheduled post is published at the new date, a draft stays a draft.
Find the post first (list your posts) and pass its "id" here.
It moves the post on that one channel (with its comments) - when the same post was created for several channels, call it once per post id.
A repeating post is listed once per repetition with the same id - moving it moves the start of the series, and all the repetitions follow the new date.
The new date must be in the future.
If validation fails, the result contains output.errors describing what to fix; the call can be retried with corrected parameters.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the post to move'),
        date: z
          .string()
          .describe(
            'The new date of the post, the local time in "timezone", or UTC time when no timezone is passed'
          ),
        timezone: z
          .string()
          .optional()
          .describe(
            'IANA timezone name the date is in, like America/New_York. Leave it out for UTC. When you pass it, pass the date without an offset (no Z or +hh:mm)'
          ),
      }),
      outputSchema: z.object({
        output: z
          .object({
            postId: z.string(),
            publishDate: z.string(),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organization = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        );
        const organizationId = organization.id;
        const assertScheduleAllowed = this._scheduleCheck
          ? () => this._scheduleCheck!(organization)
          : process.env.STRIPE_PUBLISHABLE_KEY
          ? async () => {
              throw new Error('Post schedule policy check is not configured');
            }
          : undefined;

        try {
          const output = await this._postsService.updatePostDate(
            organizationId,
            inputData.id,
            inputData.date,
            inputData.timezone,
            assertScheduleAllowed,
            actorFrom(context)
          );

          return { output };
        } catch (err: any) {
          // SubscriptionException (402) carries { section, action } and its
          // default HttpException message is not readable for the model.
          const message =
            err instanceof HttpException && err.getStatus() === 402
              ? 'You have reached the maximum number of posts for your subscription. Please upgrade your subscription to add more posts.'
              : err?.message || 'Failed to update the post date';
          return {
            output: {
              errors: message,
            },
          };
        }
      },
    });
  }
}
