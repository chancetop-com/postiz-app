import { randomUUID } from 'node:crypto';
import { sentryScrubHooks } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
import { expect, it } from 'vitest';

it('scrubs the SSO URL and request body before sending application telemetry', () => {
  expect.hasAssertions();
  for (const scrub of Object.values(sentryScrubHooks)) {
    const code = randomUUID();
    const data = { auth_code: code };
    const url = '/sso?auth_code=' + code;
    const output = JSON.stringify(
      scrub({
        message: 'Login attempt ' + url,
        request: { url, data },
        attributes: {
          raw: JSON.stringify(data),
          encoded: encodeURIComponent(url),
        },
      })
    );
    expect(output.includes(code)).toBe(false);
    expect(output.includes('Login attempt')).toBe(true);
  }
});
