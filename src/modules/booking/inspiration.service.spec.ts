import { InspirationService } from './inspiration.service';

const memoryCache = () => {
  const m = new Map<string, unknown>();
  return {
    get: async (k: string) => m.get(k),
    set: async (k: string, v: unknown) => void m.set(k, v),
  };
};
const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

describe('InspirationService', () => {
  const place = (code: string) => ({
    code,
    type: 'city',
    name: code === 'MAD' ? 'Madrid' : code,
    cityCode: code,
    cityName: code === 'MAD' ? 'Madrid' : code,
    countryName: 'Spain',
  });
  const data = {
    place: jest.fn(async (c: string) => place(c)),
    airline: jest.fn(async (c?: string) => (c ? { code: c, name: c, logoUrl: '' } : null)),
  };
  const places = { placePhotos: jest.fn(async () => [{ url: '/photo', attribution: null }]) };
  const links = { link: jest.fn((u: string) => `go:${u}`) };
  const users = { findOne: jest.fn(async (): Promise<unknown> => null) };
  let env: Record<string, string>;
  let fetchMock: jest.SpyInstance;
  let service: InspirationService;

  beforeEach(() => {
    jest.clearAllMocks();
    env = { TRAVELPAYOUTS_TOKEN: 'tok', TRAVELPAYOUTS_MARKER: '12345' };
    service = new InspirationService(
      { get: (k: string) => env[k] } as never,
      data as never,
      places as never,
      links as never,
      users as never,
      memoryCache() as never,
    );
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  const answer = () =>
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('city-directions'))
        return ok({
          success: true,
          data: {
            BCN: {
              destination: 'BCN',
              price: 51,
              airline: 'FR',
              flight_number: 3079,
              departure_at: '2027-01-18T07:00:00Z',
              return_at: '2027-01-21T09:00:00Z',
              transfers: 0,
            },
            MAD: {
              destination: 'MAD',
              price: 45,
              airline: 'U2',
              flight_number: 7639,
              departure_at: '2027-01-01T07:00:00Z',
              transfers: 0,
            },
          },
        });
      if (url.includes('get_special_offers'))
        return ok({
          success: true,
          data: [
            {
              destination: 'RAK',
              price: 17,
              airline: 'FR',
              airline_title: 'Ryanair',
              title: 'Flight deals from Lisbon to Marrakech',
              departure_at: '2027-02-23T10:00:00Z',
              link: '/search/LIS2302RAK1?t=x',
            },
          ],
        });
      return ok({ iata: 'TUN', accuracy: 'country' });
    });

  it('lists cheapest destinations (cheapest first, with photos) and deals, all tracked', async () => {
    answer();
    const r = await service.inspiration({ origin: 'LIS' }, null, undefined);
    expect(r.originSource).toBe('query');
    expect(r.cheapest.map((i) => [i.destinationCode, i.price])).toEqual([
      ['MAD', 45],
      ['BCN', 51],
    ]);
    expect(r.cheapest[1]).toMatchObject({
      departDate: '2027-01-18',
      returnDate: '2027-01-21',
      flightNumber: 'FR3079',
      photo: { url: '/photo' },
    });
    // No link from city-directions: that route's search with the marker, then tracked.
    expect(r.cheapest[0].bookingUrl).toBe(
      'go:https://www.aviasales.com/search?origin=LIS&destination=MAD&depart_date=2027-01-01&adults=1&marker=12345',
    );
    expect(r.deals[0]).toMatchObject({
      deal: true,
      title: 'Flight deals from Lisbon to Marrakech',
      airline: { name: 'Ryanair' },
    });
    expect(r.deals[0].bookingUrl).toBe(
      'go:https://www.aviasales.com/search/LIS2302RAK1?t=x&marker=12345',
    );
    expect(links.link).toHaveBeenCalledWith(
      expect.any(String),
      { screen: 'inspire', userId: null },
      'dest-MAD',
    );
    for (const [url, init] of fetchMock.mock.calls as [string, RequestInit][]) {
      expect(url).not.toContain('tok');
      expect(init.headers).toMatchObject({ 'X-Access-Token': 'tok' });
    }
  });

  it('starts from the home airport, then the IP city; local IPs are not looked up', async () => {
    answer();
    users.findOne.mockResolvedValueOnce({ id: 4, homeAirportCode: 'OPO' });
    const user = { id: 4, email: 'a@b.c', role: 'user', travelerCoreSubject: 's' } as never;
    expect((await service.inspiration({}, user, '8.8.8.8')).origin?.code).toBe('OPO');

    expect(await service.inspiration({}, null, '::ffff:196.203.0.1')).toMatchObject({
      originSource: 'ip',
      origin: { code: 'TUN' },
    });
    const whereami = fetchMock.mock.calls.find(([u]) => String(u).includes('whereami'));
    expect(String(whereami?.[0])).toContain('ip=196.203.0.1');

    fetchMock.mockClear();
    for (const ip of ['127.0.0.1', '::1', '192.168.1.20', '10.0.0.3', undefined])
      expect(await service.inspiration({}, null, ip)).toMatchObject({
        originSource: 'none',
        cheapest: [],
      });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores the IP lookup when it only guesses (accuracy "default")', async () => {
    fetchMock.mockResolvedValue(ok({ iata: 'LON', accuracy: 'default' }));
    expect((await service.inspiration({}, null, '203.0.113.9')).originSource).toBe('none');
  });

  it('budget: one-way flights under the price, filtered by month', async () => {
    fetchMock.mockResolvedValue(
      ok({
        success: true,
        data: [
          {
            destination_code: 'AGP',
            value: 15,
            departure_at: '2026-12-12T10:00:00Z',
            transfers: 0,
            link: '/search/x',
          },
          {
            destination_code: 'SVQ',
            value: 16,
            departure_at: '2027-01-11T10:00:00Z',
            transfers: 0,
            link: '/search/y',
          },
        ],
      }),
    );
    const r = await service.budget({ origin: 'LIS', max: 100, month: '2027-01' }, null);
    expect(r.items.map((i) => [i.destinationCode, i.price])).toEqual([['SVQ', 16]]);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      origin: 'LIS',
      value_min: '0',
      value_max: '100',
      one_way: 'true',
    });
  });
});
