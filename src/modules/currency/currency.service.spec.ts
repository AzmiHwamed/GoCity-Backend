import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CurrencyService } from './currency.service';

const memoryCache = () => {
  const m = new Map<string, unknown>();
  return {
    get: jest.fn(async (k: string) => m.get(k)),
    set: jest.fn(async (k: string, v: unknown) => void m.set(k, v)),
  };
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const CURRENCIES = [
  { iso_code: 'USD', name: 'United States Dollar', symbol: '$', type: 'currency' },
  { iso_code: 'EUR', name: 'Euro', symbol: '€', type: 'currency' },
  { iso_code: 'GBP', name: 'British Pound', symbol: '£', type: 'currency' },
  { iso_code: 'BTC', name: 'Bitcoin', symbol: '₿', type: 'crypto' },
  { iso_code: 'XAU', name: 'Gold', symbol: null, type: 'metal' },
];

describe('CurrencyService (Frankfurter API, fetch mocked)', () => {
  let service: CurrencyService;
  let fetchMock: jest.SpyInstance;
  /** Responses by path; /currencies is always answered with CURRENCIES. */
  let routes: Record<string, () => Response | Promise<Response>>;
  const config = { get: () => undefined };

  beforeEach(() => {
    service = new CurrencyService(config as never, memoryCache() as never);
    routes = { '/v2/currencies': () => json(CURRENCIES) };
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const handler = routes[new URL(String(input)).pathname];
      if (!handler) throw new Error(`unexpected fetch ${String(input)}`);
      return handler();
    });
  });
  afterEach(() => fetchMock.mockRestore());

  const urlFor = (path: string) =>
    fetchMock.mock.calls.map(([u]) => new URL(String(u))).find((u) => u.pathname === path);

  it('lists only fiat currencies, sorted by code, and caches them', async () => {
    const list = await service.getCurrencies();
    expect(list.map((c) => c.code)).toEqual(['EUR', 'GBP', 'USD']);
    expect(list[0]).toEqual({ code: 'EUR', name: 'Euro', symbol: '€' });
    expect(urlFor('/v2/currencies')?.href).toBe('https://api.frankfurter.dev/v2/currencies');

    await service.getCurrencies();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gets latest rates and drops the identity row', async () => {
    routes['/v2/rates'] = () =>
      json([
        { date: '2026-11-24', base: 'USD', quote: 'USD', rate: 1 },
        { date: '2026-11-24', base: 'USD', quote: 'EUR', rate: 0.95 },
        { date: '2026-11-24', base: 'USD', quote: 'GBP', rate: 0.79 },
      ]);
    const res = await service.getLatestRates('usd', ['gbp', 'EUR']);
    expect(res).toEqual({ base: 'USD', date: '2026-11-24', rates: { EUR: 0.95, GBP: 0.79 } });
    const url = urlFor('/v2/rates')!;
    expect(url.searchParams.get('base')).toBe('USD');
    expect(url.searchParams.get('quotes')).toBe('EUR,GBP');
  });

  it('leaves crypto and metals out of "all rates"', async () => {
    routes['/v2/rates'] = () =>
      json([
        { date: '2026-11-24', base: 'USD', quote: 'EUR', rate: 0.95 },
        { date: '2026-11-24', base: 'USD', quote: 'BTC', rate: 0.00001 },
        { date: '2026-11-24', base: 'USD', quote: 'XAU', rate: 0.0004 },
      ]);
    const res = await service.getLatestRates('USD');
    expect(res.rates).toEqual({ EUR: 0.95 });
  });

  it('rejects crypto codes before calling the rates API', async () => {
    await expect(service.getLatestRates('USD', ['EUR', 'BTC'])).rejects.toThrow(
      'Unsupported currency: BTC',
    );
    await expect(service.convert(1, 'BTC', 'USD')).rejects.toBeInstanceOf(BadRequestException);
    expect(urlFor('/v2/rates')).toBeUndefined();
    expect(urlFor('/v2/rate/BTC/USD')).toBeUndefined();
  });

  it('rejects when a requested currency has no rate', async () => {
    routes['/v2/rates'] = () => json([{ date: '2026-11-24', base: 'USD', quote: 'EUR', rate: 0.95 }]);
    await expect(service.getLatestRates('USD', ['EUR', 'GBP'])).rejects.toThrow(
      'No exchange rate available for: GBP',
    );
  });

  it('converts an amount', async () => {
    routes['/v2/rate/USD/EUR'] = () =>
      json({ date: '2026-11-24', base: 'USD', quote: 'EUR', rate: 0.95123 });
    const res = await service.convert(10, 'usd', 'eur');
    expect(res).toEqual({
      amount: 10,
      from: 'USD',
      to: 'EUR',
      rate: 0.95123,
      result: 9.5123,
      date: '2026-11-24',
    });
  });

  it('converts same-currency pairs without fetching a rate', async () => {
    const res = await service.convert(5, 'USD', 'USD');
    expect(res).toMatchObject({ rate: 1, result: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the currency list
  });

  it('maps a Frankfurter 422 to 400 with its message', async () => {
    routes['/v2/rate/USD/EUR'] = () => json({ status: 422, message: 'invalid currency: EUR' }, 422);
    const err = await service.convert(1, 'USD', 'EUR').catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe('invalid currency: EUR');
  });

  it('maps a network failure to 503', async () => {
    routes['/v2/currencies'] = () => Promise.reject(new TypeError('fetch failed'));
    await expect(service.getCurrencies()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('maps an upstream 500 to 502', async () => {
    routes['/v2/rate/USD/EUR'] = () => new Response('oops', { status: 500 });
    await expect(service.convert(1, 'USD', 'EUR')).rejects.toBeInstanceOf(BadGatewayException);
  });
});
