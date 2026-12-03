import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cache } from 'cache-manager';
import { FlightOfferDto, LayoverDto } from './dto';
import { TravelpayoutsDataService } from './travelpayouts-data.service';

const GRAPHQL_URL = 'https://api.travelpayouts.com/graphql/v1/query';
/** Short: these are extras, the v3 offers must not wait for them. */
const TIMEOUT_MS = 4000;
const TTL_MS = 10 * 60 * 1000;
/** Fetch more than we show, so most v3 offers find their twin. */
const LIMIT = 30;

interface GqlTransfer {
  at: string;
  to: string;
  duration_seconds: number;
  night_transfer: boolean;
  visa_required: boolean;
}
interface GqlLeg {
  origin: string;
  destination: string;
  departure_at: string;
  arrival_at: string;
  flight_number: string;
  operating_carrier: string;
  aircraft_code: string;
}
interface GqlSegment {
  departure_at: string;
  arrival_at: string;
  transfers: GqlTransfer[];
  flight_legs: GqlLeg[];
}
interface GqlPrice {
  departure_at: string;
  return_at: string | null;
  value: number;
  main_airline: string;
  discount: number;
  with_baggage: boolean;
  baggage_code: string;
  segments: GqlSegment[];
}

/** What GraphQL adds to a prices_for_dates offer. */
export type FlightDetails = Pick<
  FlightOfferDto,
  | 'arrivalAt'
  | 'returnArrivalAt'
  | 'aircraft'
  | 'operatingAirline'
  | 'layovers'
  | 'returnLayovers'
  | 'baggageIncluded'
  | 'discountPercent'
>;

/** A v3 prices_for_dates row, as far as matching needs it. */
export interface V3Row {
  departure_at?: string;
  return_at?: string;
  airline?: string;
  flight_number?: string | number;
}

export interface DetailsQuery {
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string;
}

const FIELDS = `departure_at return_at value main_airline discount with_baggage baggage_code
  segments {
    departure_at arrival_at
    transfers { at to duration_seconds night_transfer visa_required }
    flight_legs { origin destination departure_at arrival_at flight_number operating_carrier aircraft_code }
  }`;

