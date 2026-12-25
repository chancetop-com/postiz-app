import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Integration } from '@prisma/client';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import {
  probeInstagramLogin,
  probeInstagramPage,
} from '@gitroom/nestjs-libraries/integrations/social/instagram.messaging';
import { subscribeMetaComments } from '@gitroom/nestjs-libraries/database/prisma/social-comments/meta.subscription';
import type { CommentChannel } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social-comment.repository';

const PAGE_SUBSCRIBED_FIELDS = new Set([
  'feed',
  'mention',
  'messages',
  'messaging_postbacks',
  'message_reactions',
  'messaging_referrals',
  'message_reads',
  'message_echoes',
  'message_deliveries',
]);

const IG_LOGIN_SUBSCRIBED_FIELDS = new Set([
  'comments',
  'live_comments',
  'mentions',
  'messages',
  'messaging_postbacks',
  'messaging_referral',
  'message_reactions',
  'messaging_seen',
  'story_insights',
]);

const IG_SCOPED_APP_ID = '17869712679695644';

function rejectInvalidFields(requested: string[], allowed: Set<string>) {
  const invalid = requested.filter((field) => !allowed.has(field));
  if (invalid.length) {
    return Response.json(
      {
        error: {
          code: 100,
          message: `Param subscribed_fields must be one of {${[...allowed].join(', ')}} - got "${invalid[0]}"`,
        },
      },
      { status: 400 }
    );
  }
  return undefined;
}

