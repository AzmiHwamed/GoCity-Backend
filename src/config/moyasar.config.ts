import { registerAs } from '@nestjs/config';

export interface MoyasarConfig {
  /** Moyasar REST API, e.g. https://api.moyasar.com/v1 */
  baseUrl: string;
  /** Secret key (sk_test_… / sk_live_…). Server only: creates invoices and checks their status. */
  secretKey: string;
  /** Public URL of POST /payments/moyasar/callback. Moyasar posts the invoice there once it is paid. */
  callbackUrl: string;
  /** Where Moyasar sends the payer after paying, by default (the mobile app's payment-result screen). */
  returnUrl: string;
  /** The web app; web checkouts return to <APP_BASE_URL>/payment-result. */
  appBaseUrl: string;
  /**
   * Currencies the Moyasar account may charge in (MOYASAR_CURRENCIES, comma-separated, first is
   * the fallback). Moyasar accepts SAR only unless multi-currency was enabled on the account
   * (then also AED, BHD, KWD, QAR, USD, card payments only).
   */
  currencies: string[];
}

const trim = (url?: string) => (url ?? '').trim().replace(/\/$/, '');

export default registerAs('moyasar', (): MoyasarConfig => ({
  baseUrl: trim(process.env.MOYASAR_BASE_URL) || 'https://api.moyasar.com/v1',
  secretKey: process.env.MOYASAR_SECRET_KEY ?? '',
  callbackUrl: trim(process.env.MOYASAR_CALLBACK_URL),
  returnUrl: trim(process.env.MOYASAR_RETURN_URL),
  appBaseUrl:
    trim(process.env.APP_BASE_URL) || trim(process.env.APP_URL) || 'http://localhost:5173',
  currencies: (() => {
    const list = (process.env.MOYASAR_CURRENCIES ?? '')
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z]{3}$/.test(c));
    return list.length ? [...new Set(list)] : ['SAR'];
  })(),
}));
