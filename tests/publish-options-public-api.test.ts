import 'reflect-metadata';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { publicPostSchemas } from '@gitroom/backend/public-api/public.post.schemas';
import { loadSwagger } from '@gitroom/helpers/swagger/load.swagger';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';
import { IntegrationValidationTool } from '@gitroom/nestjs-libraries/chat/tools/integration.validation.tool';
import { PostSettingsTool } from '@gitroom/nestjs-libraries/chat/tools/post.settings.tool';

const tiktokSettings = {
  privacy_level: 'PUBLIC_TO_EVERYONE',
  duet: false,
  stitch: false,
  comment: true,
  autoAddMusic: 'no',
  brand_content_toggle: false,
  brand_organic_toggle: false,
  content_posting_method: 'DIRECT_POST',
};

const persistPost = vi.fn<PostsService['createPost']>(async (_org, body) =>
  body.posts.map(({ integration }) => ({
    postId: 'post-1',
    integration: integration.id,
  }))
);
const getPost = vi.fn();
const updateUnpublishedPost = vi.fn<PostsRepository['updateUnpublishedPost']>(
  async () => true
);

let app: INestApplication;
let url: string;
let postsService: PostsService;
let integrationManager: IntegrationManager;

beforeAll(async () => {
  const testingModule = await Test.createTestingModule({
    controllers: [PublicIntegrationsController],
    providers: [
      PostsService,
      IntegrationManager,
      {
        provide: PostsRepository,
        useValue: { getPost, updateUnpublishedPost },
      },
      {
        provide: IntegrationService,
        useValue: {
          getIntegrationById: async (_org: string, id: string) => ({
            id,
            name: id,
            providerIdentifier: id,
          }),
        },
      },
    ],
  })
    .useMocker(() => ({}))
    .compile();
  const posts = testingModule.get(PostsService);
  postsService = posts;
  integrationManager = testingModule.get(IntegrationManager);
  vi.spyOn(posts, 'createPost').mockImplementation(persistPost);
  app = testingModule.createNestApplication({ logger: false });
  app.use((req, _res, next) => {
    req.org = { id: 'org' };
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  loadSwagger(app, publicPostSchemas());
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

beforeEach(() => {
  persistPost.mockClear();
  updateUnpublishedPost.mockClear();
  getPost.mockReset();
});

afterAll(async () => {
  await app?.close();
});

const create = (
  provider: string,
  fields: Record<string, unknown>,
  date = '2026-12-01T12:00:00Z',
  mediaPath = 'https://media.test/video.mp4'
) =>
  fetch(url + '/public/v1/posts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'schedule',
      date,
      shortLink: false,
      tags: [],
      posts: [
        {
          integration: { id: provider },
          value: [
            {
              content: 'Caption',
              image: [{ id: 'video', path: mediaPath }],
            },
          ],
          settings: {
            ...(provider.startsWith('tiktok')
              ? tiktokSettings
              : { post_type: 'post' }),
            ...fields,
          },
        },
      ],
    }),
  });

const updateDraft = (
  provider: string,
  settings: Record<string, unknown>,
  storedSettings: Record<string, unknown> = {}
) => {
  getPost.mockResolvedValueOnce({
    id: 'draft-1',
    state: 'DRAFT',
    integration: { id: provider, providerIdentifier: provider },
    publishDate: new Date('2026-12-01T12:00:00Z'),
    content: 'Unfinished caption',
    image: '[]',
    settings: JSON.stringify(storedSettings),
  });
  return fetch(url + '/public/v1/posts/draft-1/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings }),
  });
};

it.each(['avif', 'bmp', 'tif', 'tiff'])(
  'accepts a scheduled image with the library extension .%s',
  async (extension) => {
    const path =
      'https://fbrdevstorage.blob.core.windows.net/postiz/dev/org/photo.' +
      extension;
    const response = await create('instagram', {}, undefined, path);
    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].value[0].image[0].path).toBe(
      path
    );
  }
);

describe.each([
  'instagram',
  'instagram-standalone',
  'tiktok',
  'tiktok-business',
])('%s create-post settings', (provider) => {
  it.each([true, false])('preserves the JSON boolean %s', async (flag) => {
    const response = await create(provider, { made_with_ai: flag });
    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
      'made_with_ai',
      flag
    );
  });
  it.each(['false', 'true', 1, null])(
    'rejects the non-boolean %j',
    async (flag) => {
      const response = await create(provider, { made_with_ai: flag });
      expect(response.status).toBe(400);
      expect(persistPost).not.toHaveBeenCalled();
      expect((await response.json()).message).toContainEqual(
        expect.stringContaining('made_with_ai')
      );
    }
  );
  it('accepts an omitted flag and ignores legacy field names on create', async () => {
    const response = await create(provider, {
      video_made_with_ai: true,
      is_ai_generated: true,
    });
    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).not.toHaveProperty(
      'video_made_with_ai'
    );
    expect(persistPost.mock.calls[0][1].posts[0].settings).not.toHaveProperty(
      'made_with_ai'
    );
  });
});

