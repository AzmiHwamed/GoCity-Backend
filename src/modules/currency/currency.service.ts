import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cache } from 'cache-manager';
import { ConversionDto, CurrencyDto, LatestRatesDto } from './dto';

const DEFAULT_API = 'https://api.frankfurter.dev/v2';
const TIMEOUT_MS = 8000;
const CURRENCIES_TTL_MS = 24 * 60 * 60 * 1000; // 1 day: the list barely changes
const RATES_TTL_MS = 10 * 60 * 1000; // 10 min: reference rates update a few times a day

/** Rows from Frankfurter v2 (https://api.frankfurter.dev/v2/openapi.json). */
interface FrankfurterCurrency {
  iso_code: string;
  name: string;
  symbol?: string | null;
  type: string;
}
interface FrankfurterRate {
  date: string;
  base: string;
  quote: string;
  rate: number;
}

const round = (n: number, decimals = 4) => {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
};

/**
 * Exchange rates and conversions through the free Frankfurter API (no key needed).
 * Responses are cached in memory so we stay well inside Frankfurter's fair-use rate limit.
 */
@Injectable()
export class CurrencyService {
  private readonly logger = new Logger(CurrencyService.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  /** Every currency Frankfurter has rates for, sorted by code. */
  async getCurrencies(includeLegacy = false): Promise<CurrencyDto[]> {
    const key = `currency:list:${includeLegacy ? 'all' : 'current'}`;
    const hit = await this.cache.get<CurrencyDto[]>(key);
    if (hit) return hit;

    const rows = await this.request<FrankfurterCurrency[]>(
      '/currencies',
      includeLegacy ? { scope: 'all' } : {},
    );
    const list = rows
      // Real-world (fiat) currencies only: Frankfurter also lists crypto and precious metals.
      .filter((c) => c.type === 'currency')
      .map((c) => ({
        code: c.iso_code.toUpperCase(),
        name: c.name,
        symbol: c.symbol ?? null,
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
    await this.cache.set(key, list, CURRENCIES_TTL_MS);
    return list;
  }

  /**
   * Latest rates from `from` to each currency in `to` (all available currencies when empty).
   * 1 `from` = rates[X] units of X.
   */
  async getLatestRates(from = 'EUR', to: string[] = []): Promise<LatestRatesDto> {
    const base = from.toUpperCase();
    const quotes = [...new Set(to.map((c) => c.toUpperCase()))].sort();
    const key = `currency:latest:${base}:${quotes.join(',')}`;
    const hit = await this.cache.get<LatestRatesDto>(key);
    if (hit) return hit;

    const fiat = await this.assertFiat(base, ...quotes);

    const rows = await this.request<FrankfurterRate[]>('/rates', {
      base,
      ...(quotes.length ? { quotes: quotes.join(',') } : {}),
    });

    const rates: Record<string, number> = {};
    let date = '';
    for (const row of rows) {
      const quote = row.quote.toUpperCase();
      // Frankfurter adds an identity row (base → base = 1); keep it only when it was asked for.
      if (quote === base && !quotes.includes(base)) continue;
      if (!fiat.has(quote)) continue; // drop crypto / metals when every rate is requested
      rates[quote] = row.rate;
      if (row.date > date) date = row.date;
    }

    const missing = quotes.filter((q) => rates[q] === undefined);
    if (missing.length) {
      throw new BadRequestException(`No exchange rate available for: ${missing.join(', ')}`);
    }

    const result: LatestRatesDto = { base, date, rates };
    await this.cache.set(key, result, RATES_TTL_MS);
    return result;
  }

  /** Converts `amount` of `from` into `to` at the latest rate. */
  async convert(amount: number, from: string, to: string): Promise<ConversionDto> {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('amount must be a positive number');
    }
    const base = from.toUpperCase();
    const quote = to.toUpperCase();
    await this.assertFiat(base, quote);
    const { rate, date } = await this.getRate(base, quote);
    return { amount, from: base, to: quote, rate, result: round(amount * rate), date };
  }

  /** True when `code` is a real-world currency Frankfurter has rates for. */
  async isSupported(code: string): Promise<boolean> {
    const fiat = await this.getCurrencies(true);
    return fiat.some((c) => c.code === code.toUpperCase());
  }

  /** The latest rate for one pair (1 `from` = rate `to`), cached; 400 for unsupported codes. */
  async rate(
    from: string,
    to: string,
  ): Promise<{ from: string; to: string; rate: number; date: string }> {
    const base = from.toUpperCase();
    const quote = to.toUpperCase();
    await this.assertFiat(base, quote);
    return { from: base, to: quote, ...(await this.getRate(base, quote)) };
  }

  /** Fiat codes, and a 400 for any code that is unknown or not a real-world currency. */
  private async assertFiat(...codes: string[]): Promise<Set<string>> {
    const fiat = new Set((await this.getCurrencies(true)).map((c) => c.code));
    const bad = [...new Set(codes)].filter((c) => !fiat.has(c));
    if (bad.length) {
      throw new BadRequestException(`Unsupported currency: ${bad.join(', ')}`);
    }
    return fiat;
  }

  /** One pair, cached. Same-currency pairs never hit the network. */
  private async getRate(base: string, quote: string): Promise<{ rate: number; date: string }> {
    if (base === quote) {
      return { rate: 1, date: new Date().toISOString().slice(0, 10) };
    }

    const key = `currency:rate:${base}:${quote}`;
    const hit = await this.cache.get<{ rate: number; date: string }>(key);
    if (hit) return hit;

    const row = await this.request<FrankfurterRate>(
      `/rate/${encodeURIComponent(base)}/${encodeURIComponent(quote)}`,
    );
    if (typeof row?.rate !== 'number') {
      throw new BadGatewayException('Currency service returned an unexpected response');
    }
    const result = { rate: row.rate, date: row.date };
    await this.cache.set(key, result, RATES_TTL_MS);
    return result;
  }

  private get api(): string {
    return (this.config.get<string>('FRANKFURTER_API_URL') || DEFAULT_API).replace(/\/$/, '');
  }

  /** GET against Frankfurter, mapping its failures to client-safe HTTP errors. */
  private async request<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${this.api}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`Frankfurter ${path} failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'Currency service is unavailable right now, please try again later',
      );
    }

    if (res.ok) {
      try {
        return (await res.json()) as T;
      } catch {
        throw new BadGatewayException('Currency service returned an unexpected response');
      }
    }

    const message = await this.errorMessage(res);
    // 404 = no data for that pair, 422 = invalid currency code / parameter. Safe to pass on.
    if (res.status === 404 || res.status === 422 || res.status === 400) {
      throw new BadRequestException(message ?? 'Invalid or unsupported currency');
    }
    this.logger.warn(`Frankfurter ${path} → HTTP ${res.status}: ${message ?? ''}`);
    if (res.status === 429 || res.status === 503) {
      throw new ServiceUnavailableException(
        'Currency service is busy right now, please try again shortly',
      );
    }
    throw new BadGatewayException('Currency service returned an error, please try again later');
  }

  private async errorMessage(res: Response): Promise<string | null> {
    try {
      const body = (await res.json()) as { message?: unknown };
      return typeof body?.message === 'string' ? body.message.slice(0, 200) : null;
    } catch {
      return null;
    }
  }
}
