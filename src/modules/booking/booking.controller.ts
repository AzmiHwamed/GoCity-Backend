import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiBearerAuth,
  ApiFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ResponseTitle } from '../../common/response/api-response';
import { CurrentUser, Public, Roles } from '../auth/decorators';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { UserRole } from '../users/entities/user.entity';
import { EsimPlan } from './entities/esim-plan.entity';
import { AuthUser } from '../auth/interfaces/auth-user.interface';
import { BookingService } from './booking.service';
import { InspirationService } from './inspiration.service';
import { PartnerLinksService } from './partner-links.service';
import {
  AppLinkDto,
  CreateEsimPlanDto,
  EsimListDto,
  EsimPlansQueryDto,
  BudgetFlightsDto,
  BudgetQueryDto,
  EsimQueryDto,
  FlightCalendarDto,
  FlightCalendarQueryDto,
  FlightPlaceDto,
  FlightPlacesQueryDto,
  FlightPricesDto,
  FlightPricesQueryDto,
  FlightSearchLinkDto,
  FlightSearchQueryDto,
  InspirationDto,
  InspirationQueryDto,
  PartnerGoQueryDto,
  TripBookingDto,
  TripFlightsDto,
  TripFlightsQueryDto,
  UpdateEsimPlanDto,
} from './dto';

@ApiTags('Booking')
@Controller('booking')
export class BookingController {
  constructor(
    private readonly booking: BookingService,
    private readonly links: PartnerLinksService,
    private readonly inspire: InspirationService,
  ) {}

  @Public()
  @Get('flights/places')
  @ApiOperation({ summary: 'Find a city or airport code ("lisb" → Lisbon, LIS)' })
  @ApiOkResponse({ type: [FlightPlaceDto] })
  @ResponseTitle('Places found')
  places(@Query() q: FlightPlacesQueryDto): Promise<FlightPlaceDto[]> {
    return this.booking.searchPlaces(q.term);
  }

  @Public()
  @Get('flights/prices')
  @ApiOperation({
    summary: 'Flight prices for a route, cheapest first',
    description:
      'Offers include airline name and logo, flight number, times, stops and flight time, plus city ' +
      'and airport names and destination photos. Without TRAVELPAYOUTS_TOKEN (or when the partner ' +
      'is down) offers is empty, pricesAvailable is false and searchUrl still works.',
  })
  @ApiOkResponse({ type: FlightPricesDto })
  @ResponseTitle('Flight prices fetched')
  @UseGuards(OptionalJwtAuthGuard)
  prices(
    @Query() q: FlightPricesQueryDto,
    @CurrentUser() user?: AuthUser | null,
  ): Promise<FlightPricesDto> {
    return this.booking.prices(q, user);
  }

  @Public()
  @Get('flights/calendar')
  @ApiOperation({
    summary: 'Price calendar: cheapest price per departure day of a month',
    description:
      'Prices are fares travellers found recently (cached), so approximate. Days before today ' +
      'and days without a price are left out. With tripDays: round trips of that many days. ' +
      'Each day has a tracked partner link (screen "calendar").',
  })
  @ApiOkResponse({ type: FlightCalendarDto })
  @ResponseTitle('Price calendar fetched')
  @UseGuards(OptionalJwtAuthGuard)
  calendar(
    @Query() q: FlightCalendarQueryDto,
    @CurrentUser() user?: AuthUser | null,
  ): Promise<FlightCalendarDto> {
    return this.booking.calendar(q, user);
  }

  @Public()
  @Get('app-link')
  @ApiOperation({
    summary: 'Links to get the Aviasales app (tracked)',
    description:
      'Partner links from the Travelpayouts dashboard (AVIASALES_APP_LINK, _IOS_LINK, ' +
      '_ANDROID_LINK) through /booking/go, screen "app". available=false: none configured.',
  })
  @ApiOkResponse({ type: AppLinkDto })
  @ResponseTitle('App links fetched')
  @UseGuards(OptionalJwtAuthGuard)
  appLink(@CurrentUser() user?: AuthUser | null): AppLinkDto {
    return this.booking.appLink(user);
  }

  @Public()
  @Get('inspiration')
  @ApiOperation({
    summary: 'Where can I go? Cheapest destinations and airline deals from an origin',
    description:
      'Origin: the one asked for, else your home airport, else the nearest city to the IP ' +
      'address of the request (looked up, never stored; private and local addresses are ' +
      'skipped, so originSource is "none"). Fares were found recently (cached). Links are ' +
      'tracked (screen "inspire").',
  })
  @ApiOkResponse({ type: InspirationDto })
  @ResponseTitle('Travel ideas fetched')
  @UseGuards(OptionalJwtAuthGuard)
  inspiration(
    @Query() q: InspirationQueryDto,
    @Req() req: Request,
    @CurrentUser() user?: AuthUser | null,
  ): Promise<InspirationDto> {
    // req.ip follows the TRUST_PROXY setting.
    return this.inspire.inspiration(q, user, req.ip);
  }