/** 2027-01 → 2027-01-31. */
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * Match keys. The two APIs agree on the outbound departure (local minute) and flight number,
 * but not on the airline code (v3 MW / VY where GraphQL says FR / LL for the same flight) nor on
 * the return time (GraphQL's is later), so the return only counts by its day.
 */
const minute = (iso?: string | null) => iso?.slice(0, 16) ?? '';
const day = (iso?: string | null) => iso?.slice(0, 10) ?? '';
/** "FR1083", "1083", 1083 and "01083" are the same flight number. */
const flightNo = (n?: string | number | null) =>
  String(n ?? '')
    .replace(/\D/g, '')
    .replace(/^0+/, '');

/**
 * Flight details from the Travelpayouts GraphQL API (arrival times, aircraft, operating airline,
 * layovers, baggage, discount) for the offers the v3 API returned. v3 stays the source of offers
 * and links; this only adds fields, and when it fails or is slow there are simply no extras.
 */
@Injectable()
export class FlightDetailsService {
  private readonly logger = new Logger(FlightDetailsService.name);

  constructor(
    private readonly data: TravelpayoutsDataService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  /** Fetches the details for a search and returns a lookup for its v3 rows (null: no match). */
  // Matching ignores the airline code on purpose: see `minute` / `day` above.
  async lookup(
    q: DetailsQuery,
    currency: string,
    token: string,
  ): Promise<(row: V3Row) => Promise<FlightDetails | null>> {
    const prices = await this.prices(q, currency, token);
    const exact = new Map<string, GqlPrice>();
    const loose = new Map<string, GqlPrice>();
    for (const p of prices) {
      const leg = p.segments[0]?.flight_legs[0];
      const base = `${minute(p.departure_at)}|${day(p.return_at)}`;
      // Cheapest first: keep the first price for a key.
      if (leg && !exact.has(`${base}|${flightNo(leg.flight_number)}`))
        exact.set(`${base}|${flightNo(leg.flight_number)}`, p);
      if (!loose.has(base)) loose.set(base, p);
    }
    return async (row) => {
      const base = `${minute(row.departure_at)}|${day(row.return_at)}`;
      const p = exact.get(`${base}|${flightNo(row.flight_number)}`) ?? loose.get(base);
      return p ? this.details(p, row.airline) : null;
    };
  }

  private async prices(q: DetailsQuery, currency: string, token: string): Promise<GqlPrice[]> {
    const roundTrip = !!q.returnDate;
    const params = {
      origin: q.origin,
      destination: q.destination,
      ...(q.departDate.length === 7
        ? { depart_months: [`${q.departDate}-01`] }
        : { depart_dates: [q.departDate] }),
      // There is no return_months: a whole month is a date range.
      ...(!roundTrip
        ? {}
        : q.returnDate!.length === 7
          ? { return_date_min: `${q.returnDate}-01`, return_date_max: lastDay(q.returnDate!) }
          : { return_dates: [q.returnDate] }),
    };
    const name = roundTrip ? 'prices_round_trip' : 'prices_one_way';
    const variables = {
      params,
      paging: { limit: LIMIT, offset: 0 },
      currency: currency.toLowerCase(),
    };
    const key = `booking:gql:${name}:${JSON.stringify(variables)}`;
    const cached = await this.cache.get<GqlPrice[]>(key);
    if (cached) return cached;
    try {
      const query = `query ($params: ${roundTrip ? 'ParamsRoundTrip' : 'ParamsOneWay'}!, $paging: Paging, $currency: String) {
        ${name}(params: $params, paging: $paging, currency: $currency, sorting: VALUE_ASC) { ${FIELDS} }
      }`;
      // Token in the header only, like the v3 call.
      const res = await fetch(GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Access-Token': token,
          'Accept-Encoding': 'gzip, deflate',
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: Record<string, GqlPrice[] | null>;
        errors?: { message: string }[];
      };
      // GraphQL puts the reason in errors[], also on an HTTP 400.
      if (body.errors?.length) throw new Error(`HTTP ${res.status}: ${body.errors[0].message}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = body.data?.[name] ?? [];
      await this.cache.set(key, rows, TTL_MS);
      return rows;
    } catch (err) {
      this.logger.warn(`Travelpayouts flight details unavailable: ${(err as Error).message}`);
      return [];
    }
  }

  /** shownAirline: the airline on the card (v3), which can differ from GraphQL's main_airline. */
  private async details(p: GqlPrice, shownAirline?: string): Promise<FlightDetails> {
    const [out, back] = p.segments;
    const legs = out?.flight_legs ?? [];
    const codes = [...new Set(legs.map((l) => l.aircraft_code).filter(Boolean))];
    // Unknown codes (no name) are left out rather than shown as "32Q".
    const names = (await Promise.all(codes.map((c) => this.data.aircraft(c)))).filter(
      (n): n is string => !!n,
    );
    const sellers = new Set([shownAirline || p.main_airline]);
    const operator = legs.find((l) => l.operating_carrier && !sellers.has(l.operating_carrier));
    const [operatingAirline, layovers, returnLayovers] = await Promise.all([
      operator ? this.data.airline(operator.operating_carrier) : null,
      this.layovers(out),
      this.layovers(back),
    ]);
    // discount is a percentage (54) in practice; accept a fraction (0.54) too.
    const discount =
      p.discount > 0 ? Math.round(p.discount <= 1 ? p.discount * 100 : p.discount) : 0;
    return {
      arrivalAt: out?.arrival_at || null,
      returnArrivalAt: back?.arrival_at || null,
      aircraft: names.length ? names.join(', ') : null,
      operatingAirline,
      layovers,
      returnLayovers,
      // No baggage code: the fare's bag rules are unknown.
      baggageIncluded: p.baggage_code ? p.with_baggage : null,
      discountPercent: discount > 0 ? discount : null,
    };
  }

  private layovers(segment?: GqlSegment): Promise<LayoverDto[]> {
    return Promise.all(
      (segment?.transfers ?? []).map(async (t) => ({
        airport: t.at,
        cityName: (await this.data.airport(t.at))?.cityName ?? null,
        durationMinutes: t.duration_seconds > 0 ? Math.round(t.duration_seconds / 60) : null,
        overnight: !!t.night_transfer,
        visaRequired: !!t.visa_required,
      })),
    );
  }
}
