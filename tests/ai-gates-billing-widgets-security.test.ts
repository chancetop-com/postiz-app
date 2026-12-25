import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { JSDOM } from 'jsdom';

const stripeMock = vi.hoisted(() => ({
  customersUpdate: vi.fn().mockResolvedValue({}),
  checkoutCreate: vi.fn().mockResolvedValue({ client_secret: 'cs_test', url: 'https://checkout.stripe.test/s' }),
  subscriptionsList: vi.fn().mockResolvedValue({ data: [] }),
  promotionCodesList: vi.fn().mockResolvedValue({ data: [] }),
}));

vi.mock('stripe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('stripe')>();
  const RealStripe = actual.default;
  class MockStripe extends RealStripe {
    constructor(key: string, config?: any) {
      super(key, config);
      this.customers = { ...this.customers, update: stripeMock.customersUpdate } as any;
      this.checkout = {
        ...this.checkout,
        sessions: { create: stripeMock.checkoutCreate },
      } as any;
      this.subscriptions = { ...this.subscriptions, list: stripeMock.subscriptionsList } as any;
      this.promotionCodes = { ...this.promotionCodes, list: stripeMock.promotionCodesList } as any;
    }
  }
  return { ...actual, default: MockStripe };
});

const sentryInit = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({
  init: sentryInit,
  consoleLoggingIntegration: vi.fn(),
  defaultStackParser: () => [],
}));

