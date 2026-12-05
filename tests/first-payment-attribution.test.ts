import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const stripeMock = vi.hoisted(() => ({
  subscriptionsRetrieve: vi.fn(),
  subscriptionsList: vi.fn().mockResolvedValue({ data: [] }),
  invoicesList: vi.fn(),
}));

vi.mock('stripe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('stripe')>();
  const RealStripe = actual.default;

  class MockStripe extends RealStripe {
    constructor(key: string, config?: Stripe.StripeConfig) {
      super(key, config);
      this.subscriptions = {
        ...this.subscriptions,
        retrieve: stripeMock.subscriptionsRetrieve as any,
        list: stripeMock.subscriptionsList as any,
      } as any;
      this.invoices = {
        ...this.invoices,
        list: stripeMock.invoicesList as any,
      } as any;
    }
  }

  return {
    ...actual,
    default: MockStripe,
  };
});

import { PaymentActivity } from '@gitroom/orchestrator/activities/payment.activity';
import { UnconfirmedPurchaseDelivery, RejectedPurchaseDelivery } from '@gitroom/nestjs-libraries/services/attribution/attribution.provider.interface';
import StripeReal from 'stripe';
import { StripeController } from '@gitroom/backend/api/routes/stripe.controller';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { PaymentProviderManager } from '@gitroom/nestjs-libraries/services/payment/payment.provider.manager';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { AttributionProviderManager } from '@gitroom/nestjs-libraries/services/attribution/attribution.provider.manager';
import { LeadJourneyProvider } from '@gitroom/nestjs-libraries/services/attribution/providers/leadjourney.provider';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

const WEBHOOK_SECRET = 'whsec_ticket15_test_secret';
const LJ_SECRET = 'lj-secret-ticket15';

interface RecordedPostback {
  method: string;
  url: string;
  authorization?: string;
  contentType?: string;
  body: Record<string, unknown>;
}

const buildHarness = (usersById: Record<string, any>) => {
  const userService = {
    getUserById: vi.fn(async (id: string) => usersById[id] ?? null),
  };
  const trackService = {
    track: vi.fn().mockResolvedValue(undefined),
  };
  const claimed = new Set<string>();
  const subscriptionService = {
    claimFirstPayment: vi.fn(
      async (id: string, _invoiceId: string, destination: string) => {
        const key = id + ':' + destination;
        if (claimed.has(key)) return null;
        claimed.add(key);
        return key;
      }
    ),
    finishFirstPayment: vi.fn(
      async (_id: string, key: string, delivered: boolean) => {
        if (!delivered) claimed.delete(key);
      }
    ),
  };
  const organizationService = {};

  const leadJourneyProvider = new LeadJourneyProvider();
  const attributionModuleRef = {
    get: vi.fn((token: unknown) => {
      if (token === LeadJourneyProvider) return leadJourneyProvider;
      throw new Error(`Unexpected attribution token: ${String(token)}`);
    }),
  };
  const attributionProviderManager = new AttributionProviderManager(
    attributionModuleRef as never
  );
  const attributionService = new AttributionService(attributionProviderManager);

  const stripeService = new StripeService(
    subscriptionService as never,
    organizationService as never,
    userService as never,
    trackService as never,
    attributionService,
    { client: { getRawClient: () => ({ workflow: { start: enqueue } }) } } as never
  );
  const enqueue = vi.fn(async (_workflow: string, { args }: any) => {
    // The durable handoff and the activity are tested separately below.
    void stripeService.trackFirstPayment(args[0]).catch(() => {});
  });

  const paymentModuleRef = {
    get: vi.fn((token: unknown) => {
      if (token === StripeService) return stripeService;
      throw new Error(`Unexpected payment token: ${String(token)}`);
    }),
  };
  const paymentProviderManager = new PaymentProviderManager(
    paymentModuleRef as never
  );
  const paymentService = new PaymentService(
    paymentProviderManager,
    subscriptionService as never
  );
  const controller = new StripeController(paymentService);

  return { controller, trackService, userService, subscriptionService, enqueue, stripeService };
};

const signInvoicePaidWebhook = (invoice: Record<string, unknown>) => {
  const payload = JSON.stringify({
    id: `evt_${invoice.id}`,
    object: 'event',
    api_version: '2026-02-25.clover',
    created: invoice.created ?? 1700000100,
    type: 'invoice.payment_succeeded',
    data: {
      object: invoice,
    },
  });
  const rawBody = Buffer.from(payload, 'utf8');
  const signature = StripeReal.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
  return { rawBody, signature };
};

