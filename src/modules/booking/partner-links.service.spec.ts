import { BadRequestException } from '@nestjs/common';
import { PartnerLinksService } from './partner-links.service';

describe('PartnerLinksService', () => {
  const env: Record<string, string> = {
    JWT_SECRET: 'x'.repeat(40),
    API_PUBLIC_URL: 'https://api.gocity.test',
    'app.apiPrefix': 'api',
  };
  const clicks = { insert: jest.fn(async () => undefined) };
  const service = new PartnerLinksService({ get: (k: string) => env[k] } as never, clicks as never);
  const ctx = { screen: 'booking' as const, tripId: 123, userId: 45 };
  const query = (link: string) => {
    const p = new URL(link).searchParams;
    return {
      to: p.get('to')!,
      s: p.get('s')!,
      t: p.has('t') ? Number(p.get('t')) : undefined,
      u: p.has('u') ? Number(p.get('u')) : undefined,
      o: p.get('o') ?? undefined,
      sig: p.get('sig')!,
    };
  };

  beforeEach(() => jest.clearAllMocks());

  it('names screen, trip and user in the sub_id', () => {
    expect(service.subId(ctx)).toBe('booking_t123_u45');
    expect(service.subId({ screen: 'travel' })).toBe('travel');
    expect(service.subId({ screen: 'travel', userId: 7 })).toBe('travel_u7');
  });

  it('adds the sub_id to the Aviasales marker and to tp.media links', () => {
    expect(
      service.withSubId(
        'https://www.aviasales.com/search?origin=LIS&marker=12345',
        'booking_t1_u2',
      ),
    ).toBe('https://www.aviasales.com/search?origin=LIS&marker=12345.booking_t1_u2');
    // An old sub_id is replaced, not stacked.
    expect(service.withSubId('https://www.aviasales.com/?marker=12345.old', 'new')).toContain(
      'marker=12345.new',
    );
    expect(service.withSubId('https://tp.media/r?marker=12345&p=1', 's1')).toContain('sub_id=s1');
    // No marker configured: nothing to attach it to.
    expect(service.withSubId('https://www.aviasales.com/search?origin=LIS', 's1')).not.toContain(
      'marker',
    );
  });

  it('makes a signed /booking/go link that logs the click and redirects', async () => {
    const link = service.link(
      'https://www.aviasales.com/search?marker=12345',
      ctx,
      'TP439 2027-01-15',
    );
    expect(link.startsWith('https://api.gocity.test/api/v1/booking/go?')).toBe(true);
    const q = query(link);
    expect(q.to).toBe('https://www.aviasales.com/search?marker=12345.booking_t123_u45');
    expect(q.o).toBe('TP439-2027-01-15');
    await expect(service.go(q)).resolves.toBe(q.to);
    expect(clicks.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 45,
        tripId: 123,
        screen: 'booking',
        partner: 'aviasales',
        subId: 'booking_t123_u45',
      }),
    );
  });

  it('allows the Aviasales app page and the app stores, with the sub_id on the app page marker', () => {
    expect(service.partnerOf('https://aviasales.app/?marker=12345')).toBe('aviasales');
    expect(service.withSubId('https://aviasales.app/?marker=12345', 'app_u7')).toContain(
      'marker=12345.app_u7',
    );
    expect(service.partnerOf('https://apps.apple.com/app/aviasales/id123')).toBe('appstore');
    expect(service.partnerOf('https://play.google.com/store/apps/details?id=ru.aviasales')).toBe(
      'googleplay',
    );
    expect(service.partnerOf('https://apple.com.evil.example/')).toBeNull();
  });

  it('refuses hosts outside the allowlist and changed links', async () => {
    const q = query(service.link('https://www.airalo.com/portugal-esim', ctx));
    await expect(service.go({ ...q, to: 'https://evil.example/' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.go({ ...q, to: 'https://airalo.com.evil.example/' })).rejects.toThrow();
    await expect(service.go({ ...q, to: 'http://www.airalo.com/portugal-esim' })).rejects.toThrow();
    await expect(service.go({ ...q, u: 46 })).rejects.toThrow('not valid');
    expect(clicks.insert).not.toHaveBeenCalled();
    // Not a partner: left as it is, never wrapped.
    expect(service.link('https://example.com/plan', ctx)).toBe('https://example.com/plan');
  });

  it('still redirects when the click cannot be logged', async () => {
    clicks.insert.mockRejectedValueOnce(new Error('db down'));
    const q = query(service.link('https://esim.holafly.com/esim-portugal/', ctx));
    await expect(service.go(q)).resolves.toBe('https://esim.holafly.com/esim-portugal/');
  });
});
