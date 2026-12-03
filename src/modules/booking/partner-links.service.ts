import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, timingSafeEqual } from 'crypto';
import { Repository } from 'typeorm';
import { EsimListDto, FlightOfferDto } from './dto';
import { PartnerClick } from './entities/partner-click.entity';

/**
 * booking: a trip's booking panel; travel: the standalone travel bookings page;
 * calendar: the price calendar (on either of them); inspire: "Where can I go?" ideas;
 * app: the "Get the Aviasales app" banner.
 */
export type LinkScreen = 'booking' | 'travel' | 'calendar' | 'inspire' | 'app';
export const LINK_SCREENS: LinkScreen[] = ['booking', 'travel', 'calendar', 'inspire', 'app'];

/** Who clicks where. Ids only, never names or emails. */
export interface LinkContext {
  screen: LinkScreen;
  tripId?: number | null;
  userId?: number | null;
}

/** Partner hosts we redirect to (the host itself or any subdomain). Anything else is refused. */
const PARTNER_HOSTS: Record<string, string> = {
  'aviasales.com': 'aviasales',
  'aviasales.ru': 'aviasales',
  'aviasales.app': 'aviasales', // the app landing page
  'jetradar.com': 'aviasales',
  'airalo.com': 'airalo',
  'holafly.com': 'holafly',
  'tp.media': 'travelpayouts',
  'tp.st': 'travelpayouts',
  'travelpayouts.com': 'travelpayouts',
  // App store pages, only for the Aviasales app links from the Travelpayouts dashboard.
  'apps.apple.com': 'appstore',
  'play.google.com': 'googleplay',
};
/** Partners whose links carry the Travelpayouts marker as `marker=<marker>.<sub_id>`. */
const MARKER_PARTNERS = new Set(['aviasales']);
/** Travelpayouts short/partner links (tp.media/r?…) take the sub_id as its own parameter. */
const SUB_ID_PARAM_PARTNERS = new Set(['travelpayouts']);
/** Travelpayouts publishes no limit; keep it short and to letters, digits and underscores. */
const SUB_ID_MAX = 50;

export interface GoQuery {
  to: string;
  s: string;
  t?: number;
  u?: number;
  o?: string;
  sig: string;
}

/**
 * Partner links that say where the click came from: the Travelpayouts sub_id
 * (screen + trip + user, e.g. booking_t123_u45) is added to the partner URL, and the link
 * goes through GET /booking/go, which logs the click and then redirects to the partner.
 */
@Injectable()
export class PartnerLinksService {
  private readonly logger = new Logger(PartnerLinksService.name);
  private readonly key: Buffer;
  private readonly goUrl: string;

  constructor(
    config: ConfigService,
    @InjectRepository(PartnerClick) private readonly clicks: Repository<PartnerClick>,
  ) {
    // A key of its own, derived from the JWT secret (a link signature is not a token).
    this.key = createHmac('sha256', config.get<string>('JWT_SECRET') ?? '')
      .update('gocity:partner-links')
      .digest();
    const origin = (
      config.get<string>('API_PUBLIC_URL') ||
      `http://localhost:${config.get<string>('PORT') ?? 3000}`
    ).replace(/\/+$/, '');
    const prefix = (config.get<string>('app.apiPrefix') ?? 'api').replace(/^\/+|\/+$/g, '');
    this.goUrl = `${origin}/${prefix}/v1/booking/go`;
  }

  /** "booking_t123_u45"; the parts that are unknown are left out ("travel" for a guest). */
  subId(ctx: LinkContext): string {
    return [ctx.screen, ctx.tripId ? `t${ctx.tripId}` : null, ctx.userId ? `u${ctx.userId}` : null]
      .filter(Boolean)
      .join('_')
      .replace(/[^A-Za-z0-9_]/g, '')
      .slice(0, SUB_ID_MAX);
  }

