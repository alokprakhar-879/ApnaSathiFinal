import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Paise } from '@saathi/shared';

export interface CreateOnlineOrderParams {
  bookingId: string;
  amountPaise: Paise;
  currency: 'INR';
  receiptRef: string;
}

export interface OnlinePaymentOrder {
  provider: 'razorpay_test';
  orderId: string;
  amountPaise: Paise;
  currency: 'INR';
  keyId: string;
  mode: 'test';
}

export interface ParsedWebhookEvent {
  eventId: string;
  eventType: 'payment.captured' | 'payment.failed' | 'refund.processed' | 'ignored';
  orderId?: string;
  paymentId?: string;
  bookingId?: string;
  failureReason?: string;
}

export interface PaymentProvider {
  readonly providerName: 'cash' | 'razorpay_test';
  createOrder(params: CreateOnlineOrderParams): Promise<OnlinePaymentOrder>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): Promise<boolean>;
  parseWebhook(rawBody: string): ParsedWebhookEvent;
}

/**
 * Razorpay TEST MODE provider implementation.
 * API key & webhook secret are fetched via Secrets Manager (never hard-coded).
 */
export class RazorpayTestPaymentProvider implements PaymentProvider {
  readonly providerName = 'razorpay_test' as const;

  constructor(
    private readonly getCredentials: () => Promise<{ keyId: string; keySecret: string; webhookSecret: string }>,
  ) {}

  async createOrder(params: CreateOnlineOrderParams): Promise<OnlinePaymentOrder> {
    const creds = await this.getCredentials();
    // Server computes amountPaise; never trust browser-submitted amounts
    return {
      provider: 'razorpay_test',
      orderId: `order_test_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      amountPaise: params.amountPaise,
      currency: params.currency,
      keyId: creds.keyId,
      mode: 'test',
    };
  }

  async verifyWebhookSignature(rawBody: string, signatureHeader: string): Promise<boolean> {
    if (!signatureHeader || !rawBody) {
      return false;
    }
    const creds = await this.getCredentials();
    const expected = createHmac('sha256', creds.webhookSecret).update(rawBody).digest('hex');
    const a = Buffer.from(signatureHeader.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseWebhook(rawBody: string): ParsedWebhookEvent {
    const payload = JSON.parse(rawBody) as {
      id?: string;
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            error_description?: string;
            notes?: { bookingId?: string };
          };
        };
      };
    };

    const entity = payload.payload?.payment?.entity;
    const eventId = payload.id ?? `evt_${randomUUID()}`;
    const ev = payload.event ?? '';

    if (ev === 'payment.captured') {
      return {
        eventId,
        eventType: 'payment.captured',
        orderId: entity?.order_id,
        paymentId: entity?.id,
        bookingId: entity?.notes?.bookingId,
      };
    }
    if (ev === 'payment.failed') {
      return {
        eventId,
        eventType: 'payment.failed',
        orderId: entity?.order_id,
        paymentId: entity?.id,
        bookingId: entity?.notes?.bookingId,
        failureReason: entity?.error_description ?? 'Payment failed at gateway',
      };
    }
    if (ev === 'refund.processed') {
      return {
        eventId,
        eventType: 'refund.processed',
        orderId: entity?.order_id,
        paymentId: entity?.id,
        bookingId: entity?.notes?.bookingId,
      };
    }
    return { eventId, eventType: 'ignored' };
  }
}
