import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SocialCommentImportActivity } from '@gitroom/orchestrator/activities/social-comment-import.activity';
import { dmDatabase } from './direct-message-harness';
import { graph, instagram, startComments } from './social-comment-harness';

// Use a dedicated database. Dispatch can pick up any enabled channel in it.
const address = process.env.SOCIAL_COMMENTS_TEST_TEMPORAL;
it.runIf(address && dmDatabase)(
  'imports through the main queue after upgrade and keeps signed messages working through subscription setup and rollback',
  async () => {
    if (!address || !/^127\.0\.0\.1:\d+$/.test(address))
      throw Error('Use a disposable local Temporal server');
    const { Connection, Client } = await import('@temporalio/client');
    const { NativeConnection, Worker } = await import('@temporalio/worker');
    const namespace = 'comments-' + randomUUID();
    const connection = await Connection.connect({ address });
    const native = await NativeConnection.connect({ address });
    const inbox = await startComments();
    try {
      vi.stubEnv('AUTOMATIONS_VERIFY_TOKEN', 'fixture');
      vi.stubEnv('COMMENT_AUTOMATIONS_WEBHOOKS_ONLY', 'true');
      vi.stubEnv('INSTAGRAM_APP_ID', '808');
      vi.stubEnv('INSTAGRAM_APP_SECRET', 'local-instagram');
      vi.stubEnv('META_COMMENTS_ENABLED', 'false');
      const account = '4521';
      const shop = await instagram(inbox, account);
      const send = async (mid: string) => {
        const response = await inbox.deliver(
          {
            object: 'instagram',
            entry: [
              {
                id: account,
                messaging: [
                  {
                    sender: { id: '888' },
                    recipient: { id: account },
                    timestamp: Date.now(),
                    message: { mid, text: mid },
                  },
                ],
              },
            ],
          },
          'instagram-standalone',
          'local-instagram'
        );
        expect(response.status).toBe(200);
      };
      const challenge = await shop.http(
        '/public/automations/instagram-standalone?hub.mode=subscribe&hub.verify_token=fixture&hub.challenge=1234'
      );
      expect(await challenge.text()).toBe('1234');
      await send('before');

      let fields = ['messages'];
      const timestamp = new Date().toISOString();
      let throttle = false;
      let reset = 0;
      let resumed = 0;
      graph(({ pathname, searchParams }) => {
        if (pathname.endsWith('/subscribed_apps')) {
          if (throttle) {
            throttle = false;
            reset = Date.now() + 1000;
            return Response.json(
              { error: { code: 17 } },
              { status: 429, headers: { 'Retry-After': '1' } }
            );
          }
          if (reset && !resumed) resumed = Date.now();
          const update = searchParams.get('subscribed_fields');
          if (update) {
            fields = update.split(',');
            return { success: true };
          }
          return { data: [{ id: '808', subscribed_fields: fields }] };
        }
        if (pathname.endsWith('/me/media'))
          return { data: [{ id: '801', caption: 'Fixture', timestamp }] };
        if (pathname.endsWith('/801/comments'))
          return {
            data: [
              {
                id: '701',
                text: 'Historical question',
                timestamp,
                replies: { data: [] },
              },
            ],
          };
      });
      vi.stubEnv('META_COMMENTS_ENABLED', 'true');
      const capabilities = async () =>
        (await shop.http(shop.path + 'capabilities')).json();
      expect(await capabilities()).toMatchObject({ mode: 'archive' });
      expect(fields.sort()).toEqual(['comments', 'messages']);
      await send('during');

      await connection.workflowService.registerNamespace({
        namespace,
        workflowExecutionRetentionPeriod: { seconds: 86400 },
      });
      const client = new Client({ connection, namespace });
      const jobs = inbox.app.get(SocialCommentImportActivity);
      const worker = await Worker.create({
        namespace,
        taskQueue: 'main',
        connection: native,
        workflowsPath: join(
          process.cwd(),
          'apps/orchestrator/src/workflows/index.ts'
        ),
        activities: {
          reconcileSocialSubscriptions:
            jobs.reconcileSocialSubscriptions.bind(jobs),
          pendingSocialComments: jobs.pendingSocialComments.bind(jobs),
          scheduleSocialComments: jobs.scheduleSocialComments.bind(jobs),
          importSocialComments: jobs.importSocialComments.bind(jobs),
        },
      });
      await worker.runUntil(async () => {
        // Lose only the comment subscription at the provider. A channel
        // switch cannot repair it; the daily workflow must preserve DMs.
        fields = ['messages'];
        expect((await shop.http(shop.path + 'discussions')).ok).toBe(true);
        expect(fields).toEqual(['messages']);
        throttle = true;
        await client.workflow.execute('socialCommentSubscriptionWorkflow', {
          taskQueue: 'main',
          workflowId: 'social-comment-subscriptions',
          workflowExecutionTimeout: '30 seconds',
          args: [],
        });
        expect(fields.sort()).toEqual(['comments', 'messages']);
        expect(reset).toBeGreaterThan(0);
        expect(resumed).toBeGreaterThanOrEqual(reset);
        await client.workflow.execute('socialCommentDispatchWorkflow', {
          taskQueue: 'main',
          workflowId: 'social-comment-dispatch',
          workflowExecutionTimeout: '30 seconds',
          args: [],
        });
        await client.workflow
          .getHandle('social-comment-import-instagram-standalone')
          .result();
      });
      const list = await shop.http(shop.path + 'discussions');
      expect(await list.json()).toMatchObject({
        rows: [{ root: { text: 'Historical question' } }],
      });

      vi.stubEnv('META_COMMENTS_ENABLED', 'false');
      expect((await shop.http(shop.path + 'capabilities')).status).toBe(403);
      expect(fields.sort()).toEqual(['comments', 'messages']);
      await send('after');
      const { conversations } = await shop.get(
        'conversations?integrationId=' + shop.id
      );
      expect(conversations).toMatchObject([{ unreadCount: 3 }]);
      const history = await shop.get(
        'conversations/' +
          conversations[0].id +
          '/messages?integrationId=' +
          shop.id
      );
      expect(history.messages).toMatchObject([
        { text: 'before' },
        { text: 'during' },
        { text: 'after' },
      ]);
    } finally {
      await inbox.close();
      await native.close();
      await connection.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
  60000
);