  /** The partner for a URL, or null when its host is not on the allowlist (or not https). */
  partnerOf(url: string): string | null {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    for (const [domain, partner] of Object.entries(PARTNER_HOSTS)) {
      if (host === domain || host.endsWith(`.${domain}`)) return partner;
    }
    return null;
  }

  /** The partner URL with the sub_id in it (marker.sub_id for Aviasales, sub_id= for tp.media). */
  withSubId(url: string, subId: string): string {
    const partner = this.partnerOf(url);
    if (!partner) return url;
    const u = new URL(url);
    if (MARKER_PARTNERS.has(partner)) {
      const marker = u.searchParams.get('marker')?.split('.')[0];
      if (marker) u.searchParams.set('marker', `${marker}.${subId}`);
    } else if (SUB_ID_PARAM_PARTNERS.has(partner)) {
      u.searchParams.set('sub_id', subId);
    }
    return u.toString();
  }

  /**
   * The tracked link for a partner URL: GET /booking/go?…, signed so its ids can't be changed.
   * URLs outside the allowlist are returned as they are (not tracked, and never redirected to).
   */
  link(url: string, ctx: LinkContext, offer?: string | null): string {
    if (!this.partnerOf(url)) return url;
    const to = this.withSubId(url, this.subId(ctx));
    const o = offer ? cleanOffer(offer) : undefined;
    const q: GoQuery = {
      to,
      s: ctx.screen,
      ...(ctx.tripId ? { t: ctx.tripId } : {}),
      ...(ctx.userId ? { u: ctx.userId } : {}),
      ...(o ? { o } : {}),
      sig: '',
    };
    q.sig = this.sign(q);
    const p = new URLSearchParams(
      Object.entries(q).map(([k, v]) => [k, String(v)] as [string, string]),
    );
    return `${this.goUrl}?${p}`;
  }

  // ── Tracking whole responses (copies: the inputs may be cached) ─────────

  offers(offers: FlightOfferDto[], ctx: LinkContext): FlightOfferDto[] {
    return offers.map((o) => ({
      ...o,
      bookingUrl: this.link(
        o.bookingUrl,
        ctx,
        o.flightNumber ? `${o.flightNumber}-${o.departureDate}` : `flight-${o.departureDate}`,
      ),
    }));
  }

  esims(list: EsimListDto, ctx: LinkContext): EsimListDto {
    return {
      ...list,
      plans: list.plans.map((p) => ({
        ...p,
        url: this.link(p.url, ctx, `esim-${p.provider}-${p.id ?? p.title}`),
      })),
      items: list.items.map((i) => ({
        ...i,
        url: this.link(i.url, ctx, `esim-${i.provider}-card`),
      })),
    };
  }

  // ── Redirect ───────────────────────────────────────────────

  /** Checks a /booking/go request, logs the click and returns where to redirect. */
  async go(q: GoQuery): Promise<string> {
    const partner = this.partnerOf(q.to);
    if (!partner) throw new BadRequestException('This link does not go to a GoCity partner.');
    if (!this.verify(q)) throw new BadRequestException('This partner link is not valid.');
    const screen = q.s as LinkScreen;
    const subId = this.subId({ screen, tripId: q.t, userId: q.u });
    try {
      await this.clicks.insert({
        userId: q.u ?? null,
        tripId: q.t ?? null,
        screen,
        partner,
        offer: q.o ?? null,
        subId,
        targetUrl: q.to,
      });
    } catch (err) {
      // Losing one click log is better than a broken partner link.
      this.logger.warn(`Partner click not logged: ${(err as Error).message}`);
    }
    return q.to;
  }

  private sign(q: GoQuery): string {
    const data = [q.to, q.s, q.t ?? '', q.u ?? '', q.o ?? ''].join('\n');
    return createHmac('sha256', this.key).update(data).digest('base64url').slice(0, 22);
  }

  private verify(q: GoQuery): boolean {
    const expected = Buffer.from(this.sign(q));
    const given = Buffer.from(q.sig ?? '');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}

const cleanOffer = (offer: string) =>
  offer
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_.:-]/g, '')
    .slice(0, 120);