  @Public()
  @Get('inspiration/budget')
  @ApiOperation({ summary: 'One-way flights from an origin under a budget, cheapest first' })
  @ApiOkResponse({ type: BudgetFlightsDto })
  @ResponseTitle('Flights under budget fetched')
  @UseGuards(OptionalJwtAuthGuard)
  budget(
    @Query() q: BudgetQueryDto,
    @CurrentUser() user?: AuthUser | null,
  ): Promise<BudgetFlightsDto> {
    return this.inspire.budget(q, user);
  }

  @Public()
  @Get('flights/search-link')
  @ApiOperation({ summary: 'Partner search page for a route' })
  @ApiOkResponse({ type: FlightSearchLinkDto })
  @ResponseTitle('Flight search link created')
  @UseGuards(OptionalJwtAuthGuard)
  link(
    @Query() q: FlightSearchQueryDto,
    @CurrentUser() user?: AuthUser | null,
  ): Promise<FlightSearchLinkDto> {
    return this.booking.flightLink(q, user);
  }

  @Public()
  @Get('esims')
  @ApiOperation({ summary: 'Travel eSIMs for a country (code or name), with flag and photos' })
  @ApiOkResponse({ type: EsimListDto })
  @ResponseTitle('eSIM offers fetched')
  @UseGuards(OptionalJwtAuthGuard)
  esims(@Query() q: EsimQueryDto, @CurrentUser() user?: AuthUser | null): Promise<EsimListDto> {
    return this.booking.esimsFor(q.country, user);
  }

  @Public()
  @Get('go')
  @ApiOperation({
    summary: 'Open a partner link (logs the click, then redirects)',
    description:
      'Partner links in booking responses point here. Logs user, trip, screen, partner and offer ' +
      '(ids only), then answers 302 to the partner page. Only signed links to allowlisted partner ' +
      'hosts (Aviasales, Airalo, Holafly, Travelpayouts) are followed; anything else is a 400.',
  })
  @ApiFoundResponse({ description: 'Redirect to the partner page' })
  async go(@Query() q: PartnerGoQueryDto, @Res() res: Response): Promise<void> {
    const to = await this.links.go(q);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(HttpStatus.FOUND, to);
  }

  @Get('trips/:tripId')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Booking defaults for a trip',
    description:
      'Destination airport/city matched from the trip city, trip dates and travellers (to prefill ' +
      'flight search), destination photos, country and eSIM offers.',
  })
  @ApiQuery({ name: 'shareCode', required: false })
  @ApiOkResponse({ type: TripBookingDto })
  @ResponseTitle('Trip booking info fetched')
  forTrip(
    @Param('tripId', ParseIntPipe) tripId: number,
    @CurrentUser() user: AuthUser,
    @Query('shareCode') shareCode?: string,
  ): Promise<TripBookingDto> {
    return this.booking.forTrip(tripId, user, shareCode);
  }

  @Get('trips/:tripId/flights')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Flights for each trip member from their own home airport',
    description:
      'Members are grouped by home airport (profile homeAirportCode); each group gets its ' +
      'cheapest offers for the trip dates and a search link. Members without a home airport, ' +
      'or living at the destination, are listed separately.',
  })
  @ApiOkResponse({ type: TripFlightsDto })
  @ResponseTitle('Trip flights fetched')
  tripFlights(
    @Param('tripId', ParseIntPipe) tripId: number,
    @CurrentUser() user: AuthUser,
    @Query() q: TripFlightsQueryDto,
  ): Promise<TripFlightsDto> {
    return this.booking.tripFlights(tripId, user, q.currency, q.shareCode);
  }

  // ── eSIM plans (admin) ────────────────────────────────────

  @Get('esims/plans')
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'All listed eSIM plans, also inactive ones (admin)' })
  @ApiOkResponse({ type: [EsimPlan] })
  @ResponseTitle('eSIM plans fetched')
  listPlans(@Query() q: EsimPlansQueryDto): Promise<EsimPlan[]> {
    return this.booking.listPlans(q.country);
  }

  @Post('esims/plans')
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List an eSIM plan for a country (admin)',
    description:
      'Shown to users as "listed by GoCity" with its last update date, when no partner API ' +
      'gives live plans for that country.',
  })
  @ApiOkResponse({ type: EsimPlan })
  @ResponseTitle('eSIM plan created')
  createPlan(@Body() dto: CreateEsimPlanDto): Promise<EsimPlan> {
    return this.booking.createPlan(dto);
  }

  @Patch('esims/plans/:id')
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update an eSIM plan, e.g. its price (admin)' })
  @ApiOkResponse({ type: EsimPlan })
  @ResponseTitle('eSIM plan updated')
  updatePlan(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateEsimPlanDto,
  ): Promise<EsimPlan> {
    return this.booking.updatePlan(id, dto);
  }

  @Delete('esims/plans/:id')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete an eSIM plan (admin)' })
  @ApiOkResponse({ description: 'response_body is null' })
  @ResponseTitle('eSIM plan deleted')
  deletePlan(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.booking.deletePlan(id);
  }
}