describe.each(['instagram', 'instagram-standalone'])(
  '%s location ID',
  (provider) => {
    it('rejects a JSON number before creating the post', async () => {
      const response = await create(provider, {
        location: { id: 12345, name: 'Coffee Corner' },
      });

      expect(response.status).toBe(400);
      expect((await response.json()).message).toContainEqual(
        expect.stringContaining('location.id must be a string')
      );
      expect(persistPost).not.toHaveBeenCalled();
    });

    it('preserves every digit of a string ID beyond the safe integer range', async () => {
      const id = '9007199254740993';
      const response = await create(provider, {
        location: { id, name: 'Coffee Corner' },
      });

      expect(response.status).toBe(201);
      expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
        'location.id',
        id
      );
    });
  }
);

describe('facebook location ID', () => {
  it('rejects a JSON number before creating the post', async () => {
    const response = await create('facebook', {
      location: { id: 12345, name: 'Coffee Corner' },
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('location.id must be a string')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });

  it('preserves every digit of a string ID and its display metadata', async () => {
    const location = {
      id: '9007199254740993',
      name: 'Coffee Corner',
      address: '1 Main St, Springfield, IL, USA',
    };
    const response = await create('facebook', { location });

    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
      'location',
      location
    );
  });

  it('rejects a non-numeric Page ID like the collaborator contract', async () => {
    const response = await create('facebook', {
      location: { id: 'facebook.com/place', name: 'Coffee Corner' },
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('numeric Facebook Page ID')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });

  it('accepts a post without a location', async () => {
    const response = await create('facebook', {});
    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).not.toHaveProperty(
      'location'
    );
  });
});

describe('facebook made_with_ai', () => {
  it.each([true, false])('preserves the JSON boolean %s', async (flag) => {
    const response = await create('facebook', { made_with_ai: flag });
    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
      'made_with_ai',
      flag
    );
  });

  it.each(['false', 'true', 1, null])(
    'rejects the non-boolean %j instead of coercing it',
    async (flag) => {
      const response = await create('facebook', { made_with_ai: flag });
      expect(response.status).toBe(400);
      expect((await response.json()).message).toContainEqual(
        expect.stringContaining('made_with_ai')
      );
      expect(persistPost).not.toHaveBeenCalled();
    }
  );
});

describe('facebook publication type', () => {
  it.each(['post', 'video', 'story', 'reel'])(
    'accepts the %s type and persists the selection',
    async (postType) => {
      const response = await create('facebook', { post_type: postType });
      expect(response.status).toBe(201);
      expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
        'post_type',
        postType
      );
    }
  );

  it('rejects a type outside the Facebook contract', async () => {
    const response = await create('facebook', { post_type: 'reels' });
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('post_type')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });
});

describe('updating Facebook draft settings', () => {
  it('rejects a numeric location ID before saving the draft', async () => {
    const response = await updateDraft('facebook', {
      location: { id: 12345, name: 'Coffee Corner' },
    });
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain(
      'location.id must be a string'
    );
    expect(updateUnpublishedPost).not.toHaveBeenCalled();
  });

  it('round-trips a string location ID and its display metadata', async () => {
    const location = {
      id: '9007199254740993',
      name: 'Coffee Corner',
      address: '1 Main St, Springfield, IL, USA',
    };
    const response = await updateDraft('facebook', { location });
    expect(response.status).toBe(200);
    expect(updateUnpublishedPost.mock.calls[0][2]).toMatchObject({ location });
  });

  it('preserves a stored location through an unrelated edit', async () => {
    const location = { id: '9007199254740993', name: 'Coffee Corner' };
    const response = await updateDraft(
      'facebook',
      { made_with_ai: true },
      { post_type: 'post', location }
    );
    expect(response.status).toBe(200);
    expect(updateUnpublishedPost.mock.calls[0][2]).toMatchObject({
      location,
      made_with_ai: true,
    });
  });
});

