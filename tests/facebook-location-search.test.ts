import 'reflect-metadata';
import type { Integration } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';

/**
 * Ticket02: Facebook Page search for the Location setting.
 *
 * `searchPages` is a Facebook provider function (callable through
 * POST /integrations/function) that searches public Pages for the Location
 * picker. It runs with the login user's token server-side, keeps only Pages
 * that have valid location data, returns identifying metadata for same-name
 * Pages, and answers with a structured outcome because the integrations
 * controller turns any non-auth throw into `false`.
 */

const integration = {
  internalId: 'internal-page',
  refreshToken: 'user-token',
} as Integration;

const searchResponse = (body: unknown, status = 200) =>
  Response.json(body, { status });

const page = (overrides: Record<string, unknown>) => ({
  id: '1',
  name: 'Joe Pizza',
  username: 'joepizza',
  link: 'https://www.facebook.com/joepizza',
  location: {
    street: '1 Main St',
    city: 'Springfield',
    state: 'IL',
    country: 'US',
  },
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FacebookProvider.searchPages', () => {
  it('is exposed as a @Tool so /integrations/function can invoke it', () => {
    const tools =
      Reflect.getMetadata('custom:tool', FacebookProvider.prototype) || [];
    expect(tools.map((tool: any) => tool.methodName)).toContain('searchPages');
  });

  it('searches Pages with the login user token and maps location data', async () => {
    const requests: Request[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      requests.push(new Request(input));
      return searchResponse({
        data: [
          page({}),
          page({
            id: '2',
            name: 'Joe Pizza',
            username: 'joepizza-downtown',
            link: 'https://www.facebook.com/joepizza-downtown',
            location: {
              street: '500 W Madison St',
              city: 'Chicago',
              state: 'IL',
              country: 'US',
            },
          }),
        ],
      });
    });

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'joe pizza' },
      'internal-page',
      integration
    );

    expect(result).toEqual({
      status: 'ok',
      data: [
        {
          id: '1',
          name: 'Joe Pizza',
          username: 'joepizza',
          link: 'https://www.facebook.com/joepizza',
          address: '1 Main St, Springfield, IL, US',
        },
        {
          id: '2',
          name: 'Joe Pizza',
          username: 'joepizza-downtown',
          link: 'https://www.facebook.com/joepizza-downtown',
          address: '500 W Madison St, Chicago, IL, US',
        },
      ],
    });

    expect(requests).toHaveLength(1);
    const url = new URL(requests[0].url);
    expect(url.hostname).toBe('graph.facebook.com');
    expect(url.pathname).toBe('/v27.0/pages/search');
    expect(url.searchParams.get('q')).toBe('joe pizza');
    expect(url.searchParams.get('fields')).toBe(
      'id,username,name,location,link'
    );
    // The Page token is scoped to the Page; public search runs as the login
    // user, whose token never leaves the server.
    expect(url.searchParams.get('access_token')).toBe('user-token');
  });

  it('drops Pages without valid location data', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse({
        data: [
          page({ id: 'with-location' }),
          page({ id: 'no-location', location: undefined }),
          page({ id: 'empty-location', location: {} }),
          page({ id: 'null-location', location: null }),
        ],
      })
    );

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'pizza' },
      'internal-page',
      integration
    );

    expect(result.status).toBe('ok');
    expect(result.data.map((item) => item.id)).toEqual(['with-location']);
  });

  it('caps the number of returned place candidates', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse({
        data: Array.from({ length: 30 }, (_, index) =>
          page({ id: `page-${index}`, name: `Place ${index}` })
        ),
      })
    );

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'place' },
      'internal-page',
      integration
    );

    expect(result.status).toBe('ok');
    expect(result.data).toHaveLength(20);
  });

  it('reports missing public Page search approval as no_permission', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse(
        {
          error: {
            message:
              'Application does not have permission for this action. Page Public Metadata Access is required.',
            type: 'OAuthException',
            code: 10,
          },
        },
        403
      )
    );

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'pizza' },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'no_permission', data: [] });
  });

  it('reads the permission code from the raw non-2xx Graph body', async () => {
    // No PPMA wording and no "(#10)": only the numeric code identifies the
    // missing-permission answer. The body is already JSON text, so it must not
    // be encoded again (that would escape the quotes and hide the code).
    vi.stubGlobal('fetch', async () =>
      searchResponse(
        { error: { message: 'Unsupported get request.', code: 10 } },
        400
      )
    );

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'pizza' },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'no_permission', data: [] });
  });

  it('reports a transport request failure as error', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'pizza' },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'error', data: [] });
  });

  it('reports search as unavailable when the connection has no login user token', async () => {
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return searchResponse({ data: [] });
    });

    // A Page token cannot search public Pages, so the provider must not fall
    // back to it: a request there would look like a permission failure.
    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'pizza' },
        'internal-page',
        { internalId: 'internal-page', refreshToken: '' } as Integration
      )
    ).resolves.toEqual({ status: 'error', data: [] });

    expect(requested).toEqual([]);
  });

  it('reports an empty result set as ok with no data', async () => {
    vi.stubGlobal('fetch', async () => searchResponse({ data: [] }));

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'nowhere' },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'ok', data: [] });
  });

  it('still throws RefreshToken when the login token must be refreshed', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse(
        {
          error: {
            message: 'Error validating access token: Session has expired',
            type: 'OAuthException',
            code: 190,
          },
        },
        401
      )
    );

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'pizza' },
        'internal-page',
        integration
      )
    ).rejects.toBeInstanceOf(RefreshToken);
  });

  it('returns an empty ok result without a request when the query is blank', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: ' ' },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'ok', data: [] });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('FacebookProvider.searchPages for collaborators', () => {
  // Ticket05: collaborator search must not apply the Location selector's
  // physical-address filter, because brand and creator Pages usually have no
  // address. The flag leaves Location search (without it) unchanged.
  it('returns Pages without addresses when the collaborator flag is set', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse({
        data: [
          page({
            id: 'brand-1',
            name: 'Brand Page',
            username: 'brandpage',
            link: 'https://www.facebook.com/brandpage',
            location: undefined,
          }),
          page({ id: 'place-1', name: 'Place Page' }),
        ],
      })
    );

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'brand', includeWithoutLocation: true },
      'internal-page',
      integration
    );

    expect(result).toEqual({
      status: 'ok',
      data: [
        {
          id: 'brand-1',
          name: 'Brand Page',
          username: 'brandpage',
          link: 'https://www.facebook.com/brandpage',
        },
        {
          id: 'place-1',
          name: 'Place Page',
          username: 'joepizza',
          link: 'https://www.facebook.com/joepizza',
          address: '1 Main St, Springfield, IL, US',
        },
      ],
    });
    // The no-address Page is present and has no address field at all.
    expect(result.data.some((item) => item.id === 'brand-1')).toBe(true);
    expect('address' in result.data[0]).toBe(false);
  });

  it('treats missing, empty and null locations as searchable collaborators', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse({
        data: [
          page({ id: 'no-location', location: undefined }),
          page({ id: 'empty-location', location: {} }),
          page({ id: 'null-location', location: null }),
        ],
      })
    );

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'creator', includeWithoutLocation: true },
      'internal-page',
      integration
    );

    expect(result.status).toBe('ok');
    expect(result.data.map((item) => item.id)).toEqual([
      'no-location',
      'empty-location',
      'null-location',
    ]);
    expect(result.data.every((item) => !('address' in item))).toBe(true);
  });

  it('still requires a valid location when the collaborator flag is absent', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse({
        data: [
          page({ id: 'with-location' }),
          page({ id: 'no-location', location: undefined }),
        ],
      })
    );

    const result = await new FacebookProvider().searchPages(
      'page-token',
      { q: 'pizza' },
      'internal-page',
      integration
    );

    expect(result.data.map((item) => item.id)).toEqual(['with-location']);
  });

  it('reports missing public Page metadata approval as no_permission', async () => {
    vi.stubGlobal('fetch', async () =>
      searchResponse(
        {
          error: {
            message:
              'Application does not have permission for this action. Page Public Metadata Access is required.',
            type: 'OAuthException',
            code: 10,
          },
        },
        403
      )
    );

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'creator', includeWithoutLocation: true },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'no_permission', data: [] });
  });

  it('reports a failed collaborator request as error', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      new FacebookProvider().searchPages(
        'page-token',
        { q: 'creator', includeWithoutLocation: true },
        'internal-page',
        integration
      )
    ).resolves.toEqual({ status: 'error', data: [] });
  });
});
