import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Cache } from 'cache-manager';
import { isIP } from 'net';
import { Repository } from 'typeorm';
import { AuthUser } from '../auth/interfaces/auth-user.interface';
import { PlacePhotoDto } from '../places/dto';
import { PlacesService } from '../places/places.service';
import { User } from '../users/entities/user.entity';
import {
  BudgetFlightsDto,
  BudgetQueryDto,
  FlightPlaceDto,
  InspirationDto,
  InspirationQueryDto,
  InspireItemDto,
} from './dto';
import { LinkContext, PartnerLinksService } from './partner-links.service';
import { TravelpayoutsDataService } from './travelpayouts-data.service';

const API = 'https://api.travelpayouts.com';
const WHEREAMI_URL = 'https://www.travelpayouts.com/whereami';
const AVIASALES = 'https://www.aviasales.com';
const TTL_MS = 45 * 60 * 1000;
const TIMEOUT_MS = 10000;
/** Cards per list, and how many of the cheapest get a city photo (photos cost a Google call). */
const MAX_ITEMS = 20;
const PHOTOS = 8;

/** One row of city-directions / search_by_price_range / get_special_offers (fields vary). */
interface TpRow {
  origin?: string;
  destination?: string;
  origin_code?: string;
  destination_code?: string;
  origin_airport?: string;
  destination_airport?: string;
  price?: number;
  value?: number;
  airline?: string;
  airline_title?: string;
  flight_number?: string | number;
  departure_at?: string;
  return_at?: string;
  transfers?: number;
  title?: string;
  mini_title?: string;
  link?: string;
}

/**
 * "Where can I go?": cheapest destinations, flights under a budget and airline deals from an
 * origin. Fares are ones travellers found recently (cached). The origin is the one asked for,
 * else the user's home airport, else the city of the request's IP (looked up, never stored).
 */