describe('Meta Graph v27 webhook subscriptions', () => {
  beforeEach(() => {
    vi.stubEnv('FACEBOOK_APP_ID', '909');
    vi.stubEnv('FACEBOOK_APP_SECRET', 'fb-secret');
    vi.stubEnv('INSTAGRAM_APP_ID', '1630621528802688');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'ig-secret');
    vi.stubEnv('DIRECT_MESSAGES_ENABLED', '1');
    vi.stubEnv('DIRECT_MESSAGES_WEBHOOKS_ONLY', '0');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('preserves existing DM fields on graph.instagram.com when id is an Instagram-scoped app id', async () => {
    let fields = ['messages', 'messaging_postbacks', 'messaging_seen'];
    const posts: string[][] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (init?.method === 'POST') {
        const requested = url.searchParams
          .get('subscribed_fields')!
          .split(',')
          .filter(Boolean);
        const rejected = rejectInvalidFields(
          requested,
          IG_LOGIN_SUBSCRIBED_FIELDS
        );
        if (rejected) return rejected;
        posts.push(requested);
        fields = requested;
        return Response.json({ success: true });
      }
      return Response.json({
        data: [{ id: IG_SCOPED_APP_ID, subscribed_fields: fields }],
      });
    });

    const result = await FacebookProvider.metaSubscribe(
      fetcher,
      'graph.instagram.com',
      'ig-token',
      '1630621528802688',
      ['comments']
    );

    expect(posts).toHaveLength(1);
    expect(result.sort()).toEqual([
      'comments',
      'messages',
      'messaging_postbacks',
      'messaging_seen',
    ]);
  });

  it('accepts a single unpaginated graph.instagram.com entry without an id field', async () => {
    let fields = ['messages'];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (init?.method === 'POST') {
        fields = url.searchParams.get('subscribed_fields')!.split(',');
        return Response.json({ success: true });
      }
      return Response.json({
        data: [{ subscribed_fields: fields }],
      });
    });

    const result = await FacebookProvider.metaSubscribe(
      fetcher,
      'graph.instagram.com',
      'ig-token',
      '1630621528802688',
      ['comments']
    );

    expect(result.sort()).toEqual(['comments', 'messages']);
  });

  it('selects the matching app id when graph.instagram.com returns multiple entries', async () => {
    let ownFields = ['messages'];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (init?.method === 'POST') {
        ownFields = url.searchParams.get('subscribed_fields')!.split(',');
        return Response.json({ success: true });
      }
      return Response.json({
        data: [
          { id: IG_SCOPED_APP_ID, subscribed_fields: ['story_insights'] },
          { id: '1630621528802688', subscribed_fields: ownFields },
        ],
      });
    });

    const result = await FacebookProvider.metaSubscribe(
      fetcher,
      'graph.instagram.com',
      'ig-token',
      '1630621528802688',
      ['comments']
    );

    expect(result.sort()).toEqual(['comments', 'messages']);
  });

  it.each([
    {
      name: 'multiple unmatched entries',
      payload: {
        data: [
          { id: '111', subscribed_fields: ['messages'] },
          { id: '222', subscribed_fields: ['comments'] },
        ],
      },
    },
    {
      name: 'paginated response',
      payload: {
        data: [{ id: IG_SCOPED_APP_ID, subscribed_fields: ['messages'] }],
        paging: { next: 'https://graph.instagram.com/v27.0/me/subscribed_apps?after=x' },
      },
    },
    {
      name: 'null single entry',
      payload: {
        data: [null],
      },
    },
  ])(
    'fails closed on graph.instagram.com without posting for $name',
    async ({ payload }) => {
      const posts: string[] = [];
      const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === 'POST') posts.push(input);
        return Response.json(payload);
      });

      await expect(
        FacebookProvider.metaSubscribe(
          fetcher,
          'graph.instagram.com',
          'ig-token',
          '1630621528802688',
          ['comments']
        )
      ).rejects.toThrow('Incomplete subscription list');
      expect(posts).toHaveLength(0);
    }
  );

  it('rejects a single empty object entry on graph.instagram.com as invalid subscribed fields', async () => {
    const fetcher = vi.fn(async () => Response.json({ data: [{}] }));

    await expect(
      FacebookProvider.metaSubscribe(
        fetcher,
        'graph.instagram.com',
        'ig-token',
        '1630621528802688',
        ['comments']
      )
    ).rejects.toThrow('Invalid subscribed fields');
  });

  it('installs fresh on empty graph.instagram.com list and reads back the scoped-id entry', async () => {
    let installed = false;
    let fields: string[] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (init?.method === 'POST') {
        const requested = url.searchParams.get('subscribed_fields')!.split(',');
        const rejected = rejectInvalidFields(
          requested,
          IG_LOGIN_SUBSCRIBED_FIELDS
        );
        if (rejected) return rejected;
        installed = true;
        fields = requested;
        return Response.json({ success: true });
      }
      return Response.json({
        data: installed
          ? [{ id: IG_SCOPED_APP_ID, subscribed_fields: fields }]
          : [],
      });
    });

    const result = await FacebookProvider.metaSubscribe(
      fetcher,
      'graph.instagram.com',
      'ig-token',
      '1630621528802688',
      ['messages', 'messaging_postbacks']
    );

    expect(result.sort()).toEqual(['messages', 'messaging_postbacks']);
  });

  it('does not adopt another app subscription on graph.facebook.com', async () => {
    let ownFields: string[] | undefined;
    const posts: string[][] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (init?.method === 'POST') {
        const requested = url.searchParams.get('subscribed_fields')!.split(',');
        posts.push(requested);
        ownFields = requested;
        return Response.json({ success: true });
      }
      return Response.json({
        data: [
          { id: '777', subscribed_fields: ['messages', 'ratings'] },
          ...(ownFields
            ? [{ id: '909', subscribed_fields: ownFields }]
            : []),
        ],
      });
    });

    const result = await FacebookProvider.metaSubscribe(
      fetcher,
      'graph.facebook.com',
      'page-token',
      '909',
      ['feed']
    );

    expect(posts).toEqual([['feed']]);
    expect(result).toEqual(['feed']);
  });

  it('maps linked Instagram app fields to valid Page fields in probeInstagramPage', async () => {
    let pageFields = ['feed'];
    const posted: string[][] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const path = url.pathname.replace(/^\/v[\d.]+/, '');
      if (path === '/me') {
        return Response.json({
          id: '1000969836422314',
          instagram_business_account: { id: '17841477897996922' },
        });
      }
      if (path === '/debug_token') {
        return Response.json({
          data: {
            app_id: '909',
            profile_id: '1000969836422314',
            is_valid: true,
            scopes: ['pages_manage_metadata', 'instagram_manage_messages'],
          },
        });
      }
      if (path === '/1000969836422314/conversations') {
        return Response.json({ data: [] });
      }
      if (path === '/909/subscriptions') {
        return Response.json({
          data: [
            {
              object: 'instagram',
              active: true,
              fields: [
                'comments',
                'mentions',
                'messages',
                'messaging_postbacks',
                'messaging_referral',
                'message_reactions',
                'messaging_seen',
              ].map((name) => ({ name })),
            },
          ],
        });
      }
      if (path === '/me/subscribed_apps') {
        if (init?.method === 'POST') {
          const requested = url.searchParams
            .get('subscribed_fields')!
            .split(',')
            .filter(Boolean);
          const rejected = rejectInvalidFields(
            requested,
            PAGE_SUBSCRIBED_FIELDS
          );
          if (rejected) return rejected;
          posted.push(requested);
          pageFields = requested;
          return Response.json({ success: true });
        }
        return Response.json({
          data: [{ id: '909', subscribed_fields: pageFields }],
        });
      }
      throw new Error('Unexpected fetch: ' + url.href);
    });

    const channel = {
      internalId: '17841477897996922',
      token: 'page-token___user-token',
      scopes: JSON.stringify([
        'pages_manage_metadata',
        'instagram_manage_messages',
      ]),
    } as Integration;

    const observation = await probeInstagramPage(
      channel,
      ['pages_manage_metadata', 'instagram_manage_messages'],
      async () => true
    );

    expect(posted).toHaveLength(1);
    expect(observation.status).toBe('ready');
    expect(observation.accountFields?.sort()).toEqual([
      'feed',
      'message_reactions',
      'message_reads',
      'messages',
      'messaging_postbacks',
      'messaging_referrals',
    ]);
  });

  it('omits message_echoes and reads back scoped id in probeInstagramLogin', async () => {
    let igFields = ['comments'];
    const posted: string[][] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      expect(url.hostname).toBe('graph.instagram.com');
      const path = url.pathname.replace(/^\/v[\d.]+/, '');
      if (path === '/me/conversations') {
        return Response.json({ data: [] });
      }
      if (path === '/me/subscribed_apps') {
        if (init?.method === 'POST') {
          const requested = url.searchParams
            .get('subscribed_fields')!
            .split(',')
            .filter(Boolean);
          const rejected = rejectInvalidFields(
            requested,
            IG_LOGIN_SUBSCRIBED_FIELDS
          );
          if (rejected) return rejected;
          posted.push(requested);
          igFields = requested;
          return Response.json({ success: true });
        }
        return Response.json({
          data: [{ id: IG_SCOPED_APP_ID, subscribed_fields: igFields }],
        });
      }
      throw new Error('Unexpected fetch: ' + url.href);
    });

    const channel = {
      internalId: '17841480869292590',
      token: 'ig-user-token',
      scopes: JSON.stringify([
        'instagram_business_basic',
        'instagram_business_manage_messages',
      ]),
    } as Integration;

    const observation = await probeInstagramLogin(
      channel,
      ['instagram_business_manage_messages'],
      async () => true
    );

    expect(posted).toHaveLength(1);
    expect(posted[0]).not.toContain('message_echoes');
    expect(observation.status).toBe('ready');
    expect(observation.accountFields?.sort()).toEqual([
      'comments',
      'message_reactions',
      'messages',
      'messaging_postbacks',
      'messaging_referral',
      'messaging_seen',
    ]);
  });

  it('checks app instagram fields and subscribes feed on linked Page in subscribeMetaComments', async () => {
    let appInstagramFields = ['comments', 'mentions'];
    let pageFields = ['messages', 'messaging_postbacks'];
    const posted: string[][] = [];
    const commentFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v[\d.]+/, '');
      if (path === '/909/subscriptions') {
        return Response.json({
          data: [
            {
              object: 'instagram',
              active: true,
              fields: appInstagramFields.map((name) => ({ name })),
            },
          ],
        });
      }
      if (path === '/me/subscribed_apps') {
        if (init?.method === 'POST') {
          const requested = url.searchParams
            .get('subscribed_fields')!
            .split(',')
            .filter(Boolean);
          const rejected = rejectInvalidFields(
            requested,
            PAGE_SUBSCRIBED_FIELDS
          );
          if (rejected) return rejected;
          posted.push(requested);
          pageFields = requested;
          return Response.json({ success: true });
        }
        return Response.json({
          data: [{ id: '909', subscribed_fields: pageFields }],
        });
      }
      throw new Error('Unexpected fetch: ' + url.href);
    });

    const channel = {
      providerIdentifier: 'instagram',
      token: 'page-token___user-token',
      commentFetch,
    } as unknown as CommentChannel;

    expect(
      await subscribeMetaComments(channel, async () => true, '909', 'comments')
    ).toBe(true);
    expect(
      await subscribeMetaComments(channel, async () => true, '909', 'mentions')
    ).toBe(true);
    expect(posted).toEqual([['feed', 'messages', 'messaging_postbacks']]);
    expect(pageFields.sort()).toEqual([
      'feed',
      'messages',
      'messaging_postbacks',
    ]);

    appInstagramFields = ['comments'];
    expect(
      await subscribeMetaComments(channel, async () => true, '909', 'mentions')
    ).toBe(false);
  });

  it('preserves DM fields when subscribeMetaComments subscribes comments on instagram-standalone with scoped id', async () => {
    let igFields = ['messages', 'messaging_postbacks', 'messaging_seen'];
    const posted: string[][] = [];
    const commentFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe('graph.instagram.com');
      if (init?.method === 'POST') {
        const requested = url.searchParams
          .get('subscribed_fields')!
          .split(',')
          .filter(Boolean);
        const rejected = rejectInvalidFields(
          requested,
          IG_LOGIN_SUBSCRIBED_FIELDS
        );
        if (rejected) return rejected;
        posted.push(requested);
        igFields = requested;
        return Response.json({ success: true });
      }
      return Response.json({
        data: [{ id: IG_SCOPED_APP_ID, subscribed_fields: igFields }],
      });
    });

    const channel = {
      providerIdentifier: 'instagram-standalone',
      token: 'ig-user-token',
      commentFetch,
    } as unknown as CommentChannel;

    expect(
      await subscribeMetaComments(
        channel,
        async () => true,
        '1630621528802688',
        'comments'
      )
    ).toBe(true);
    expect(posted).toHaveLength(1);
    expect(igFields.sort()).toEqual([
      'comments',
      'messages',
      'messaging_postbacks',
      'messaging_seen',
    ]);
  });
});