describe('facebook collaborators', () => {
  const collaborators = [
    { id: '820882001277849', name: 'Coca-Cola (United States)' },
    { id: '11081890741' },
  ];

  it('preserves the string Page IDs and display-only names on create', async () => {
    const response = await create('facebook', { collaborators });

    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
      'collaborators',
      collaborators
    );
  });

  it('accepts a post without collaborators', async () => {
    const response = await create('facebook', {});

    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).not.toHaveProperty(
      'collaborators'
    );
  });

  it('rejects a JSON number Page ID before creating the post', async () => {
    const response = await create('facebook', {
      collaborators: [{ id: 820882001277849, name: 'Coca-Cola' }],
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('collaborators.0.id must be a string')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric Page ID', async () => {
    const response = await create('facebook', {
      collaborators: [{ id: 'facebook.com/CocaColaUnitedStates' }],
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('numeric Facebook Page ID')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });

  it('rejects duplicate Page IDs', async () => {
    const response = await create('facebook', {
      collaborators: [{ id: '820882001277849' }, { id: '820882001277849' }],
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContainEqual(
      expect.stringContaining('unique Page IDs')
    );
    expect(persistPost).not.toHaveBeenCalled();
  });

  it('keeps every digit of an ID beyond the safe integer range', async () => {
    const large = [{ id: '9007199254740993', name: 'Large Page' }];
    const response = await create('facebook', { collaborators: large });

    expect(response.status).toBe(201);
    expect(persistPost.mock.calls[0][1].posts[0].settings).toHaveProperty(
      'collaborators',
      large
    );
  });
});

describe('updating Facebook collaborator draft settings', () => {
  const collaborators = [
    { id: '820882001277849', name: 'Coca-Cola (United States)' },
    { id: '11081890741' },
  ];

  it('round-trips collaborator Page IDs and display names', async () => {
    const response = await updateDraft('facebook', { collaborators });

    expect(response.status).toBe(200);
    expect(updateUnpublishedPost.mock.calls[0][2]).toMatchObject({
      collaborators,
    });
  });

  it('preserves stored collaborators through an unrelated edit', async () => {
    const response = await updateDraft(
      'facebook',
      { made_with_ai: true },
      { post_type: 'reel', collaborators }
    );

    expect(response.status).toBe(200);
    expect(updateUnpublishedPost.mock.calls[0][2]).toMatchObject({
      collaborators,
      made_with_ai: true,
    });
  });

  it('rejects a numeric Page ID before saving the draft', async () => {
    const response = await updateDraft('facebook', {
      collaborators: [{ id: 820882001277849 }],
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain(
      'collaborators.0.id must be a string'
    );
    expect(updateUnpublishedPost).not.toHaveBeenCalled();
  });
});

describe('updating Instagram draft settings', () => {
  it.each(['instagram', 'instagram-standalone'])(
    'rejects a numeric location ID before saving the %s draft',
    async (provider) => {
      const response = await updateDraft(provider, {
        location: { id: 12345, name: 'Coffee Corner' },
      });
      expect(response.status).toBe(400);
      expect((await response.json()).message).toContain(
        'location.id must be a string'
      );
      expect(updateUnpublishedPost).not.toHaveBeenCalled();
    }
  );

  it.each(['instagram', 'instagram-standalone'])(
    'keeps every digit of a string location ID on an incomplete %s draft',
    async (provider) => {
      const location = { id: '9007199254740993' };
      const response = await updateDraft(provider, { location });
      expect(response.status).toBe(200);
      expect(updateUnpublishedPost.mock.calls[0][2]).toHaveProperty(
        'location',
        location
      );
    }
  );

  it('saves an incomplete draft without a location', async () => {
    const response = await updateDraft('instagram', { made_with_ai: true });
    expect(response.status).toBe(200);
    const settings = updateUnpublishedPost.mock.calls[0][2];
    expect(settings).toHaveProperty('made_with_ai', true);
    expect(settings).not.toHaveProperty('location');
  });

  it('allows an unrelated edit to a draft with a legacy numeric ID', async () => {
    const location = { id: 12345, name: 'Coffee Corner' };
    const response = await updateDraft(
      'instagram',
      { made_with_ai: true },
      { location }
    );
    expect(response.status).toBe(200);
    expect(updateUnpublishedPost.mock.calls[0][2]).toMatchObject({
      location,
      made_with_ai: true,
    });
  });

  it('migrates persisted is_ai_generated to made_with_ai on partial update and drops the old key', async () => {
    const location = { id: '9007199254740993', name: 'Coffee Corner' };
    const response = await updateDraft(
      'instagram',
      { location },
      { post_type: 'post', is_ai_generated: true }
    );
    expect(response.status).toBe(200);
    const settings = updateUnpublishedPost.mock.calls[0][2];
    expect(settings).toHaveProperty('made_with_ai', true);
    expect(settings).not.toHaveProperty('is_ai_generated');
  });

  it('prefers made_with_ai over persisted is_ai_generated on partial update', async () => {
    const response = await updateDraft(
      'tiktok',
      { made_with_ai: false },
      { ...tiktokSettings, is_ai_generated: true }
    );
    expect(response.status).toBe(200);
    const settings = updateUnpublishedPost.mock.calls[0][2];
    expect(settings).toHaveProperty('made_with_ai', false);
    expect(settings).not.toHaveProperty('is_ai_generated');
  });

  it('preserves other historical settings on partial update of a legacy Instagram post', async () => {
    const collaborators = [{ label: 'alice' }];
    const response = await updateDraft(
      'instagram',
      { location: { id: '9007199254740993', name: 'Coffee Corner' } },
      { post_type: 'story', is_ai_generated: true, collaborators }
    );
    expect(response.status).toBe(200);
    const settings = updateUnpublishedPost.mock.calls[0][2];
    expect(settings).toMatchObject({
      post_type: 'story',
      collaborators,
      made_with_ai: true,
      location: { id: '9007199254740993', name: 'Coffee Corner' },
    });
    expect(settings).not.toHaveProperty('is_ai_generated');
  });
});

describe('MCP tools expose only made_with_ai and preserve historical settings', () => {
  it.each(['instagram', 'instagram-standalone'])(
    'integrationSchema exposes only made_with_ai for %s',
    async (platform) => {
      const tool = new IntegrationValidationTool(integrationManager).run();
      const result = await (tool as any).execute(
        { isPremium: false, platform },
        {
          requestContext: {
            get: (key: string) =>
              key === 'organization'
                ? JSON.stringify({ id: 'org' })
                : undefined,
          },
        }
      );

      expect(result.output.settings.properties).toHaveProperty('made_with_ai');
      expect(result.output.settings.properties).not.toHaveProperty(
        'is_ai_generated'
      );
      expect(result.output.settings.properties).not.toHaveProperty(
        'video_made_with_ai'
      );
      expect(result.output.rules).toContain('made_with_ai');
      expect(result.output.rules).not.toContain('video_made_with_ai');
    }
  );

  it('postSettingsTool migrates legacy is_ai_generated and preserves other settings', async () => {
    getPost.mockResolvedValueOnce({
      id: 'draft-1',
      state: 'DRAFT',
      integration: { id: 'instagram', providerIdentifier: 'instagram' },
      publishDate: new Date('2026-12-01T12:00:00Z'),
      content: 'Story caption',
      image: '[]',
      settings: JSON.stringify({
        post_type: 'story',
        is_ai_generated: true,
        collaborators: [{ label: 'bob' }],
      }),
    });

    const tool = new PostSettingsTool(postsService).run();
    const result = await (tool as any).execute(
      {
        id: 'draft-1',
        settings: [{ key: 'made_with_ai', value: false }],
      },
      {
        requestContext: {
          get: (key: string) =>
            key === 'organization' ? JSON.stringify({ id: 'org' }) : undefined,
        },
      }
    );

    expect(result.output).toMatchObject({ postId: 'draft-1' });
    const saved = updateUnpublishedPost.mock.calls[0][2];
    expect(saved).toMatchObject({
      post_type: 'story',
      collaborators: [{ label: 'bob' }],
      made_with_ai: false,
    });
    expect(saved).not.toHaveProperty('is_ai_generated');
  });
});

it('publishes the provider settings and their media rules in the create-post OpenAPI document', async () => {
  const response = await fetch(url + '/docs-json');
  expect(response.status).toBe(200);
  const doc = await response.json();
  const body =
    doc.paths['/public/v1/posts'].post.requestBody.content['application/json']
      .schema;
  const schemas = doc.components.schemas;
  const request = schemas[body.$ref.split('/').pop()];
  // The API accepts both UTC timestamps and local ISO 8601 dates from the composer.
  expect(request.properties.date).toEqual({
    type: 'string',
    description: expect.stringContaining('ISO 8601'),
  });
  expect((await create('instagram', {}, '2026-12-01T12:00:00')).status).toBe(
    201
  );
  const settings = request.properties.posts.items.properties.settings;
  for (const [model, rule] of [
    ['InstagramDto', 'Stories'],
    ['TikTokDto', 'video UPLOAD'],
  ]) {
    expect(settings.anyOf).toContainEqual({
      $ref: '#/components/schemas/' + model,
    });
    const schema = schemas[model];
    expect(schema.properties.made_with_ai).toMatchObject({
      type: 'boolean',
      description: expect.stringContaining(rule),
    });
    expect(schema.required).not.toContain('made_with_ai');
    expect(schema.properties).not.toHaveProperty('is_ai_generated');
    expect(schema.properties).not.toHaveProperty('video_made_with_ai');
    expect(schema.properties.location.properties.id).toMatchObject({
      type: 'string',
    });
  }
});
