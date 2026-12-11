// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { SentryComponent } from '@gitroom/frontend/components/layout/sentry.component';

const { init, variables } = vi.hoisted(() => ({
  init: vi.fn(),
  variables: {
    environment: 'self-hosted',
    sentryDsn: 'http://test@127.0.0.1/1',
    appVersion: '',
  },
}));

vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => variables,
}));
vi.mock('@sentry/nextjs', () => ({
  init,
  getClient: () => undefined,
  consoleLoggingIntegration: vi.fn(),
  browserTracingIntegration: vi.fn(),
  browserProfilingIntegration: vi.fn(),
  replayIntegration: vi.fn(),
  feedbackIntegration: vi.fn(),
  defaultStackParser: () => [],
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  init.mockClear();
});

it.each([
  ['server', () => import('../apps/frontend/src/sentry.server.config')],
  ['edge', () => import('../apps/frontend/src/sentry.edge.config')],
] as const)('initializes %s telemetry from the environment and DSN', async (_, start) => {
  vi.stubEnv('SENTRY_ENVIRONMENT', variables.environment);
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', variables.sentryDsn);
  vi.stubEnv('NEXT_PUBLIC_APP_VERSION', 'browser-only-version');
  await start();
  expect(init).toHaveBeenCalledWith(expect.objectContaining({
    environment: variables.environment,
    dsn: variables.sentryDsn,
    initialScope: expect.objectContaining({
      contexts: { app: { name: 'Postiz Frontend', version: '0.0.0' } },
    }),
  }));
});

it.each([['', '0.0.0'], ['local-version', 'local-version']])(
  'sets the browser release for app version "%s"',
  (configured, expected) => {
    variables.appVersion = configured;
    render(<SentryComponent>Postiz</SentryComponent>);
    expect(init).toHaveBeenCalledWith(expect.objectContaining({
      initialScope: expect.objectContaining({
        contexts: { app: { name: 'Postiz Frontend', version: expected } },
      }),
    }));
  }
);
