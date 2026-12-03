import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PlacePhotoDto } from '../places/dto';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const IATA = /^[A-Z]{3}$/;
/** A month (2026-12) or a day (2026-12-01). */
const DATE_OR_MONTH = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;

// ── Queries ─────────────────────────────────────────────────

export class FlightPlacesQueryDto {
  @ApiProperty({ example: 'lisb', description: 'City or airport name, or a code (2+ characters)' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  term: string;
}

export class FlightSearchQueryDto {
  @ApiProperty({ example: 'PAR', description: 'IATA city or airport code' })
  @Transform(upper)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin: string;

  @ApiProperty({ example: 'LIS', description: 'IATA city or airport code' })
  @Transform(upper)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination: string;

  @ApiProperty({ example: '2026-12-01', description: 'YYYY-MM-DD, or YYYY-MM for the whole month' })
  @Matches(DATE_OR_MONTH, { message: 'departDate must be YYYY-MM-DD or YYYY-MM' })
  departDate: string;

  @ApiPropertyOptional({ example: '2026-12-08', description: 'Leave out for one-way' })
  @IsOptional()
  @Matches(DATE_OR_MONTH, { message: 'returnDate must be YYYY-MM-DD or YYYY-MM' })
  returnDate?: string;

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9)
  adults?: number;

  @ApiPropertyOptional({
    example: 123,
    description: 'Trip whose booking panel this is (signed-in members only): partner links say so',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tripId?: number;
}

export class FlightPricesQueryDto extends FlightSearchQueryDto {
  @ApiPropertyOptional({ example: 'EUR', default: 'EUR' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code like EUR' })
  currency?: string;

  @ApiPropertyOptional({ example: 10, default: 10, maximum: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}

export class EsimQueryDto {
  @ApiPropertyOptional({ example: 'PT', description: 'Country code (PT) or name (Portugal)' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  country?: string;
}

/** GET /booking/flights/calendar: cheapest price per day of a month. */
export class FlightCalendarQueryDto {
  @ApiProperty({ example: 'LIS' })
  @Transform(upper)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin: string;

  @ApiProperty({ example: 'PAR' })
  @Transform(upper)
  @Matches(IATA, { message: 'destination must be a 3-letter IATA code' })
  destination: string;

  @ApiProperty({ example: '2027-01', description: 'YYYY-MM' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be YYYY-MM' })
  month: string;

  @ApiPropertyOptional({
    example: 7,
    description:
      'Trip length for round trips: each day gets a return date this many days later and a link ' +
      'to that round-trip search. Prices stay one-way (cached data has no fixed-length round trips).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  tripDays?: number;

  @ApiPropertyOptional({ example: 1, default: 1, description: 'For the links' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9)
  adults?: number;

  @ApiPropertyOptional({ example: 'EUR', default: 'EUR' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code like EUR' })
  currency?: string;

  @ApiPropertyOptional({ example: 123, description: 'Trip whose booking panel this is' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tripId?: number;
}

/** GET /booking/go: a signed partner link (made by the API, not by hand). */
export class PartnerGoQueryDto {
  @ApiProperty({ description: 'Partner URL (https, allowlisted hosts only)' })
  @IsString()
  @MaxLength(2000)
  to: string;

  @ApiProperty({
    enum: ['booking', 'travel', 'calendar', 'inspire', 'app'],
    description: 'Screen the link was on',
  })
  @IsIn(['booking', 'travel', 'calendar', 'inspire', 'app'])
  s: string;

  @ApiPropertyOptional({ description: 'Trip id' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  t?: number;

  @ApiPropertyOptional({ description: 'User id' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  u?: number;

  @ApiPropertyOptional({ description: 'What was clicked (flight, eSIM plan, card)' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_.:-]{1,120}$/)
  o?: string;

  @ApiProperty({ description: 'Signature' })
  @Matches(/^[A-Za-z0-9_-]{22}$/)
  sig: string;
}

// ── Responses ───────────────────────────────────────────────

export class ProviderDto {
  @ApiProperty({ example: 'Aviasales / Travelpayouts' }) name: string;
  @ApiProperty() logoUrl: string;
}

/** A city or airport from the Travelpayouts reference data. */
export class FlightPlaceDto {
  @ApiProperty({ example: 'LIS' }) code: string;
  @ApiProperty({ enum: ['city', 'airport'] }) type: 'city' | 'airport';
  @ApiProperty({ example: 'Lisbon' }) name: string;
  @ApiPropertyOptional({ nullable: true, example: 'LIS', description: 'For airports: their city' })
  cityCode: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Lisbon' }) cityName: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'PT' }) countryCode: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Portugal' }) countryName: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Humberto Delgado Airport' })
  airportName: string | null;
  @ApiPropertyOptional({ nullable: true }) latitude: number | null;
  @ApiPropertyOptional({ nullable: true }) longitude: number | null;
}

export class AirlineDto {
  @ApiProperty({ example: 'TP' }) code: string;
  @ApiProperty({ example: 'TAP Air Portugal' }) name: string;
  @ApiProperty({ example: 'https://pics.avs.io/200/200/TP.png' }) logoUrl: string;
}

/** A change of planes on the way. */
export class LayoverDto {
  @ApiProperty({ example: 'MAD' }) airport: string;
  @ApiPropertyOptional({ nullable: true, example: 'Madrid' }) cityName: string | null;
  @ApiPropertyOptional({ nullable: true, example: 130 }) durationMinutes: number | null;
  @ApiProperty({ description: 'The wait is overnight' }) overnight: boolean;
  @ApiProperty({ description: 'A transit visa may be needed here' }) visaRequired: boolean;
}

export class FlightOfferDto {
  @ApiProperty({ example: 89 }) price: number;
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiPropertyOptional({ type: AirlineDto, nullable: true }) airline: AirlineDto | null;
  @ApiPropertyOptional({ nullable: true, example: 'TP439' }) flightNumber: string | null;
  @ApiProperty({ example: '2026-12-01T07:05:00+01:00' }) departureAt: string;
  @ApiPropertyOptional({ nullable: true }) returnAt: string | null;
  @ApiProperty({ example: '2026-12-01' }) departureDate: string;
  @ApiPropertyOptional({ nullable: true }) returnDate: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'ORY' }) originAirport: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'LIS' }) destinationAirport: string | null;
  @ApiProperty({ example: 0, description: 'Stops on the way out' }) stops: number;
  @ApiPropertyOptional({ nullable: true }) returnStops: number | null;
  @ApiPropertyOptional({ nullable: true, example: 155, description: 'Outbound flight time' })
  durationMinutes: number | null;
  @ApiPropertyOptional({ nullable: true }) returnDurationMinutes: number | null;
  @ApiPropertyOptional({
    nullable: true,
    example: 305,
    description: 'Outbound + return flight time',
  })
  totalDurationMinutes: number | null;
  @ApiPropertyOptional({ nullable: true, example: 'Humberto Delgado Airport' }) originAirportName:
    string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Lisbon' }) originCityName: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Beauvais-Tille' }) destinationAirportName:
    string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Paris' }) destinationCityName: string | null;
  @ApiPropertyOptional({
    nullable: true,
    example: 'Wingie',
    description: 'Agency or airline site selling this fare',
  })
  agency: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Arrival of the outbound flight (local time)',
  })
  arrivalAt: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Arrival of the return flight (local time)' })
  returnArrivalAt: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Boeing 737-800' }) aircraft: string | null;
  @ApiPropertyOptional({
    type: AirlineDto,
    nullable: true,
    description: 'Airline flying the plane, when not the one selling the flight',
  })
  operatingAirline: AirlineDto | null;
  @ApiProperty({ type: [LayoverDto], description: 'Changes on the way out' })
  layovers: LayoverDto[];
  @ApiProperty({ type: [LayoverDto], description: 'Changes on the way back' })
  returnLayovers: LayoverDto[];
  @ApiPropertyOptional({ nullable: true, description: 'Checked bag included (null: unknown)' })
  baggageIncluded: boolean | null;
  @ApiPropertyOptional({ nullable: true, example: 54, description: '% cheaper than usual' })
  discountPercent: number | null;
  @ApiProperty({ description: 'Partner page for this offer' }) bookingUrl: string;
  @ApiProperty({ example: 'View flight' }) ctaLabel: string;
}

export class FlightRouteDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) origin: FlightPlaceDto | null;
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) destination: FlightPlaceDto | null;
  @ApiProperty() originCode: string;
  @ApiProperty() destinationCode: string;
  @ApiProperty() departDate: string;
  @ApiPropertyOptional({ nullable: true }) returnDate: string | null;
  @ApiProperty() adults: number;
}

export class FlightSearchLinkDto {
  @ApiProperty({ type: ProviderDto }) provider: ProviderDto;
  @ApiProperty({ type: FlightRouteDto }) route: FlightRouteDto;
  @ApiProperty({ example: 'Flights from Paris to Lisbon' }) title: string;
  @ApiProperty() description: string;
  @ApiProperty({ example: 'Search flights' }) ctaLabel: string;
  @ApiProperty() url: string;
}

export class FlightPricesDto {
  @ApiProperty({ type: ProviderDto }) provider: ProviderDto;
  @ApiProperty({ type: FlightRouteDto }) route: FlightRouteDto;
  @ApiProperty({ type: [PlacePhotoDto], description: 'Destination photos (Google, via our proxy)' })
  destinationPhotos: PlacePhotoDto[];
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiProperty({ description: 'False when live prices are not configured or unavailable' })
  pricesAvailable: boolean;
  @ApiPropertyOptional({ nullable: true }) message: string | null;
  @ApiProperty({
    enum: ['exact', 'month'],
    description: 'month: nothing cached for the exact dates, so these are the cheapest that month',
  })
  datesMatched: 'exact' | 'month';
  @ApiProperty({ type: [FlightOfferDto], description: 'Cheapest first' }) offers: FlightOfferDto[];
  @ApiProperty({ description: 'Search page for these dates, also when there are no offers' })
  searchUrl: string;
}

export class CountryDto {
  @ApiProperty({ example: 'PT' }) code: string;
  @ApiProperty({ example: 'Portugal' }) name: string;
  @ApiProperty({ example: '🇵🇹' }) flagEmoji: string;
  @ApiProperty({ example: 'https://flagcdn.com/w160/pt.png' }) flagUrl: string;
}

export class EsimOfferDto {
  @ApiProperty({ example: 'Airalo' }) provider: string;
  @ApiProperty() providerLogo: string;
  @ApiProperty() title: string;
  @ApiProperty() description: string;
  @ApiProperty({ type: [String] }) highlights: string[];
  @ApiProperty() ctaLabel: string;
  @ApiProperty() url: string;
}

// ── eSIM plans ──────────────────────────────────────────────

export class EsimPlanDto {
  @ApiPropertyOptional({ nullable: true, description: 'Id of an admin-listed plan' }) id:
    number | null;
  @ApiProperty({ example: 'Airalo' }) provider: string;
  @ApiPropertyOptional({ nullable: true }) providerLogo: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'MEO', description: 'Mobile network' })
  network: string | null;
  @ApiProperty({ example: 'Portugal 5 GB' }) title: string;
  @ApiPropertyOptional({ nullable: true, example: 5120 }) dataMb: number | null;
  @ApiProperty() isUnlimited: boolean;
  @ApiPropertyOptional({ nullable: true, example: '5 GB' }) dataLabel: string | null;
  @ApiProperty({ example: 30 }) validityDays: number;
  @ApiProperty({ example: 11.5 }) price: number;
  @ApiProperty({ example: 'USD' }) currency: string;
  @ApiProperty() url: string;
  @ApiPropertyOptional({ nullable: true }) notes: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Mobile networks and speeds, e.g. [{ name: "Orange", speeds: ["4G", "5G"] }]',
  })
  networks: { name: string; speeds: string[] }[] | null;
  @ApiPropertyOptional({ nullable: true, description: 'Included call minutes (null: data only)' })
  voiceMinutes: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Included text messages (null: data only)' })
  smsCount: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Can be topped up after purchase' })
  rechargeable: boolean | null;
  @ApiPropertyOptional({
    nullable: true,
    example: 'The validity period starts when the eSIM connects.',
  })
  activationPolicy: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: [String],
    description: 'Extra facts from the provider',
  })
  info: string[] | null;
  @ApiProperty({
    enum: ['airalo_api', 'manual'],
    description: 'airalo_api: live from the partner; manual: listed by GoCity admins',
  })
  source: 'airalo_api' | 'manual';
  @ApiProperty({ description: 'When the price was fetched (live) or last updated (manual)' })
  checkedAt: string;
}

export class CreateEsimPlanDto {
  @ApiProperty({ example: 'PT' })
  @Transform(upper)
  @Matches(/^[A-Z]{2}$/, { message: 'countryCode must be a 2-letter ISO code' })
  countryCode: string;

  @ApiProperty({ example: 'Airalo' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  provider: string;

  @ApiProperty({ example: 'Portugal 5 GB' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title: string;

  @ApiPropertyOptional({ example: 5120, description: 'Data in MB (leave out when unlimited)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  dataMb?: number | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isUnlimited?: boolean;

  @ApiProperty({ example: 30 })
  @IsInt()
  @Min(1)
  @Max(365)
  validityDays: number;

  @ApiProperty({ example: 11.5 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;

  @ApiProperty({ example: 'USD' })
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency: string;

  @ApiProperty({ example: 'https://www.airalo.com/portugal-esim' })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  url: string;

  @ApiPropertyOptional({ example: 'Data only · 5G where available' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateEsimPlanDto extends PartialType(CreateEsimPlanDto) {}

export class EsimPlansQueryDto {
  @ApiPropertyOptional({ example: 'PT' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{2}$/, { message: 'country must be a 2-letter ISO code' })
  country?: string;
}

export class EsimListDto {
  @ApiPropertyOptional({ type: CountryDto, nullable: true }) country: CountryDto | null;
  @ApiProperty({ type: [PlacePhotoDto] }) photos: PlacePhotoDto[];
  @ApiProperty({ type: [EsimPlanDto], description: 'Plans for this country, cheapest first' })
  plans: EsimPlanDto[];
  @ApiProperty({
    enum: ['airalo_api', 'manual', 'none'],
    description: 'Where the plans come from; none: no plans for this country yet',
  })
  plansSource: 'airalo_api' | 'manual' | 'none';
  @ApiPropertyOptional({ nullable: true }) message: string | null;
  @ApiProperty({ type: [EsimOfferDto], description: 'Partner pages for this country' })
  items: EsimOfferDto[];
}

// ── Trips ───────────────────────────────────────────────────

export class TravellerDto {
  @ApiProperty() userId: number;
  @ApiProperty() firstName: string;
  @ApiProperty() lastName: string;
  @ApiPropertyOptional({ nullable: true }) avatarUrl: string | null;
  @ApiProperty() isMe: boolean;
  @ApiPropertyOptional({ nullable: true, example: 'PAR' }) homeAirportCode: string | null;
}

export class TravellerFlightsDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) origin: FlightPlaceDto | null;
  @ApiProperty({ example: 'PAR' }) originCode: string;
  @ApiProperty({ type: [TravellerDto], description: 'Members flying from this airport' })
  travellers: TravellerDto[];
  @ApiProperty() pricesAvailable: boolean;
  @ApiPropertyOptional({ nullable: true }) message: string | null;
  @ApiProperty({ enum: ['exact', 'month'] }) datesMatched: 'exact' | 'month';
  @ApiProperty({ type: [FlightOfferDto], description: 'Cheapest 3 for this group' })
  offers: FlightOfferDto[];
  @ApiProperty() searchUrl: string;
}

export class TripFlightsDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) destination: FlightPlaceDto | null;
  @ApiProperty() departDate: string;
  @ApiProperty() returnDate: string;
  @ApiProperty() currency: string;
  @ApiProperty({ type: [TravellerFlightsDto], description: 'One group per home airport' })
  groups: TravellerFlightsDto[];
  @ApiProperty({ type: [TravellerDto], description: 'Members with no home airport yet' })
  withoutAirport: TravellerDto[];
  @ApiProperty({ type: [TravellerDto], description: 'Members who live at the destination' })
  atDestination: TravellerDto[];
}

export class TripFlightsQueryDto {
  @ApiPropertyOptional({ example: 'EUR', default: 'EUR' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code like EUR' })
  currency?: string;

  @ApiPropertyOptional({ description: 'For a trip that is only shared by link' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  shareCode?: string;
}

export class TripBookingDto {
  @ApiProperty() tripId: number;
  @ApiProperty() tripName: string;
  @ApiPropertyOptional({
    type: FlightPlaceDto,
    nullable: true,
    description: 'Matched from the trip city',
  })
  destination: FlightPlaceDto | null;
  @ApiProperty({ example: '2026-12-01' }) departDate: string;
  @ApiProperty({ example: '2026-12-03' }) returnDate: string;
  @ApiProperty({ example: 2 }) adults: number;
  @ApiPropertyOptional({ type: CountryDto, nullable: true }) country: CountryDto | null;
  @ApiProperty({ type: [PlacePhotoDto] }) photos: PlacePhotoDto[];
  @ApiProperty({ type: EsimListDto }) esims: EsimListDto;
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true, description: 'Your home airport' })
  myHomeAirport: FlightPlaceDto | null;
}

// ── Price calendar ──

export class CalendarDayDto {
  @ApiProperty({ example: '2027-01-12' }) date: string;
  @ApiProperty({ example: 28, description: 'One-way, per traveller, found recently (cached)' })
  price: number;
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiPropertyOptional({ type: AirlineDto, nullable: true }) airline: AirlineDto | null;
  @ApiPropertyOptional({ nullable: true, example: 'FR1083' }) flightNumber: string | null;
  @ApiPropertyOptional({ nullable: true, example: 0, description: 'Stops on the way out' })
  transfers: number | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-01-19' }) returnDate: string | null;
  @ApiProperty({ description: 'One of the cheapest days of the month' }) cheapest: boolean;
  @ApiProperty({ description: 'Partner page for this day (tracked link)' }) bookingUrl: string;
}

export class FlightCalendarDto {
  @ApiProperty({ example: 'LIS' }) originCode: string;
  @ApiProperty({ example: 'PAR' }) destinationCode: string;
  @ApiProperty({ example: '2027-01' }) month: string;
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiPropertyOptional({ nullable: true, example: 7, description: 'null: one-way' })
  tripDays: number | null;
  @ApiProperty({ description: 'False when prices are not configured or unavailable' })
  pricesAvailable: boolean;
  @ApiPropertyOptional({ nullable: true }) message: string | null;
  @ApiProperty({ type: [CalendarDayDto], description: 'Days with a price (from today), by date' })
  days: CalendarDayDto[];
  @ApiPropertyOptional({ nullable: true }) cheapestPrice: number | null;
}

// ── Inspiration ("Where can I go?") ──

export class InspirationQueryDto {
  @ApiPropertyOptional({
    example: 'LIS',
    description: 'Leave out: your home airport, else the nearest city to your IP address',
  })
  @IsOptional()
  @Transform(upper)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin?: string;

  @ApiPropertyOptional({ example: 'EUR', default: 'EUR' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code like EUR' })
  currency?: string;
}

export class BudgetQueryDto {
  @ApiProperty({ example: 'LIS' })
  @Transform(upper)
  @Matches(IATA, { message: 'origin must be a 3-letter IATA code' })
  origin: string;

  @ApiProperty({ example: 100, description: 'Most you want to pay (one-way, per traveller)' })
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(5000)
  max: number;

  @ApiPropertyOptional({ example: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5000)
  min?: number;

  @ApiPropertyOptional({ example: '2027-01', description: 'Only flights leaving that month' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be YYYY-MM' })
  month?: string;

  @ApiPropertyOptional({ example: 'EUR', default: 'EUR' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code like EUR' })
  currency?: string;
}

export class InspireItemDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) destination: FlightPlaceDto | null;
  @ApiProperty({ example: 'PAR' }) destinationCode: string;
  @ApiProperty({ example: 29, description: 'Found recently (cached), per traveller' })
  price: number;
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiPropertyOptional({ nullable: true, example: '2027-01-12' }) departDate: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'null: one-way' }) returnDate: string | null;
  @ApiPropertyOptional({ type: AirlineDto, nullable: true }) airline: AirlineDto | null;
  @ApiPropertyOptional({ nullable: true, example: 'FR1083' }) flightNumber: string | null;
  @ApiPropertyOptional({ nullable: true, example: 0 }) transfers: number | null;
  @ApiPropertyOptional({ type: PlacePhotoDto, nullable: true }) photo: PlacePhotoDto | null;
  @ApiPropertyOptional({ nullable: true, description: 'Deal title from the airline' })
  title: string | null;
  @ApiProperty({ description: 'An airline special offer' }) deal: boolean;
  @ApiProperty({ description: 'Partner page (tracked link)' }) bookingUrl: string;
}

export class InspirationDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) origin: FlightPlaceDto | null;
  @ApiProperty({
    enum: ['query', 'home', 'ip', 'none'],
    description: 'Where the origin came from: asked for, home airport, IP address, or unknown',
  })
  originSource: 'query' | 'home' | 'ip' | 'none';
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiProperty({ type: [InspireItemDto], description: 'Cheapest destinations, cheapest first' })
  cheapest: InspireItemDto[];
  @ApiProperty({ type: [InspireItemDto], description: 'Airline special offers' })
  deals: InspireItemDto[];
  @ApiPropertyOptional({ nullable: true }) message: string | null;
}

export class BudgetFlightsDto {
  @ApiPropertyOptional({ type: FlightPlaceDto, nullable: true }) origin: FlightPlaceDto | null;
  @ApiProperty({ example: 'EUR' }) currency: string;
  @ApiProperty({ example: 100 }) max: number;
  @ApiProperty({ type: [InspireItemDto], description: 'One-way flights under the budget' })
  items: InspireItemDto[];
  @ApiPropertyOptional({ nullable: true }) message: string | null;
}

// ── Aviasales app ──

export class AppLinkDto {
  @ApiProperty({ description: 'False when no app link is configured: hide the banner' })
  available: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'Page with all the apps (tracked link)' })
  url: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'App Store (tracked link)' })
  iosUrl: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Google Play (tracked link)' })
  androidUrl: string | null;
}
