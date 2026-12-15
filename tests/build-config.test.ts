import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..');
const nextConfigPath = path.join(repoRoot, 'apps/frontend/next.config.js');

let importCounter = 0;

const loadFrontendConfig = async (env: {
  phase?: string;
  SENTRY_AUTH_TOKEN?: string;
  TURBOPACK?: string;
  SENTRY_BUILD_SOURCEMAPS?: string;
}) => {
  vi.stubEnv('SENTRY_AUTH_TOKEN', env.SENTRY_AUTH_TOKEN);
  vi.stubEnv('TURBOPACK', env.TURBOPACK);
  vi.stubEnv('SENTRY_BUILD_SOURCEMAPS', env.SENTRY_BUILD_SOURCEMAPS);
  vi.resetModules();
  importCounter += 1;
  const url = `${pathToFileURL(nextConfigPath).href}?v=${importCounter}`;
  const mod = await import(url);
  return mod.default(env.phase ?? 'phase-production-build') as Record<
    string,
    unknown
  >;
};

afterEach(() => vi.unstubAllEnvs());

describe('frontend build configuration (apps/frontend/next.config.js)', () => {
  it.each([
    [undefined, undefined],
    ['   \t\n ', '1'],
  ])(
    'skips production sourcemaps and upload without usable credentials (%j)',
    async (token, turbopack) => {
      const config = await loadFrontendConfig({
        SENTRY_AUTH_TOKEN: token,
        TURBOPACK: turbopack,
      });
      expect(config.productionBrowserSourceMaps).toBe(false);
      expect(config.experimental).toMatchObject({
        serverSourceMaps: false,
        turbopackSourceMaps: false,
      });
      expect(config.webpack).toBeUndefined();
      expect(config).not.toHaveProperty('compiler.runAfterProductionCompile');
    }
  );

  it('generates maps and debug IDs for a classic build without upload credentials', async () => {
    const config = await loadFrontendConfig({ SENTRY_BUILD_SOURCEMAPS: '1', TURBOPACK: '1' });
    expect(config.productionBrowserSourceMaps).toBe(true);
    expect((config.turbopack as { debugIds?: boolean }).debugIds).toBe(true);
  });

  it('preserves Next development sourcemaps without upload credentials', async () => {
    const config = await loadFrontendConfig({
      phase: 'phase-development-server',
    });
    expect(config.experimental).not.toHaveProperty('turbopackSourceMaps');
    expect(config.experimental).not.toHaveProperty('serverSourceMaps');
  });

  it('enables production browser sourcemaps and Sentry wrapping in webpack mode when SENTRY_AUTH_TOKEN is non-empty', async () => {
    const config = await loadFrontendConfig({
      SENTRY_AUTH_TOKEN: 'sntrys_test_token',
      TURBOPACK: undefined,
    });

    expect(config.productionBrowserSourceMaps).toBe(true);
    expect(typeof config.webpack).toBe('function');
  });

  it('enables Sentry Turbopack sourcemap debugIds and post-compile upload hook when TURBOPACK=1 and SENTRY_AUTH_TOKEN is set', async () => {
    const config = await loadFrontendConfig({
      SENTRY_AUTH_TOKEN: 'sntrys_test_token',
      TURBOPACK: '1',
    });

    expect(config.productionBrowserSourceMaps).toBe(true);
    expect(
      (config.turbopack as Record<string, unknown> | undefined)?.debugIds
    ).toBe(true);
    expect(
      typeof (config.compiler as Record<string, unknown> | undefined)
        ?.runAfterProductionCompile
    ).toBe('function');
  });

  it('keeps plain Next output and the profiling header with or without Sentry', async () => {
    for (const token of [undefined, 'sntrys_test_token']) {
      const config = await loadFrontendConfig({
        SENTRY_AUTH_TOKEN: token,
        TURBOPACK: undefined,
      });

      expect(config.output).toBeUndefined();
      const headers = await (
        config.headers as () => Promise<
          Array<{
            source: string;
            headers: Array<{ key: string; value: string }>;
          }>
        >
      )();
      expect(headers).toContainEqual({
        source: '/:path*',
        headers: expect.arrayContaining([
          { key: 'Document-Policy', value: 'js-profiling' },
        ]),
      });
    }
  });

  it('keeps only Document-Policy in next.config.js headers across all phase variants (anti-framing CSP is runtime in proxy.ts)', async () => {
    vi.stubEnv('FRAME_ANCESTORS_EXTRA', 'https://merchant.connexup-dev.net');
    for (const variant of [
      { phase: 'phase-development-server', SENTRY_AUTH_TOKEN: undefined },
      { phase: 'phase-production-build', SENTRY_AUTH_TOKEN: undefined },
      { phase: 'phase-production-build', SENTRY_AUTH_TOKEN: 'sntrys_test_token' },
    ]) {
      const config = await loadFrontendConfig(variant);
      const rules = await (
        config.headers as () => Promise<
          Array<{
            source: string;
            headers: Array<{ key: string; value: string }>;
          }>
        >
      )();

      expect(rules).toEqual([
        {
          source: '/:path*',
          headers: [{ key: 'Document-Policy', value: 'js-profiling' }],
        },
      ]);
    }
  });
});
