import {
  BadGatewayException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MoyasarConfig } from '../../../config/moyasar.config';

export type MoyasarPaymentStatus =
  | 'initiated'
  | 'paid'
  | 'authorized'
  | 'failed'
  | 'refunded'
  | 'captured'
  | 'voided'
  | 'verified'
  | 'expired';

/** The fields of a Moyasar invoice that GoCity uses (https://docs.moyasar.com/api/invoices/04-show-invoice). */
export interface MoyasarInvoice {
  id: string;
  status:
    'initiated' | 'paid' | 'failed' | 'refunded' | 'canceled' | 'on_hold' | 'expired' | 'voided';
  amount: number;
  currency: string;
  description?: string | null;
  /** Moyasar's hosted checkout page for this invoice. */
  url: string;
  metadata?: Record<string, string> | null;
  payments?: {
    id: string;
    status: MoyasarPaymentStatus;
    amount: number;
    currency: string;
    source?: { type?: string; message?: string | null } | null;
  }[];
}

export interface CreateInvoiceInput {
  amount: number;
  currency: string;
  description: string;
  successUrl: string;
  backUrl: string;
  callbackUrl?: string;
  metadata: Record<string, string>;
}

/** Currencies whose smallest unit is a thousandth (Moyasar amounts are in the smallest unit). */
const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
const ZERO_DECIMALS = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF']);
export const minorUnitFactor = (currency: string) =>
  THREE_DECIMALS.has(currency) ? 1000 : ZERO_DECIMALS.has(currency) ? 1 : 100;
export const toMinorUnits = (amount: number, currency: string) =>
  Math.round(amount * minorUnitFactor(currency));
export const fromMinorUnits = (amount: number, currency: string) =>
  amount / minorUnitFactor(currency);

/** Thin wrapper around Moyasar's REST API, authenticated with the secret key. */
@Injectable()
export class MoyasarClient {
  private readonly logger = new Logger(MoyasarClient.name);
  constructor(private readonly config: ConfigService) {}

  get settings(): MoyasarConfig {
    return this.config.getOrThrow<MoyasarConfig>('moyasar');
  }

  get enabled() {
    return !!this.settings.secretKey;
  }

  assertEnabled() {
    if (!this.enabled)
      throw new ServiceUnavailableException(
        'Online payment is not available right now. Please try again later.',
      );
  }

  /** POST /invoices: a hosted checkout page for one amount. */
  createInvoice(input: CreateInvoiceInput) {
    return this.request<MoyasarInvoice>('POST', '/invoices', {
      amount: input.amount,
      currency: input.currency,
      description: input.description,
      success_url: input.successUrl,
      back_url: input.backUrl,
      ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
      metadata: input.metadata,
    });
  }

  /** GET /invoices/:id */
  fetchInvoice(id: string) {
    return this.request<MoyasarInvoice>('GET', `/invoices/${encodeURIComponent(id)}`);
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    this.assertEnabled();
    const { baseUrl, secretKey } = this.settings;
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          // Basic auth: the secret key is the username, the password is empty.
          Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.logger.error(`Moyasar unreachable: ${(error as Error).message}`);
      throw new BadGatewayException('Could not reach the payment provider. Please try again.');
    }
    if (response.status === 404) throw new NotFoundException('Payment not found.');
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      this.logger.error(
        `Moyasar ${method} ${path} answered ${response.status}: ${detail.slice(0, 300)}`,
      );
      throw new BadGatewayException('The payment provider could not process this request.');
    }
    return (await response.json()) as T;
  }
}
