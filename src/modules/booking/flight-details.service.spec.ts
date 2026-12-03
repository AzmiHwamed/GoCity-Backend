import { FlightDetailsService } from './flight-details.service';

const memoryCache = () => {
  const m = new Map<string, unknown>();
  return {
    get: async (k: string) => m.get(k),
    set: async (k: string, v: unknown) => void m.set(k, v),
  };
};

describe('FlightDetailsService', () => {
  const data = {
    aircraft: jest.fn(async (c: string) => (c === '73H' ? 'Boeing 737-800' : null)),
    airline: jest.fn(async (c: string) => ({
      code: c,
      name: c === 'TO' ? 'Transavia France' : c,
      logoUrl: '',
    })),
    airport: jest.fn(async (c: string) => (c === 'MAD' ? { cityName: 'Madrid' } : null)),
  };
  let fetchMock: jest.SpyInstance;
  let service: FlightDetailsService;
  const q = {
    origin: 'LIS',
    destination: 'PAR',
    departDate: '2027-01-12',
    returnDate: '2027-01-22',
  };
  const price = {
    departure_at: '2027-01-12T17:05:00+00:00',
    return_at: '2027-01-22T20:10:00+01:00',
    value: 59,
    main_airline: 'FR',
    discount: 54,
    with_baggage: false,
    baggage_code: '0PC',
    segments: [
      {
        departure_at: '2027-01-12T17:05:00+00:00',
        arrival_at: '2027-01-12T20:40:00+01:00',
        transfers: [
          {
            at: 'MAD',
            to: 'MAD',
            duration_seconds: 7800,
            night_transfer: true,
            visa_required: false,
          },
        ],
        flight_legs: [
          {
            origin: 'LIS',
            destination: 'MAD',
            departure_at: '',
            arrival_at: '',
            flight_number: '1083',
            operating_carrier: 'FR',
            aircraft_code: '73H',
          },
          {
            origin: 'MAD',
            destination: 'BVA',
            departure_at: '',
            arrival_at: '',
            flight_number: '2',
            operating_carrier: 'TO',
            aircraft_code: '320',
          },
        ],
      },
      { departure_at: '', arrival_at: '2027-01-22T21:55:00+00:00', transfers: [], flight_legs: [] },
    ],
  };
  const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new FlightDetailsService(data as never, memoryCache() as never);
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('matches a v3 row by departure, return, airline and flight number and maps the extras', async () => {
    fetchMock.mockResolvedValueOnce(ok({ data: { prices_round_trip: [price] } }));
    const find = await service.lookup(q, 'EUR', 'tok');
    const d = await find({
      departure_at: '2027-01-12T17:05:00+00:00',
      return_at: '2027-01-22T20:10:00+01:00',
      airline: 'FR',
      flight_number: 1083,
    });
    expect(d).toEqual({
      arrivalAt: '2027-01-12T20:40:00+01:00',
      returnArrivalAt: '2027-01-22T21:55:00+00:00',
      aircraft: 'Boeing 737-800',
      operatingAirline: { code: 'TO', name: 'Transavia France', logoUrl: '' },
      layovers: [
        {
          airport: 'MAD',
          cityName: 'Madrid',
          durationMinutes: 130,
          overnight: true,
          visaRequired: false,
        },
      ],
      returnLayovers: [],
      baggageIncluded: false,
      discountPercent: 54,
    });
    // Same flight with another airline code and return time in v3 (as live): still matched.
    expect(
      await find({
        departure_at: '2027-01-12T17:05:00Z',
        return_at: '2027-01-22T18:35:00+01:00',
        airline: 'MW',
        flight_number: '1083',
      }),
    ).not.toBeNull();
    // Another flight on the route: no details.
    expect(
      await find({ departure_at: '2027-01-12T09:00:00+00:00', airline: 'TP', flight_number: 1 }),
    ).toBeNull();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain('tok');
    expect(init.headers).toMatchObject({ 'X-Access-Token': 'tok' });
    const body = JSON.parse(init.body as string);
    expect(body.query).toContain('prices_round_trip');
    expect(body.variables.params).toEqual({
      origin: 'LIS',
      destination: 'PAR',
      depart_dates: ['2027-01-12'],
      return_dates: ['2027-01-22'],
    });
  });

  it('asks for whole months, and one-way without a return date', async () => {
    fetchMock.mockResolvedValueOnce(ok({ data: { prices_one_way: [] } }));
    await service.lookup(
      { origin: 'LIS', destination: 'PAR', departDate: '2027-01' },
      'EUR',
      'tok',
    );
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.query).toContain('prices_one_way');
    expect(body.variables.params).toEqual({
      origin: 'LIS',
      destination: 'PAR',
      depart_months: ['2027-01-01'],
    });
  });

  it('sends a returning month as a date range (there is no return_months)', async () => {
    fetchMock.mockResolvedValueOnce(ok({ data: { prices_round_trip: [] } }));
    await service.lookup(
      { origin: 'LIS', destination: 'PAR', departDate: '2027-02', returnDate: '2027-02' },
      'EUR',
      'tok',
    );
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.variables.params).toEqual({
      origin: 'LIS',
      destination: 'PAR',
      depart_months: ['2027-02-01'],
      return_date_min: '2027-02-01',
      return_date_max: '2027-02-28',
    });
  });

  it('gives no extras (and caches nothing) when GraphQL errors or fails', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ errors: [{ message: 'bad field' }] }))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(ok({ data: { prices_round_trip: [price] } }));
    const row = {
      departure_at: price.departure_at,
      return_at: price.return_at,
      airline: 'FR',
      flight_number: '1083',
    };
    expect(await (await service.lookup(q, 'EUR', 'tok'))(row)).toBeNull();
    expect(await (await service.lookup(q, 'EUR', 'tok'))(row)).toBeNull();
    expect(await (await service.lookup(q, 'EUR', 'tok'))(row)).not.toBeNull();
    // Cached now.
    await service.lookup(q, 'EUR', 'tok');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