@Injectable()
export class InspirationService {
  private readonly logger = new Logger(InspirationService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly data: TravelpayoutsDataService,
    private readonly places: PlacesService,
    private readonly links: PartnerLinksService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  async inspiration(
    q: InspirationQueryDto,
    user: AuthUser | null | undefined,
    ip: string | undefined,
  ): Promise<InspirationDto> {
    const currency = q.currency ?? 'EUR';
    const { origin, originSource } = await this.origin(q.origin, user, ip);
    const token = this.config.get<string>('TRAVELPAYOUTS_TOKEN');
    const base = { origin, originSource, currency };
    if (!origin) return { ...base, cheapest: [], deals: [], message: 'Choose where you fly from.' };
    if (!token)
      return {
        ...base,
        cheapest: [],
        deals: [],
        message: 'Prices are not set up yet (TRAVELPAYOUTS_TOKEN).',
      };
    const ctx: LinkContext = { screen: 'inspire', userId: user?.id ?? null };
    const code = origin.cityCode ?? origin.code;
    const [directions, offers] = await Promise.all([
      this.get<{ data?: Record<string, TpRow> }>(
        `${API}/v1/city-directions?${new URLSearchParams({ origin: code, currency: currency.toLowerCase() })}`,
        token,
      ),
      this.get<{ data?: TpRow[] }>(
        `${API}/aviasales/v3/get_special_offers?${new URLSearchParams({ origin: code, currency: currency.toLowerCase(), locale: 'en' })}`,
        token,
      ),
    ]);
    const cheapest = await this.items(Object.values(directions?.data ?? {}), code, currency, ctx, {
      photos: true,
    });
    const deals = await this.items(offers?.data ?? [], code, currency, ctx, { deal: true });
    return {
      ...base,
      cheapest,
      deals,
      message: directions || offers ? null : 'Ideas are unavailable right now.',
    };
  }

  async budget(q: BudgetQueryDto, user: AuthUser | null | undefined): Promise<BudgetFlightsDto> {
    const currency = q.currency ?? 'EUR';
    const origin = await this.data.place(q.origin);
    const token = this.config.get<string>('TRAVELPAYOUTS_TOKEN');
    const base = { origin, currency, max: q.max };
    if (!token)
      return { ...base, items: [], message: 'Prices are not set up yet (TRAVELPAYOUTS_TOKEN).' };
    const code = origin?.cityCode ?? q.origin;
    const p = new URLSearchParams({
      origin: code,
      value_min: String(q.min ?? 0),
      value_max: String(q.max),
      currency: currency.toLowerCase(),
      one_way: 'true',
      limit: '50',
      locale: 'en',
    });
    const body = await this.get<{ data?: TpRow[] }>(
      `${API}/aviasales/v3/search_by_price_range?${p}`,
      token,
    );
    let rows = body?.data ?? [];
    if (q.month) rows = rows.filter((r) => r.departure_at?.startsWith(q.month!));
    const items = await this.items(
      rows,
      code,
      currency,
      { screen: 'inspire', userId: user?.id ?? null },
      {
        photos: true,
      },
    );
    return {
      ...base,
      items,
      message: body
        ? items.length
          ? null
          : 'Nothing under this budget right now.'
        : 'Unavailable right now.',
    };
  }

  // ── Origin ────────────────────────────────────────────────

  private async origin(
    asked: string | undefined,
    user: AuthUser | null | undefined,
    ip: string | undefined,
  ): Promise<{ origin: FlightPlaceDto | null; originSource: InspirationDto['originSource'] }> {
    if (asked) return { origin: await this.data.place(asked), originSource: 'query' };
    if (user) {
      const me = await this.users.findOne({
        where: { id: user.id },
        select: { id: true, homeAirportCode: true },
      });
      if (me?.homeAirportCode)
        return { origin: await this.data.place(me.homeAirportCode), originSource: 'home' };
    }
    const fromIp = await this.cityOfIp(ip);
    if (fromIp) return { origin: await this.data.place(fromIp), originSource: 'ip' };
    return { origin: null, originSource: 'none' };
  }

  /** Nearest city with an airport for a public IP (Travelpayouts whereami); never stored. */
  private async cityOfIp(ip?: string): Promise<string | null> {
    const addr = ip?.replace(/^::ffff:/, '');
    if (!addr || !isIP(addr) || isPrivate(addr)) return null;
    try {
      const res = await fetch(
        `${WHEREAMI_URL}?${new URLSearchParams({ locale: 'en', ip: addr })}`,
        {
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { iata?: string; accuracy?: string };
      // "default" means it doesn't know (it then answers London).
      return body.iata && body.accuracy !== 'default' ? body.iata : null;
    } catch (err) {
      this.logger.warn(`Nearest city lookup failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ── Cards ─────────────────────────────────────────────────

  private async items(
    rows: TpRow[],
    originCode: string,
    currency: string,
    ctx: LinkContext,
    opts: { photos?: boolean; deal?: boolean } = {},
  ): Promise<InspireItemDto[]> {
    const seen = new Set<string>();
    const picked = rows
      .map((r) => ({ r, price: r.price ?? r.value, dest: r.destination_code ?? r.destination }))
      .filter((x): x is { r: TpRow; price: number; dest: string } => x.price != null && !!x.dest)
      .sort((a, b) => a.price - b.price)
      // One card per destination (the cheapest), except deals: each is its own offer.
      .filter((x) => opts.deal || (!seen.has(x.dest) && !!seen.add(x.dest)))
      .slice(0, MAX_ITEMS);
    return Promise.all(
      picked.map(async ({ r, price, dest }, i): Promise<InspireItemDto> => {
        const [destination, airline] = await Promise.all([
          this.data.place(dest),
          this.data.airline(r.airline),
        ]);
        const photo = opts.photos && i < PHOTOS ? await this.photo(destination) : null;
        const departDate = r.departure_at?.slice(0, 10) ?? null;
        const returnDate = r.return_at?.slice(0, 10) ?? null;
        const url = r.link
          ? this.withMarker(`${AVIASALES}${r.link.startsWith('/') ? '' : '/'}${r.link}`)
          : this.searchUrl(originCode, dest, departDate, returnDate);
        return {
          destination,
          destinationCode: dest,
          price,
          currency,
          departDate,
          returnDate,
          airline: airline ? { ...airline, name: r.airline_title || airline.name } : null,
          flightNumber:
            r.flight_number != null && r.airline ? `${r.airline}${r.flight_number}` : null,
          transfers: r.transfers ?? null,
          photo,
          title: opts.deal ? r.title || r.mini_title || null : null,
          deal: !!opts.deal,
          bookingUrl: this.links.link(url, ctx, `${opts.deal ? 'deal' : 'dest'}-${dest}`),
        };
      }),
    );
  }

  private async photo(place: FlightPlaceDto | null): Promise<PlacePhotoDto | null> {
    const city = place?.cityName ?? place?.name;
    if (!city) return null;
    try {
      const [first] = await this.places.placePhotos(
        [city, place?.countryName].filter(Boolean).join(', '),
        1,
      );
      return first ?? null;
    } catch {
      return null; // photos are a bonus
    }
  }

  private searchUrl(origin: string, dest: string, depart: string | null, ret: string | null) {
    const today = new Date().toISOString().slice(0, 10);
    const p = new URLSearchParams({
      origin,
      destination: dest,
      depart_date: depart && depart >= today ? depart : today,
      adults: '1',
    });
    if (ret && depart && ret >= depart) p.set('return_date', ret);
    return this.withMarker(`${AVIASALES}/search?${p}`);
  }

  private withMarker(url: string): string {
    const marker = this.config.get<string>('TRAVELPAYOUTS_MARKER');
    if (!marker) return url;
    const u = new URL(url);
    u.searchParams.set('marker', marker);
    return u.toString();
  }

  /** GET with the token in the header, cached; null when it fails. */
  private async get<T>(url: string, token: string): Promise<T | null> {
    const key = `booking:inspire:${url}`;
    const cached = await this.cache.get<T>(key);
    if (cached) return cached;
    try {
      const res = await fetch(url, {
        headers: { 'X-Access-Token': token, 'Accept-Encoding': 'gzip, deflate' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as T & { success?: boolean; error?: string };
      if (body.success === false) throw new Error(body.error || 'success=false');
      await this.cache.set(key, body, TTL_MS);
      return body;
    } catch (err) {
      this.logger.warn(`Travelpayouts ${url.split('?')[0]} failed: ${(err as Error).message}`);
      return null;
    }
  }
}

/** Loopback, private, link-local and unique-local addresses: no city to find. */
const isPrivate = (ip: string) =>
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
  ip === '::1' ||
  /^(fc|fd|fe80)/i.test(ip);
