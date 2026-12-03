import { ApplicationFailure } from '@temporalio/common';
import {
  RejectedPurchaseDelivery,
  UnconfirmedPurchaseDelivery,
} from '@gitroom/nestjs-libraries/services/attribution/attribution.provider.interface';
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import {
  StripeService,
  type PaidInvoice,
} from '@gitroom/nestjs-libraries/services/stripe.service';

@Injectable()
@Activity()
export class PaymentActivity {
  constructor(private readonly stripe: StripeService) {}

  @ActivityMethod()
  async trackFirstPayment(invoice: PaidInvoice) {
    try {
      await this.stripe.trackFirstPayment(invoice);
    } catch (error) {
      if (
        error instanceof UnconfirmedPurchaseDelivery ||
        error instanceof RejectedPurchaseDelivery
      )
        throw ApplicationFailure.nonRetryable(
          error.message,
          error.constructor.name
        );
      throw error;
    }
  }
}
