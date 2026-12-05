import { proxyActivities } from '@temporalio/workflow';
import type { PaymentActivity } from '../activities/payment.activity';
import type { PaidInvoice } from '@gitroom/nestjs-libraries/services/stripe.service';

const { trackFirstPayment } = proxyActivities<PaymentActivity>({
  startToCloseTimeout: '10 minutes',
  retry: {
    initialInterval: '10 seconds',
    maximumInterval: '30 minutes',
    maximumAttempts: 48,
  },
});

export async function firstPaymentAttributionWorkflow(invoice: PaidInvoice) {
  await trackFirstPayment(invoice);
}