import { SeparatePostsDto } from '@gitroom/nestjs-libraries/dtos/posts/separate.posts.dto';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { PaymentProviderAbstract } from '@gitroom/nestjs-libraries/services/payment/payment.provider.interface';
import { analyticsWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';
import { postsWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import { uploadWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/upload.widget';
import { clippingWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/clipping.widget';
import { firstLink } from '@gitroom/helpers/utils/strip.links';
import { initializeSentryBasic } from '@gitroom/react/sentry/initialize.sentry.next.basic';
import { Reflector } from '@nestjs/core';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { CopilotController } from '@gitroom/backend/api/routes/copilot.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';

describe('Ticket 10 Slice 3: AI gates (S-27-4..7), dub/Stripe (S-F-11), widget XSS sandboxing, firstLink, and Sentry', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.MAIN_URL = 'https://marketing.example.test';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('S-27-4/5: PoliciesGuard enforces Sections.AI on POST /copilot/chat and POST /posts/separate-posts', async () => {
    const check = vi.fn();
    const guard = new PoliciesGuard(
      new Reflector(),
      {} as never,
      { check } as never
    );
    const makeCtx = (path: string, handler: (...args: any[]) => unknown) =>
      ({
        getHandler: () => handler,
        switchToHttp: () => ({
          getRequest: () => ({
            path,
            query: {},
            org: {
              id: 'org-1',
              createdAt: new Date('2026-01-01T00:00:00Z'),
              users: [{ role: 'USER' }],
            },
          }),
        }),
      }) as any;

    for (const [path, handler] of [
      ['/copilot/chat', CopilotController.prototype.chatAgent],
      ['/posts/separate-posts', PostsController.prototype.separatePosts],
    ] as const) {
      check.mockResolvedValueOnce({ can: () => false });
      await expect(guard.canActivate(makeCtx(path, handler))).rejects.toThrow(
        SubscriptionException
      );

      check.mockResolvedValueOnce({
        can: (action: AuthorizationActions, section: Sections) =>
          action === AuthorizationActions.Create && section === Sections.AI,
      });
      await expect(guard.canActivate(makeCtx(path, handler))).resolves.toBe(
        true
      );
    }
  });

  it('S-27-6: SeparatePostsDto validates content string and integer len >= 1 with transform', async () => {
    const valid = plainToInstance(SeparatePostsDto, { content: 'hello world', len: '280' });
    expect(valid.len).toBe(280);
    expect(await validate(valid)).toHaveLength(0);

    for (const invalid of [
      { content: 123, len: 10 },
      { content: 'ok', len: 0 },
      { content: 'ok', len: -5 },
      { content: 'ok', len: 1.5 },
      { content: 'ok', len: 'abc' },
    ]) {
      const dto = plainToInstance(SeparatePostsDto, invalid);
      expect((await validate(dto)).length).toBeGreaterThan(0);
    }
  });

  it('S-27-7 / S-V6: SubscriptionExceptionFilter emits Sections.AI copy while preserving Sections.AUTO_POST and canManageBillingUi', () => {
    const filter = new SubscriptionExceptionFilter();
    const runFilter = (section: Sections, role?: string) => {
      let statusCode = 0;
      let body: any;
      const host = {
        switchToHttp: () => ({
          getResponse: () => ({
            status: (code: number) => {
              statusCode = code;
              return { json: (data: any) => { body = data; } };
            },
          }),
          getRequest: () => (role ? { org: { users: [{ role }] } } : {}),
        }),
      };
      filter.catch(new SubscriptionException({ section, action: AuthorizationActions.Create }), host as any);
      return { statusCode, body };
    };

    const aiMember = runFilter(Sections.AI, 'USER');
    expect(aiMember.statusCode).toBe(402);
    expect(aiMember.body).toEqual({
      statusCode: 402,
      message: 'AI is not included in your subscription. Please upgrade your subscription to use AI.',
      url: 'https://app.example.test/billing',
      canManageBillingUi: false,
    });

    const aiAdmin = runFilter(Sections.AI, 'ADMIN');
    expect(aiAdmin.body.canManageBillingUi).toBe(true);

    const autoPost = runFilter(Sections.AUTO_POST, 'SUPERADMIN');
    expect(autoPost.body.message).toBe(
      'Auto Post is not included in your subscription. Please upgrade your subscription to use Auto Post.'
    );
    expect(autoPost.body.canManageBillingUi).toBe(true);
  });

  it('S-F-11: BillingSubscribeDto sanitizes dub to /^[\\w-]{1,100}$/ and drops invalid values to undefined', () => {
    const ok = plainToInstance(BillingSubscribeDto, {
      period: 'MONTHLY',
      billing: 'STANDARD',
      dub: 'clk_abc-123_XYZ',
    });
    expect(ok.dub).toBe('clk_abc-123_XYZ');

    for (const bad of [
      '',
      'a'.repeat(101),
      'bad space',
      'dub;inject=1',
      '../../etc',
      12345,
      { nested: true },
    ]) {
      const dto = plainToInstance(BillingSubscribeDto, {
        period: 'MONTHLY',
        billing: 'STANDARD',
        dub: bad,
      });
      expect(dto.dub).toBeUndefined();
    }
  });

  it('StripeService sets checkout client_reference_id for dub without customer metadata, and computes unpaid renewal status', async () => {
    const stripeService = new StripeService(
      {} as never,
      { getOrgById: vi.fn(), getOrganizationById: vi.fn() } as never,
      { getUserById: vi.fn(async () => ({ email: 'buyer@example.test' })) } as never,
      {} as never,
      {} as never,
      {} as never
    );

    await (stripeService as any).createEmbeddedCheckout(
      'ud-1',
      'uniq-1',
      'cus_1',
      { period: 'MONTHLY', billing: 'STANDARD', dub: 'click_99' },
      'price_1',
      'user-1',
      true
    );
    expect(stripeMock.customersUpdate).toHaveBeenCalledWith('cus_1', {
      email: 'buyer@example.test',
    });
    expect(stripeMock.checkoutCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ui_mode: 'custom',
        client_reference_id: 'dub_id_click_99',
      })
    );

    await (stripeService as any).createCheckoutSession(
      'ud-1',
      'uniq-2',
      'cus_1',
      { period: 'YEARLY', billing: 'PRO', dub: 'click_100' },
      'price_2',
      'user-1',
      false
    );
    expect(stripeMock.checkoutCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        client_reference_id: 'dub_id_click_100',
      })
    );

    vi.spyOn(stripeService as any, 'getCustomerByOrganizationId').mockResolvedValue('cus_1');
    vi.spyOn(stripeService as any, 'getLiveSubscriptions').mockResolvedValueOnce([
      { status: 'past_due', latest_invoice: { status: 'paid' }, items: { data: [{ current_period_end: 1700000000 }] } },
    ]);
    expect(await stripeService.getRenewalDate('org-1')).toMatchObject({ unpaid: true, trialing: false });

    vi.spyOn(stripeService as any, 'getLiveSubscriptions').mockResolvedValueOnce([
      { status: 'active', latest_invoice: { status: 'open' }, items: { data: [{ current_period_end: 1700000000 }] } },
    ]);
    expect(await stripeService.getRenewalDate('org-1')).toMatchObject({ unpaid: true });

    vi.spyOn(stripeService as any, 'getLiveSubscriptions').mockResolvedValueOnce([
      { status: 'active', latest_invoice: { status: 'uncollectible' }, items: { data: [{ current_period_end: 1700000000 }] } },
    ]);
    expect(await stripeService.getRenewalDate('org-1')).toMatchObject({ unpaid: true });

    vi.spyOn(stripeService as any, 'getLiveSubscriptions').mockResolvedValueOnce([
      { status: 'active', latest_invoice: { status: 'paid' }, items: { data: [{ current_period_end: 1700000000 }] } },
    ]);
    expect(await stripeService.getRenewalDate('org-1')).toMatchObject({ unpaid: false });

    class DummyProvider extends PaymentProviderAbstract {
      platform = 'web' as const;
      validateWebhook() {}
      async processWebhook() {}
    }
    expect(await new DummyProvider().getRenewalDate('org-1')).toEqual({
      renewsAt: null,
      trialing: false,
      unpaid: false,
    });
  });

  it('S-F-11: widget HTML escapes </script> as \\u003c and blocks XSS / bad schemes / unauthorized CSS vars in sandbox DOM', async () => {
    const evilOrigin = 'https://app.test/</script><script>window.__xss=1</script>';
    for (const html of [
      analyticsWidgetHtml(evilOrigin),
      postsWidgetHtml(evilOrigin),
      uploadWidgetHtml(evilOrigin),
      clippingWidgetHtml(evilOrigin),
    ]) {
      expect(html).not.toContain('</script><script>window.__xss=1');
      expect(html).toContain('\\u003c/script>');
    }

    // Execute analyticsWidgetHtml and assert XSS payloads render as inert text, not elements/handlers
    const analyticsDom = new JSDOM(analyticsWidgetHtml('https://app.example.test'), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        (window as any).matchMedia = () => ({ matches: false, addEventListener: () => {} });
      },
    });
    const aWin = analyticsDom.window as any;
    aWin.dispatchEvent(
      new aWin.MessageEvent('message', {
        source: aWin.parent,
        data: {
          jsonrpc: '2.0',
          method: 'ui/notifications/tool-result',
          params: {
            structuredContent: {
              output: {
                analytics: [{ label: '<img src=x onerror=alert(1)>', percentageChange: 0, data: [{ total: '5', date: '2026-12-20' }] }],
                post: {
                  publishDate: '2026-12-20T08:00:00',
                  content: '<p>Hi</p><script>window.__xss=2</script><img src=x onerror="window.__xss=3">',
                  platform: 'linkedin',
                  integrationName: '<b>Co</b>',
                  previewUrl: 'javascript:alert(1)',
                },
              },
            },
          },
        },
      })
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(aWin.__xss).toBeUndefined();
    expect(aWin.document.querySelectorAll('script').length).toBe(1);
    expect(aWin.document.querySelector('#post img[onerror]')).toBeNull();
    expect(aWin.document.querySelector('#post .card')?.tagName).toBe('DIV'); // javascript: blocked by web()
    expect(aWin.document.querySelector('#tiles .label')?.textContent).toBe('<img src=x onerror=alert(1)>');
    analyticsDom.window.close();

    // Execute postsWidgetHtml and assert CSS var filter, web() scheme check, and inert text parsing
    const postsDom = new JSDOM(postsWidgetHtml('https://app.example.test'), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        (window as any).matchMedia = () => ({ matches: false, addEventListener: () => {} });
      },
    });
    const pWin = postsDom.window as any;
    pWin.dispatchEvent(
      new pWin.MessageEvent('message', {
        source: pWin.parent,
        data: {
          jsonrpc: '2.0',
          method: 'ui/notifications/host-context-changed',
          params: {
            displayMode: 'fullscreen',
            styles: {
              variables: {
                '--color-text-primary': '#112233',
                '--evil-override': 'red',
              },
            },
          },
        },
      })
    );
    pWin.dispatchEvent(
      new pWin.MessageEvent('message', {
        source: pWin.parent,
        data: {
          jsonrpc: '2.0',
          method: 'ui/notifications/tool-result',
          params: {
            structuredContent: {
              output: [
                {
                  postId: 'p-xss',
                  integration: 'int-1',
                  integrationName: 'FB',
                  platform: 'facebook',
                  integrationPicture: 'javascript:alert(1)',
                  publishDate: '2026-12-25T10:00:00',
                  type: 'schedule',
                  content: '<p>Safe</p><img src=x onerror="window.__xss=4"><script>window.__xss=5</script>',
                  attachments: [],
                  previewUrl: 'data:text/html,<script>alert(1)</script>',
                },
              ],
            },
          },
        },
      })
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(pWin.__xss).toBeUndefined();
    expect(pWin.document.documentElement.style.getPropertyValue('--color-text-primary')).toBe('#112233');
    expect(pWin.document.documentElement.style.getPropertyValue('--evil-override')).toBe('');
    expect(pWin.document.querySelector('#posts .row')?.tagName).toBe('DIV'); // data: previewUrl rejected
    expect(pWin.document.querySelector('#posts img.pic')?.getAttribute('src')).toBe(
      'https://app.example.test/no-picture.jpg'
    );
    expect(pWin.document.querySelector('#posts img[onerror]')).toBeNull();
    expect(pWin.document.querySelector('#posts .text')?.textContent).toContain('Safe');
    postsDom.window.close();
  });

  it('extracts firstLink() with &amp; decoding and unions Sentry ignoreErrors while keeping releaseVersion', () => {
    expect(firstLink('<p>See https://example.com/a?x=1&amp;y=2 and https://other.test</p>')).toBe(
      'https://example.com/a?x=1&y=2'
    );
    expect(firstLink('no link here')).toBe('');

    initializeSentryBasic('prod', 'https://dsn@sentry.invalid/1', {}, '2.31.0-custom');
    const config = sentryInit.mock.calls[0][0];
    expect(config.initialScope.contexts.app.version).toBe('2.31.0-custom');
    expect(
      config.beforeSend(
        {
          exception: {
            values: [{ value: 'Found no installed wallet that supports the mobile wallet protocol.' }],
          },
        },
        {}
      )
    ).toBeNull();
    expect(
      config.beforeSend(
        {
          exception: {
            values: [{ value: "Cannot read properties of undefined (reading 'M_ID')" }],
          },
        },
        {}
      )
    ).toBeNull();
  });
});