describe('Ticket 15: LeadJourney first-payment attribution via Stripe webhook', () => {
  let server: http.Server;
  let receiverUrl: string;
  let received: RecordedPostback[];
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    received = [];
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        received.push({
          method: req.method || '',
          url: req.url || '',
          authorization: req.headers.authorization,
          contentType: req.headers['content-type'],
          body: raw ? JSON.parse(raw) : {},
        });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    receiverUrl = `http://127.0.0.1:${addr.port}/leadjourney/postback`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    received = [];
    vi.clearAllMocks();
    stripeMock.subscriptionsList.mockResolvedValue({ data: [] });
    process.env.STRIPE_SIGNING_KEY = WEBHOOK_SECRET;
    process.env.LEADJOURNEY_POSTBACK_URL = receiverUrl;
    process.env.LEADJOURNEY_POSTBACK_SECRET = LJ_SECRET;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('requires a durable enqueue before acknowledgement and retries transient Stripe reads in the activity', async () => {
    const { controller, enqueue, stripeService } = buildHarness({});
    const invoice = {
      id: 'in_queue_retry',
      subscription: 'sub_retry',
      amount_paid: 1234,
      currency: 'usd',
      created: 1700000000,
      billing_reason: 'subscription_update',
    };
    const { rawBody, signature } = signInvoicePaidWebhook(invoice);
    const webhook = () =>
      controller.stripe({
        rawBody,
        headers: { 'stripe-signature': signature },
      } as any);
    enqueue.mockRejectedValueOnce(new Error('Temporal unavailable'));
    await expect(webhook()).rejects.toThrow('Temporal unavailable');
    enqueue.mockResolvedValueOnce(undefined);
    await expect(webhook()).resolves.toEqual({ ok: true });
    const [, options] = enqueue.mock.calls[1];
    expect(options.workflowId).toBe('stripe_first_payment_in_queue_retry');
    stripeMock.subscriptionsRetrieve.mockRejectedValueOnce(
      new Error('Temporary Stripe outage')
    );
    await expect(
      stripeService.trackFirstPayment(options.args[0])
    ).rejects.toThrow('Temporary Stripe outage');
    stripeMock.subscriptionsRetrieve.mockResolvedValueOnce({
      metadata: { service: 'other' },
    });
    await expect(
      stripeService.trackFirstPayment(options.args[0])
    ).resolves.toBeUndefined();
  });

  it.each([UnconfirmedPurchaseDelivery, RejectedPurchaseDelivery])(
    'exposes a terminal delivery to operators without resending it',
    async (Problem) => {
      const { stripeService } = buildHarness({});
      vi.spyOn(stripeService, 'trackFirstPayment').mockRejectedValueOnce(
        new Problem('inspect this invoice')
      );
      const activity = new PaymentActivity(stripeService);
      await expect(
        activity.trackFirstPayment({
          id: 'in-1',
          subscriptionId: 's',
          paidAt: 1,
          amountPaid: 10,
          currency: 'usd',
        })
      ).rejects.toMatchObject({ nonRetryable: true, type: Problem.name });
    }
  );

  it.each([false, true])('sends WonClient once across a redelivery (initial pixel failure=%s)', async (pixelFailure) => {
    const user = {
      id: 'user-std-1',
      email: 'buyer@example.test',
      name: 'Buyer',
      lastName: 'Standard',
      ip: '198.51.100.10',
      agent: 'Mozilla/5.0',
    };
    const { controller, trackService, subscriptionService } = buildHarness({ [user.id]: user });

    if (pixelFailure) trackService.track.mockResolvedValueOnce(false);
    const invoice = {
      id: 'in_std_first_1',
      object: 'invoice',
      customer: 'cus_std_1',
      amount_paid: 1234,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700000200,
      billing_reason: 'subscription_create',
      status_transitions: { paid_at: 1700000200 },
      parent: {
        subscription_details: {
          subscription: 'sub_std_1',
        },
      },
    };

    stripeMock.subscriptionsRetrieve.mockResolvedValue({
      id: 'sub_std_1',
      status: 'active',
      metadata: {
        service: 'gitroom',
        userId: user.id,
        fbc: 'fb.1.1700000000.abc',
        fbp: 'fb.1.1700000000.def',
      },
    });
    stripeMock.invoicesList.mockResolvedValue({
      data: [invoice],
    });

    const { rawBody, signature } = signInvoicePaidWebhook(invoice);
    const result = await controller.stripe({
      rawBody,
      headers: { 'stripe-signature': signature },
    } as any);

    expect(result).toEqual({ ok: true });

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });

    await controller.stripe({ rawBody, headers: { 'stripe-signature': signature } } as any);
    await vi.waitFor(() =>
      expect(subscriptionService.claimFirstPayment).toHaveBeenCalledTimes(4)
    );
    expect(received).toHaveLength(1);

    expect(received[0]).toEqual({
      method: 'POST',
      url: '/leadjourney/postback',
      authorization: `Bearer ${LJ_SECRET}`,
      contentType: 'application/json',
      body: {
        type: 'WonClient',
        email: 'buyer@example.test',
        revenue: 12.34,
      },
    });
    expect('currency' in received[0].body).toBe(false);

    expect(trackService.track).toHaveBeenCalledTimes(pixelFailure ? 2 : 1);
    expect(trackService.track).toHaveBeenCalledWith(
      'in_std_first_1',
      user.ip,
      user.agent,
      TrackEnum.Purchase,
      { value: 12.34, currency: 'usd' },
      'fb.1.1700000000.abc',
      user,
      'fb.1.1700000000.def'
    );
  });

  it('sends WonClient for a merchant shared account converting from a pre-upgrade $0 trial to first paid invoice', async () => {
    const merchantUser = {
      id: 'user-merchant-1',
      email: 'demo@sso.merchant',
      name: 'Demo',
      lastName: 'Merchant',
      ip: '198.51.100.20',
      agent: 'Mozilla/5.0',
    };
    const { controller, trackService } = buildHarness({
      [merchantUser.id]: merchantUser,
    });

    const trialZeroInvoice = {
      id: 'in_merchant_trial_0',
      object: 'invoice',
      customer: 'cus_merchant_1',
      amount_paid: 0,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700000100,
      billing_reason: 'subscription_create',
    };
    const convertedPaidInvoice = {
      id: 'in_merchant_paid_1',
      object: 'invoice',
      customer: 'cus_merchant_1',
      amount_paid: 1234,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700604900,
      billing_reason: 'subscription_cycle',
      status_transitions: { paid_at: 1700604900 },
      parent: {
        subscription_details: {
          subscription: 'sub_merchant_1',
        },
      },
    };

    stripeMock.subscriptionsRetrieve.mockResolvedValue({
      id: 'sub_merchant_1',
      status: 'active',
      metadata: {
        service: 'gitroom',
        userId: merchantUser.id,
      },
    });
    stripeMock.invoicesList.mockResolvedValue({
      data: [trialZeroInvoice, convertedPaidInvoice],
    });

    const { rawBody, signature } = signInvoicePaidWebhook(convertedPaidInvoice);
    const result = await controller.stripe({
      rawBody,
      headers: { 'stripe-signature': signature },
    } as any);

    expect(result).toEqual({ ok: true });

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });

    expect(received[0]).toEqual({
      method: 'POST',
      url: '/leadjourney/postback',
      authorization: `Bearer ${LJ_SECRET}`,
      contentType: 'application/json',
      body: {
        type: 'WonClient',
        email: 'demo@sso.merchant',
        revenue: 12.34,
      },
    });
    expect('currency' in received[0].body).toBe(false);

    expect(trackService.track).toHaveBeenCalledTimes(1);
    expect(trackService.track).toHaveBeenCalledWith(
      'in_merchant_paid_1',
      merchantUser.ip,
      merchantUser.agent,
      TrackEnum.Purchase,
      { value: 12.34, currency: 'usd' },
      undefined,
      merchantUser,
      undefined
    );
  });

  it('sends 0 LeadJourney requests and 0 purchase tracking events on a $0 trial invoice', async () => {
    const user = {
      id: 'user-trial-0',
      email: 'trial@example.test',
      name: 'Trial',
      lastName: 'User',
      ip: '198.51.100.30',
      agent: 'Mozilla/5.0',
    };
    const { controller, trackService } = buildHarness({ [user.id]: user });

    const trialInvoice = {
      id: 'in_trial_zero',
      object: 'invoice',
      customer: 'cus_trial_0',
      amount_paid: 0,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700000100,
      billing_reason: 'subscription_create',
      parent: {
        subscription_details: {
          subscription: 'sub_trial_0',
        },
      },
    };

    const { rawBody, signature } = signInvoicePaidWebhook(trialInvoice);
    const result = await controller.stripe({
      rawBody,
      headers: { 'stripe-signature': signature },
    } as any);

    expect(result).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));

    expect(received).toHaveLength(0);
    expect(trackService.track).not.toHaveBeenCalled();
  });

  it('sends 0 LeadJourney requests and 0 purchase tracking events on a subsequent renewal after an earlier positive payment', async () => {
    const user = {
      id: 'user-renewal-1',
      email: 'buyer@example.test',
      name: 'Buyer',
      lastName: 'Renewal',
      ip: '198.51.100.40',
      agent: 'Mozilla/5.0',
    };
    const { controller, trackService } = buildHarness({ [user.id]: user });

    const firstPaidInvoice = {
      id: 'in_first_paid',
      object: 'invoice',
      customer: 'cus_renewal_1',
      amount_paid: 1234,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700000100,
      billing_reason: 'subscription_create',
    };
    const renewalInvoice = {
      id: 'in_renewal_2',
      object: 'invoice',
      customer: 'cus_renewal_1',
      amount_paid: 1234,
      amount_remaining: 0,
      currency: 'usd',
      created: 1699999900,
      billing_reason: 'subscription_cycle',
      status_transitions: { paid_at: 1702592100 },
      parent: {
        subscription_details: {
          subscription: 'sub_renewal_1',
        },
      },
    };

    stripeMock.subscriptionsRetrieve.mockResolvedValue({
      id: 'sub_renewal_1',
      status: 'active',
      metadata: {
        service: 'gitroom',
        userId: user.id,
      },
    });
    stripeMock.invoicesList.mockResolvedValueOnce({ data: [renewalInvoice], has_more: true }).mockResolvedValue({
      data: [firstPaidInvoice],
    });

    const { rawBody, signature } = signInvoicePaidWebhook(renewalInvoice);
    const result = await controller.stripe({
      rawBody,
      headers: { 'stripe-signature': signature },
    } as any);

    expect(result).toEqual({ ok: true });
    await vi.waitFor(() => {
      expect(stripeMock.invoicesList).toHaveBeenCalledWith(expect.objectContaining({ starting_after: renewalInvoice.id }));
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(received).toHaveLength(0);
    expect(trackService.track).not.toHaveBeenCalled();
  });

  it('sends 0 LeadJourney requests when LeadJourney is unconfigured, while still running existing purchase tracking', async () => {
    delete process.env.LEADJOURNEY_POSTBACK_URL;
    delete process.env.LEADJOURNEY_POSTBACK_SECRET;

    const user = {
      id: 'user-unconfigured-1',
      email: 'buyer@example.test',
      name: 'Buyer',
      lastName: 'Unconfigured',
      ip: '198.51.100.50',
      agent: 'Mozilla/5.0',
    };
    const { controller, trackService } = buildHarness({ [user.id]: user });

    const invoice = {
      id: 'in_unconfigured_first',
      object: 'invoice',
      customer: 'cus_unconfigured_1',
      amount_paid: 1234,
      amount_remaining: 0,
      currency: 'usd',
      created: 1700000300,
      billing_reason: 'subscription_create',
      status_transitions: { paid_at: 1700000300 },
      parent: {
        subscription_details: {
          subscription: 'sub_unconfigured_1',
        },
      },
    };

    stripeMock.subscriptionsRetrieve.mockResolvedValue({
      id: 'sub_unconfigured_1',
      status: 'active',
      metadata: {
        service: 'gitroom',
        userId: user.id,
      },
    });
    stripeMock.invoicesList.mockResolvedValue({
      data: [invoice],
    });

    const { rawBody, signature } = signInvoicePaidWebhook(invoice);
    const result = await controller.stripe({
      rawBody,
      headers: { 'stripe-signature': signature },
    } as any);

    expect(result).toEqual({ ok: true });
    await vi.waitFor(() => {
      expect(trackService.track).toHaveBeenCalledTimes(1);
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(received).toHaveLength(0);
    expect(trackService.track).toHaveBeenCalledWith(
      'in_unconfigured_first',
      user.ip,
      user.agent,
      TrackEnum.Purchase,
      { value: 12.34, currency: 'usd' },
      undefined,
      user,
      undefined
    );
  });
});
