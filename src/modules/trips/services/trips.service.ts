import { BadGatewayException, BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  FindOptionsWhere,
  In,
  LessThan,
  LessThanOrEqual,
  MoreThan,
  Like,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { Paginated } from '../../../common/dto/paginated-response.dto';
import { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Favorite, FavoriteType } from '../../favorites/entities/favorite.entity';
import { MediaType } from '../../media/entities/media.entity';
import { MediaService } from '../../media/media.service';
import { PlacesService } from '../../places/places.service';
import { escapeLike, toUserSummary } from '../../users/dto/search-users.dto';
import { UserRole } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { TravelerCoreWalletService } from '../../traveler-core/traveler-core-wallet.service';
import { TripAccessService } from '../access/trip-access.service';
import { InviteLinkDto } from '../dto/member.dto';
import {
  BrowseTripsDto,
  CityBreaksQueryDto,
  CopyTripDto,
  MyTripsQueryDto,
  ProfileTripDto,
  PublicTripDto,
  TripRecommendationsDto,
  ShareInfoDto,
  TRIP_WHEN,
  UserProfileDto,
  UserTripsQueryDto,
} from '../dto/sharing.dto';
import { ShareDetailsDto } from '../dto/share-details.dto';
import { CreateTripDto, GenerateProgrammeDto, UpdateTripDto } from '../dto/trip.dto';
import { ACTIVITY_DETAIL_FIELDS } from '../entities/activity-details';
import { TripActivity } from '../entities/trip-activity.entity';
import { TripIdea } from '../entities/trip-idea.entity';
import { TripExpense } from '../entities/trip-expense.entity';
import { TripMember } from '../entities/trip-member.entity';
import { TripTip } from '../entities/trip-tip.entity';
import { Trip } from '../entities/trip.entity';
import { OrganizationProgram } from '../../organizations/entities/organization-program.entity';
import { ActivityKind, IdeaStatus, Transportation, TripMemberRole, TripVisibility } from '../trip.enums';
import { addDays, assertValidDateRange, generateInviteCode, roundMoney } from '../trip.utils';
import { assertCoordinatePair } from './activity-validation';
import { TripGalleryService } from './trip-gallery.service';

const REQUIRED_FIELDS = ['name', 'startDate', 'endDate', 'travelersCount'] as const;

/** First ~200 characters of a story, cut at a word boundary. */
function excerpt(story: string | null, max = 200): string | null {
  if (!story) return null;
  if (story.length <= max) return story;
  const cut = story.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).trimEnd()}…`;
}

/** Trip-level filter for "upcoming" (not ended yet) or "past" (already ended). */
function whenFilter(when?: (typeof TRIP_WHEN)[number]): FindOptionsWhere<Trip> {
  const today = new Date().toISOString().slice(0, 10);
  if (when === 'upcoming') return { endDate: MoreThanOrEqual(today) };
  if (when === 'past') return { endDate: LessThan(today) };
  return {};
}

@Injectable()
export class TripsService {
  private readonly appUrl: string;
  private readonly programmeServiceUrl: string;
  private readonly programmeServiceApiKey: string;

  constructor(
    @InjectRepository(Trip) private readonly trips: Repository<Trip>,
    @InjectRepository(TripMember) private readonly members: Repository<TripMember>,
    @InjectRepository(TripActivity) private readonly activities: Repository<TripActivity>,
    @InjectRepository(TripIdea) private readonly ideas: Repository<TripIdea>,
    @InjectRepository(TripTip) private readonly tips: Repository<TripTip>,
    private readonly dataSource: DataSource,
    private readonly gallery: TripGalleryService,
    private readonly places: PlacesService,
    @InjectRepository(TripExpense) private readonly tripExpenses: Repository<TripExpense>,
    @InjectRepository(Favorite) private readonly favorites: Repository<Favorite>,
    @InjectRepository(OrganizationProgram)
    private readonly programs: Repository<OrganizationProgram>,
    private readonly mediaService: MediaService,
    private readonly usersService: UsersService,
    private readonly wallet: TravelerCoreWalletService,
    private readonly access: TripAccessService,
    config: ConfigService,
  ) {
    this.appUrl = config.get<string>('app.appUrl', 'http://localhost:3000').replace(/\/$/, '');
    this.programmeServiceUrl = config.get<string>('AI_PROGRAMME_SERVICE_URL', 'http://localhost:8000/ai/trip-plan').replace(/\/$/, '');
    this.programmeServiceApiKey = config.get<string>('AI_PROGRAMME_SERVICE_API_KEY', '');
  }

  // ── My trips ──────────────────────────────────────────────

  /** Creates the trip and makes the creator its owner. */
  async create(userId: number, dto: CreateTripDto): Promise<Trip> {
    assertValidDateRange(dto.startDate, dto.endDate);
    assertCoordinatePair(dto.hotelLatitude, dto.hotelLongitude, 'hotel');
    if (!dto.cityPlaceId) {
      throw new BadRequestException(
        'Pick the destination city from the search (cityPlaceId) so the trip has coordinates',
      );
    }
    const city = await this.resolveCity(dto);
    const inviteCode = await this.uniqueCode('inviteCode');
    // Monetary values keep a stable base: the creator's current preference,
    // unless the creator explicitly chose another currency for this trip.
    const owner = await this.usersService.findById(userId);
    const currency = (dto.currency ?? owner?.preferredCurrency ?? 'EUR').toUpperCase();

    const tripId = await this.dataSource.transaction(async (em) => {
      const trip = await em.save(
        em.create(Trip, {
          ...dto,
          ...city,
          currency,
          travelersCount: dto.travelersCount ?? 1,
          ownerId: userId,
          inviteCode,
        }),
      );
      await em.save(em.create(TripMember, { tripId: trip.id, userId, role: TripMemberRole.OWNER }));
      return trip.id;
    });
    return this.findOne(tripId, TripMemberRole.OWNER);
  }

  /** Calls receipt-fastapi's trip-plan endpoint and persists the returned itinerary as activities. */
  async generateProgramme(tripId: number, preferences: GenerateProgrammeDto, userId?: number): Promise<TripActivity[]> {
    if (!this.programmeServiceUrl) throw new ServiceUnavailableException('The AI programme service has not been configured yet.');
    const trip = await this.trips.findOne({ where: { id: tripId } });
    if (!trip) throw new NotFoundException('Trip not found');
    // Paid with Traveler tokens (shared with SmartTravel); refunded below if nothing is generated.
    const charge = userId ? await this.wallet.charge(userId, 'tripPlan', 'AI trip planning') : null;
    try {
      const totalBudget = Math.max(1, (trip.budgetPerPerson ?? 500) * trip.travelersCount);
      const response = await fetch(this.programmeServiceUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(this.programmeServiceApiKey ? { Authorization: `Bearer ${this.programmeServiceApiKey}` } : {}) },
        body: JSON.stringify({
          languageCode: 'en', destination: trip.city ?? trip.name, country: trip.country,
          startDate: trip.startDate, endDate: trip.endDate, travelers: trip.travelersCount,
          interests: preferences.interests ?? [],
          notes: `Travel pace: ${preferences.pace ?? 'balanced'}. Preferred transport: ${preferences.transport ?? 'walk'}.`,
          currencyCode: trip.currency ?? 'EUR', totalBudget, spent: 0,
          categorySpending: [],
          availableCategories: [
            { id: 'activity', name: 'Activities' }, { id: 'food', name: 'Food' },
            { id: 'transport', name: 'Transport' }, { id: 'shopping', name: 'Shopping' },
          ],
        }),
      });
      const payload = await response.json().catch(() => null) as { itinerary?: Array<{ day?: number; items?: Array<{ time?: string; title?: string; description?: string; location?: string; placeSearchQuery?: string; estimatedCost?: number; latitude?: number | null; longitude?: number | null }> }> } | null;
      if (!response.ok) throw new Error(`AI service returned ${response.status}`);
      const items = payload?.itinerary?.flatMap((day) => (day.items ?? []).map((item) => ({ day: day.day, ...item }))) ?? [];
      const activities = await Promise.all(items
        .filter((item) => item.day && item.day >= 1 && item.day <= trip.durationDays && item.title && item.time)
        .map(async (item) => {
          // FastAPI gives us a venue search query; resolve it through Google Places so the
          // saved activity has a place id and exact map coordinates rather than an AI guess.
          const place = await this.findSuggestedPlace(item.placeSearchQuery ?? item.location ?? item.title!, trip.cityPlaceId);
          return this.activities.create({
          tripId: trip.id, createdById: trip.ownerId, kind: ActivityKind.ACTIVITY,
          name: item.title!.slice(0, 200), description: item.description?.slice(0, 2000) ?? null,
          dayNumber: item.day!, startTime: this.time(item.time!), endTime: this.endTime(item.time!),
          placeName: place?.name ?? item.location?.slice(0, 200) ?? null, placeId: place?.placeId ?? null,
          // City coordinates remain a useful map fallback when Google cannot resolve a venue.
          placeLatitude: place?.latitude ?? this.coordinate(item.latitude) ?? trip.cityLatitude,
          placeLongitude: place?.longitude ?? this.coordinate(item.longitude) ?? trip.cityLongitude,
          meetingPointText: null, meetingLatitude: null, meetingLongitude: null,
          transportation: preferences.transport === 'drive' ? Transportation.DRIVE : preferences.transport === 'transit' ? Transportation.PUBLIC_TRANSPORT : Transportation.WALK,
          expense: Number.isFinite(item.estimatedCost) ? Math.max(0, Number(item.estimatedCost)) : 0,
          });
        }));
      if (!activities.length) {
        await this.wallet.refund(charge, 'AI trip planning returned no activities');
        return [];
      }
      return await this.activities.save(activities);
    } catch {
      await this.wallet.refund(charge, 'AI trip planning failed');
      throw new BadGatewayException('The AI programme service could not be reached. Your tokens were refunded.');
    }
  }

  private coordinate(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private async findSuggestedPlace(query: string, cityPlaceId: string | null) {
    try {
      return (await this.places.searchPlaces({ q: query, near: cityPlaceId ?? undefined, limit: 1 }))[0] ?? null;
    } catch {
      // The itinerary is still useful if Places is temporarily unavailable; city coordinates
      // above keep it visible on the map until the traveller refines the location.
      return null;
    }
  }

  private time(value: string): string {
    return /^\d{2}:\d{2}$/.test(value) ? `${value}:00` : /^\d{2}:\d{2}:\d{2}$/.test(value) ? value : '09:00:00';
  }

  private endTime(value: string): string {
    const [hours, minutes] = this.time(value).slice(0, 5).split(':').map(Number);
    const end = Math.min(hours * 60 + minutes + 90, 23 * 60 + 59);
    return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}:00`;
  }

  /** Trips I own or am a member of, with my role. Filter by role and upcoming/past. */
  async findMine(
    user: AuthUser,
    query: MyTripsQueryDto,
  ): Promise<Paginated<Trip> & { recommendations: TripRecommendationsDto | null }> {
    const [memberships, total] = await this.members.findAndCount({
      where: {
        userId: user.id,
        ...(query.role ? { role: query.role } : {}),
        ...(query.when ? { trip: whenFilter(query.when) } : {}),
      },
      relations: { trip: true },
      order: { trip: { startDate: 'DESC' } },
      skip: query.skip,
      take: query.limit,
    });
    const trips = memberships
      .filter((m) => m.trip)
      .map((m) => Object.assign(m.trip as Trip, { myRole: m.role }));
    await this.attachStats(trips);
    await this.attachShareDetails(trips, false);
    const response = new Paginated(trips, total, query.page, query.limit) as Paginated<Trip> & {
      recommendations: TripRecommendationsDto | null;
    };
    // "Current" means the next trip that has not ended; otherwise use the most recently updated plan.
    const today = new Date().toISOString().slice(0, 10);
    const current =
      [...trips].filter((item) => item.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ??
      [...trips].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    response.recommendations = current ? await this.recommendationsForTrip(current, user) : null;
    return response;
  }

  async findOne(tripId: number, myRole?: TripMemberRole): Promise<Trip> {
    const trip = await this.trips.findOne({ where: { id: tripId }, relations: { owner: true } });
    if (!trip) throw new NotFoundException(`Trip #${tripId} not found`);
    trip.myRole = myRole;
    await this.attachStats([trip]);
    await this.attachShareDetails([trip], true);
    return trip;
  }

  /** Destination-first suggestions for a trip currently being planned. */
  private async recommendationsForTrip(trip: Trip, viewer: AuthUser): Promise<TripRecommendationsDto> {
    const [programs, publicTrips] = await Promise.all([
      this.programs.find({ where: { isPublished: true }, relations: { organization: true }, take: 100 }),
      this.trips.find({
        where: { visibility: TripVisibility.PUBLIC },
        relations: { owner: true },
        take: 100,
      }),
    ]);
    const normalizedTripCity = this.normalizePlaceName(trip.city);
    const score = (city: string | null, latitude: number | null, longitude: number | null) => {
      const sameCity = normalizedTripCity !== '' && normalizedTripCity === this.normalizePlaceName(city);
      const distance = this.distanceKm(
        trip.cityLatitude,
        trip.cityLongitude,
        latitude,
        longitude,
      );
      // Exact city matches come before nearby results; unknown locations stay at the end.
      return (sameCity ? 0 : 1_000_000) + (distance ?? 100_000);
    };
    const recommendedPrograms = programs
      .map((program) => ({
        program,
        score: score(
          program.destination,
          program.organization?.organizationLatitude ?? null,
          program.organization?.organizationLongitude ?? null,
        ),
      }))
      .sort((a, b) => a.score - b.score || b.program.useCount - a.program.useCount)
      .slice(0, 12)
      .map(({ program }) => program);
    const nearbyTrips = publicTrips
      .filter((candidate) => candidate.id !== trip.id)
      .map((candidate) => ({
        candidate,
        score: score(candidate.city, candidate.cityLatitude, candidate.cityLongitude),
      }))
      .sort(
        (a, b) =>
          a.score - b.score || b.candidate.createdAt.getTime() - a.candidate.createdAt.getTime(),
      )
      .slice(0, 12)
      .map(({ candidate }) => candidate);

    return {
      city: trip.city,
      programs: recommendedPrograms,
      trips: await this.toPublicViews(nearbyTrips, viewer),
    };
  }

  /**
   * The owner's story, actual spend per person and tips (the tips list replaces the old one),
   * optionally with new gallery images in the same request. Everything is checked before
   * anything is saved.
   */
  async updateShareDetails(
    tripId: number,
    userId: number,
    dto: ShareDetailsDto,
    images: Express.Multer.File[] = [],
  ): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    if (images.length) await this.gallery.assertCanAdd(tripId, images);

    await this.dataSource.transaction(async (em) => {
      const changes: Partial<Trip> = {};
      if (dto.story !== undefined) changes.story = dto.story?.trim() || null;
      if (dto.actualSpentPerPerson !== undefined) {
        changes.actualSpentPerPerson = dto.actualSpentPerPerson;
      }
      if (Object.keys(changes).length) await em.update(Trip, { id: trip.id }, changes);

      if (dto.tips !== undefined) {
        await em.delete(TripTip, { tripId: trip.id });
        if (dto.tips.length) {
          await em.save(
            dto.tips.map((text, position) =>
              em.create(TripTip, { tripId: trip.id, text: text.trim(), position }),
            ),
          );
        }
      }
    });

    if (images.length) await this.gallery.add(tripId, userId, images);
    return this.findOne(tripId, TripMemberRole.OWNER);
  }

  async update(tripId: number, dto: UpdateTripDto, myRole?: TripMemberRole): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    for (const key of REQUIRED_FIELDS) {
      if (dto[key] === null) throw new BadRequestException(`${key} cannot be empty`);
    }
    // Changing the city needs a picked city (cityPlaceId), so it keeps its coordinates.
    if ((dto.city !== undefined || dto.cityPlaceId !== undefined) && !dto.cityPlaceId) {
      throw new BadRequestException('Pick the destination city from the search (cityPlaceId)');
    }
    Object.assign(trip, dto, await this.resolveCity(dto));
    // Only re-check the date rules when the dates change, so older trips stay editable.
    if (dto.startDate !== undefined || dto.endDate !== undefined) assertValidDateRange(trip.startDate, trip.endDate);
    assertCoordinatePair(trip.hotelLatitude, trip.hotelLongitude, 'hotel');

    if (dto.startDate !== undefined || dto.endDate !== undefined) {
      const lastDay = await this.lastPlannedDay(tripId);
      if (lastDay > trip.durationDays) {
        throw new BadRequestException(
          `With these dates the trip is ${trip.durationDays} day(s) long, but something is planned on day ${lastDay}. Move or delete it first.`,
        );
      }
      const lateExpense = await this.tripExpenses.findOne({ where: { tripId, isHotelStay: false, date: MoreThan(trip.endDate) }, order: { date: 'DESC' } });
      if (lateExpense) {
        throw new BadRequestException(
          `The expense “${lateExpense.title}” is dated ${lateExpense.date}, after the new end date. Change its date or delete it first.`,
        );
      }
    }
    await this.trips.save(trip);
    if (dto.startDate !== undefined || dto.endDate !== undefined) await this.syncHotelStay(trip);
    return this.findOne(tripId, myRole);
  }

  /** Deletes the trip with its members, invitations, activities, ideas, images and favorites. */
  async remove(tripId: number): Promise<void> {
    await this.getTrip(tripId);
    const activities = await this.activities.find({ where: { tripId }, select: { id: true } });
    await this.trips.delete(tripId);
    await this.mediaService.removeByEntity(MediaType.TRIP, tripId);
    await this.favorites.delete({ type: FavoriteType.TRIP, targetId: String(tripId) });
    if (activities.length) {
      await this.favorites.delete({
        type: FavoriteType.ACTIVITY,
        targetId: In(activities.map((a) => String(a.id))),
      });
    }
  }

  // ── Invite link (joins as editor) ─────────────────────────

  async getInviteLink(tripId: number): Promise<InviteLinkDto> {
    const trip = await this.getTrip(tripId);
    return this.toInviteLink(trip.inviteCode);
  }

  /** New code; the old link stops working. */
  async regenerateInviteLink(tripId: number): Promise<InviteLinkDto> {
    const trip = await this.getTrip(tripId);
    trip.inviteCode = await this.uniqueCode('inviteCode');
    await this.trips.save(trip);
    return this.toInviteLink(trip.inviteCode);
  }

  // ── Visibility and share link (read-only) ─────────────────

  async setVisibility(tripId: number, visibility: TripVisibility): Promise<ShareInfoDto> {
    const trip = await this.getTrip(tripId);
    trip.visibility = visibility;
    if (visibility !== TripVisibility.PRIVATE && !trip.shareCode) {
      trip.shareCode = await this.uniqueCode('shareCode');
    }
    await this.trips.save(trip);
    return this.toShareInfo(trip);
  }

  async getShareInfo(tripId: number): Promise<ShareInfoDto> {
    return this.toShareInfo(await this.getTrip(tripId));
  }

  /** New share code; the old share link stops working. */
  async regenerateShareCode(tripId: number): Promise<ShareInfoDto> {
    const trip = await this.getTrip(tripId);
    trip.shareCode = await this.uniqueCode('shareCode');
    await this.trips.save(trip);
    return this.toShareInfo(trip);
  }

  // ── Viewing other people's trips ──────────────────────────

  /** Public trips, newest first (or by start date), with name and date filters. */
  async browsePublic(query: BrowseTripsDto, viewer: AuthUser): Promise<Paginated<PublicTripDto>> {
    const base: FindOptionsWhere<Trip> = { visibility: TripVisibility.PUBLIC };
    if (query.cityPlaceId) base.cityPlaceId = query.cityPlaceId;
    if (query.from) base.startDate = MoreThanOrEqual(query.from);
    if (query.to) base.endDate = LessThanOrEqual(query.to);
    return this.browsePublicTrips(query, viewer, base, query.q, ['name', 'city']);
  }

  /** Public trips whose destination matches any trip the caller owns or has joined. */
  async browseForYou(query: BrowseTripsDto, viewer: AuthUser): Promise<Paginated<PublicTripDto>> {
    const memberships = await this.members.find({
      where: { userId: viewer.id },
      relations: { trip: true },
    });
    const placeIds = [...new Set(memberships.map((m) => m.trip?.cityPlaceId).filter(Boolean))] as string[];
    const cities = [...new Set(memberships.map((m) => m.trip?.city).filter(Boolean))] as string[];
    if (!placeIds.length && !cities.length) return this.browsePopular(query, viewer);

    const bases: FindOptionsWhere<Trip>[] = [];
    if (placeIds.length) bases.push({ visibility: TripVisibility.PUBLIC, cityPlaceId: In(placeIds) });
    if (cities.length) bases.push({ visibility: TripVisibility.PUBLIC, city: In(cities) });
    const matched = await this.browsePublicTrips(query, viewer, bases, query.q, ['name', 'city']);
    return matched.meta.total ? matched : this.browsePopular(query, viewer);
  }

  /** Public trips searched exclusively by destination city. */
  async browseCityBreaks(
    query: CityBreaksQueryDto,
    viewer: AuthUser,
  ): Promise<Paginated<PublicTripDto>> {
    const base: FindOptionsWhere<Trip> = { visibility: TripVisibility.PUBLIC };
    if (query.cityPlaceId) base.cityPlaceId = query.cityPlaceId;
    const matched = await this.browsePublicTrips(query, viewer, base, query.city, ['city']);
    return matched.meta.total || query.city || query.cityPlaceId ? matched : this.browsePopular(query, viewer);
  }

  /** Public trips created by organization (agency) accounts only. */
  async browseAgencyTrips(query: BrowseTripsDto, viewer: AuthUser): Promise<Paginated<PublicTripDto>> {
    const base: FindOptionsWhere<Trip> = {
      visibility: TripVisibility.PUBLIC,
      owner: { role: UserRole.ORGANIZATION },
    };
    if (query.cityPlaceId) base.cityPlaceId = query.cityPlaceId;
    if (query.from) base.startDate = MoreThanOrEqual(query.from);
    if (query.to) base.endDate = LessThanOrEqual(query.to);
    const matched = await this.browsePublicTrips(query, viewer, base, query.q, ['name', 'city']);
    return matched.meta.total ? matched : this.browsePopular(query, viewer);
  }

  /** Broad fallback: public trips with the biggest groups first, then newest. */
  private async browsePopular(query: Pick<BrowseTripsDto, 'page' | 'limit' | 'skip'>, viewer: AuthUser): Promise<Paginated<PublicTripDto>> {
    const [trips, total] = await this.trips.findAndCount({
      where: { visibility: TripVisibility.PUBLIC },
      relations: { owner: true },
      order: { travelersCount: 'DESC', createdAt: 'DESC' },
      skip: query.skip,
      take: query.limit,
    });
    return new Paginated(await this.toPublicViews(trips, viewer), total, query.page, query.limit);
  }

  private async browsePublicTrips(
    query: Pick<BrowseTripsDto, 'page' | 'limit' | 'skip' | 'sort'>,
    viewer: AuthUser,
    base: FindOptionsWhere<Trip> | FindOptionsWhere<Trip>[],
    search: string | undefined,
    fields: Array<'name' | 'city'>,
  ): Promise<Paginated<PublicTripDto>> {
    const bases = Array.isArray(base) ? base : [base];
    const text = search?.trim() ? Like(`%${escapeLike(search.trim())}%`) : undefined;
    const where = text
      ? bases.flatMap((item) => fields.map((field) => ({ ...item, [field]: text })))
      : base;

    const [trips, total] = await this.trips.findAndCount({
      where,
      relations: { owner: true },
      order: query.sort === 'start_date' ? { startDate: 'ASC' } : { createdAt: 'DESC' },
      skip: query.skip,
      take: query.limit,
    });
    const items = await this.toPublicViews(trips, viewer);
    return new Paginated(items, total, query.page, query.limit);
  }

  /** Read-only view of a trip the user may see (public, or one they belong to). */
  async viewPublic(tripId: number, viewer: AuthUser): Promise<PublicTripDto> {
    await this.access.assertCanView(tripId, viewer);
    const trip = await this.trips.findOne({ where: { id: tripId }, relations: { owner: true } });
    const [view] = await this.toPublicViews([trip as Trip], viewer, true);
    return view;
  }

  /** Read-only view through a share link. Stops working when the trip is set back to private. */
  async viewShared(shareCode: string, viewer: AuthUser): Promise<PublicTripDto> {
    const trip = await this.trips.findOne({
      where: { shareCode, visibility: In([TripVisibility.LINK, TripVisibility.PUBLIC]) },
      relations: { owner: true },
    });
    if (!trip) throw new NotFoundException('This share link is invalid or no longer active');
    const [view] = await this.toPublicViews([trip], viewer, true);
    return view;
  }

  /**
   * Copies a trip the user can view into a new private trip they own: details, hotel and all
   * activities/plans. Members, invitations, ideas and images are not copied.
   */
  // Retained for internal compatibility; the public /copy endpoint imports activities instead.
  async copy(sourceTripId: number, viewer: AuthUser, dto: Pick<CopyTripDto, 'shareCode'> & { name?: string; startDate?: string }): Promise<Trip> {
    const source = await this.access.assertCanView(sourceTripId, viewer, dto.shareCode);
    const startDate = dto.startDate ?? source.startDate;
    const endDate = addDays(startDate, source.durationDays - 1);
    assertValidDateRange(startDate, endDate);
    const [activities, inviteCode] = await Promise.all([
      this.activities.find({ where: { tripId: source.id } }),
      this.uniqueCode('inviteCode'),
    ]);

    const tripId = await this.dataSource.transaction(async (em) => {
      const trip = await em.save(
        em.create(Trip, {
          name: dto.name ?? `${source.name.slice(0, 143)} (copy)`,
          startDate,
          endDate,
          travelersCount: source.travelersCount,
          budgetPerPerson: source.budgetPerPerson,
          currency: source.currency,
          hotelName: source.hotelName,
          hotelLatitude: source.hotelLatitude,
          hotelLongitude: source.hotelLongitude,
          hotelPlaceId: source.hotelPlaceId,
          hotelAddress: source.hotelAddress,
          city: source.city,
          cityPlaceId: source.cityPlaceId,
          country: source.country,
          cityLatitude: source.cityLatitude,
          cityLongitude: source.cityLongitude,
          ownerId: viewer.id,
          inviteCode,
          visibility: TripVisibility.PRIVATE,
          shareCode: null,
          copiedFromTripId: source.id,
        }),
      );
      await em.save(
        em.create(TripMember, { tripId: trip.id, userId: viewer.id, role: TripMemberRole.OWNER }),
      );
      if (activities.length) {
        await em.save(
          activities.map((a) =>
            em.create(TripActivity, {
              ...Object.fromEntries(ACTIVITY_DETAIL_FIELDS.map((f) => [f, a[f]])),
              tripId: trip.id,
              createdById: viewer.id,
            }),
          ),
        );
      }
      return trip.id;
    });
    // Photos come along so the copy looks like the trip it came from (files are duplicated).
    await this.gallery.copyGallery(source, tripId, viewer.id);
    return this.findOne(tripId, TripMemberRole.OWNER);
  }

  // ── Profiles ──────────────────────────────────────────────

  /** Public profile; email, phone and the full trip count only for yourself and admins. */
  async userProfile(userId: number, viewer: AuthUser): Promise<UserProfileDto> {
    const user = await this.getVisibleUser(userId, viewer);
    const full = viewer.id === userId || viewer.role === UserRole.ADMIN;
    const publicTripCount = await this.members.count({
      where: { userId, trip: { visibility: TripVisibility.PUBLIC } },
    });
    const profile: UserProfileDto = {
      ...toUserSummary(user),
      createdAt: user.createdAt,
      publicTripCount,
    };
    if (full) {
      Object.assign(profile, {
        email: user.email,
        phone: user.phone,
        isActive: user.isActive,
        tripCount: await this.members.count({ where: { userId } }),
      });
    }
    return profile;
  }

  /**
   * A user's trips as the viewer may see them: everything for yourself and admins,
   * otherwise only public trips they own or belong to.
   */
  async userTrips(
    userId: number,
    viewer: AuthUser,
    query: UserTripsQueryDto,
  ): Promise<Paginated<ProfileTripDto>> {
    await this.getVisibleUser(userId, viewer);
    const full = viewer.id === userId || viewer.role === UserRole.ADMIN;
    const [memberships, total] = await this.members.findAndCount({
      where: {
        userId,
        trip: {
          ...(full ? {} : { visibility: TripVisibility.PUBLIC }),
          ...whenFilter(query.when),
        },
      },
      relations: { trip: { owner: true } },
      order: { trip: { startDate: 'DESC' } },
      skip: query.skip,
      take: query.limit,
    });
    const withTrips = memberships.filter((m) => m.trip);
    const views = await this.toPublicViews(
      withTrips.map((m) => m.trip as Trip),
      viewer,
    );
    const items = views.map((v, i) => ({ ...v, role: withTrips[i].role }));
    return new Paginated(items, total, query.page, query.limit);
  }

  // ──────────────────────────────────────────────────────────

  async getTrip(tripId: number): Promise<Trip> {
    const trip = await this.trips.findOne({ where: { id: tripId } });
    if (!trip) throw new NotFoundException(`Trip #${tripId} not found`);
    return trip;
  }

  private async getVisibleUser(userId: number, viewer: AuthUser) {
    const user = await this.usersService.findById(userId);
    if (!user || (!user.isActive && viewer.role !== UserRole.ADMIN)) {
      throw new NotFoundException(`User #${userId} not found`);
    }
    return user;
  }

  /** Builds the outsider-safe view of trips (stats, owner card, viewer's role, activities). */
  private async toPublicViews(
    trips: Trip[],
    viewer: AuthUser,
    withActivities = false,
  ): Promise<PublicTripDto[]> {
    if (!trips.length) return [];
    await this.attachStats(trips);
    await this.attachShareDetails(trips, withActivities);
    const ids = trips.map((t) => t.id);
    const [mine, saved, activities] = await Promise.all([
      this.members.find({ where: { userId: viewer.id, tripId: In(ids) } }),
      this.favorites.find({
        where: { userId: viewer.id, type: FavoriteType.TRIP, targetId: In(ids.map(String)) },
        select: { targetId: true },
      }),
      withActivities
        ? this.activities.find({
            where: { tripId: In(ids) },
            order: { dayNumber: 'ASC', startTime: 'ASC' },
          })
        : Promise.resolve([] as TripActivity[]),
    ]);

    return trips.map((t) => ({
      id: t.id,
      name: t.name,
      startDate: t.startDate,
      endDate: t.endDate,
      durationDays: t.durationDays,
      travelersCount: t.travelersCount,
      budgetPerPerson: t.budgetPerPerson,
      totalBudget: t.totalBudget,
      hotelName: t.hotelName,
      hotelLatitude: t.hotelLatitude,
      hotelLongitude: t.hotelLongitude,
      hotelAddress: t.hotelAddress,
      hotelPlaceId: t.hotelPlaceId,
      city: t.city,
      country: t.country,
      cityPlaceId: t.cityPlaceId,
      visibility: t.visibility,
      totalExpenses: t.totalExpenses ?? 0,
      totalExpensesPerPerson: t.totalExpensesPerPerson ?? 0,
      memberCount: t.memberCount ?? 0,
      owner: t.owner ? toUserSummary(t.owner) : null,
      myRole: mine.find((m) => m.tripId === t.id)?.role ?? null,
      isFavorite: saved.some((f) => f.targetId === String(t.id)),
      createdAt: t.createdAt,
      actualSpentPerPerson: t.actualSpentPerPerson,
      spendDifferencePerPerson: t.spendDifferencePerPerson,
      coverUrl: t.coverUrl ?? null,
      // Lists get a short excerpt; a single trip gets the whole story, tips and gallery.
      ...(withActivities
        ? {
            story: t.story,
            tips: t.tips ?? [],
            gallery: t.gallery ?? [],
            activities: activities.filter((a) => a.tripId === t.id),
          }
        : { storyExcerpt: excerpt(t.story) }),
    }));
  }

  /**
   * Adds tips, cover url and (optionally) the full gallery to each trip. Tips and the gallery
   * are only loaded for a single trip; lists get just the cover.
   */
  private async attachShareDetails(trips: Trip[], full: boolean): Promise<void> {
    if (!trips.length) return;
    const ids = trips.map((t) => t.id);
    const [tips, images] = await Promise.all([
      full
        ? this.tips.find({ where: { tripId: In(ids) }, order: { position: 'ASC' } })
        : Promise.resolve([] as TripTip[]),
      this.gallery.findForTrips(ids),
    ]);
    for (const trip of trips) {
      const gallery = images.filter((m) => m.entityId === trip.id);
      trip.coverUrl = TripGalleryService.coverUrl(trip, gallery);
      if (full) {
        trip.tips = tips.filter((t) => t.tripId === trip.id).map((t) => t.text);
        trip.gallery = gallery;
      }
    }
  }

  private toInviteLink(code: string): InviteLinkDto {
    return { code, url: `${this.appUrl}/invite/${code}`, role: TripMemberRole.EDITOR };
  }

  private toShareInfo(trip: Trip): ShareInfoDto {
    const active = trip.visibility !== TripVisibility.PRIVATE && !!trip.shareCode;
    return {
      visibility: trip.visibility,
      shareCode: trip.shareCode,
      shareUrl: active ? `${this.appUrl}/trips/shared/${trip.shareCode}` : null,
    };
  }

  private async uniqueCode(field: 'inviteCode' | 'shareCode'): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const code = generateInviteCode();
      if (!(await this.trips.exists({ where: { [field]: code } }))) return code;
    }
    throw new Error(`Could not generate a unique ${field}`);
  }

  /** The hotel stay is dated on day 1; if priced per night from the trip dates, its total follows them. */
  private async syncHotelStay(trip: Trip): Promise<void> {
    const stay = await this.tripExpenses.findOne({ where: { tripId: trip.id, isHotelStay: true } });
    if (!stay) return;
    const changes: Partial<TripExpense> = { date: trip.startDate };
    if (stay.autoNights && stay.pricePerNight != null) {
      const nights = Math.max(trip.durationDays - 1, 1);
      changes.amount = roundMoney(stay.pricePerNight * nights);
      changes.notes = `${nights} night(s) × ${stay.pricePerNight}`;
    }
    await this.tripExpenses.update({ id: stay.id }, changes);
  }

  /** Highest day used by an activity or an open idea (0 if none). */
  private async lastPlannedDay(tripId: number): Promise<number> {
    const [activityMax, ideaMax] = await Promise.all([
      this.activities.maximum('dayNumber', { tripId }),
      this.ideas.maximum('dayNumber', { tripId, status: IdeaStatus.OPEN }),
    ]);
    return Math.max(activityMax ?? 0, ideaMax ?? 0);
  }

  /** Adds memberCount and totalExpenses to each trip (two grouped queries). */
  /**
   * With a cityPlaceId, fills city, country and coordinates from Google Places. A city name
   * on its own is stored as given. Clearing the city clears everything.
   */
  private async resolveCity(dto: {
    city?: string | null;
    cityPlaceId?: string | null;
  }): Promise<Partial<Trip>> {
    if (dto.cityPlaceId === null || (dto.city === null && dto.cityPlaceId === undefined)) {
      return {
        city: null,
        cityPlaceId: null,
        country: null,
        cityLatitude: null,
        cityLongitude: null,
      };
    }
    if (!dto.cityPlaceId) {
      return dto.city !== undefined
        ? {
            city: dto.city,
            cityPlaceId: null,
            country: null,
            cityLatitude: null,
            cityLongitude: null,
          }
        : {};
    }
    try {
      const c = await this.places.getCity(dto.cityPlaceId);
      return {
        city: dto.city ?? c.name,
        cityPlaceId: c.placeId,
        country: c.country,
        cityLatitude: c.latitude,
        cityLongitude: c.longitude,
      };
    } catch (err) {
      // Without Google (no key / outage) we can still keep a city name the client sent.
      if (dto.city) return { city: dto.city, cityPlaceId: dto.cityPlaceId };
      throw err;
    }
  }

  private async attachStats(trips: Trip[]): Promise<void> {
    if (!trips.length) return;
    const ids = trips.map((t) => t.id);
    const [counts, expenses, listed] = await Promise.all([
      this.members
        .createQueryBuilder('m')
        .select('m.tripId', 'tripId')
        .addSelect('COUNT(*)', 'count')
        .where({ tripId: In(ids) })
        .groupBy('m.tripId')
        .getRawMany<{ tripId: number; count: string }>(),
      this.activities
        .createQueryBuilder('a')
        .select('a.tripId', 'tripId')
        .addSelect('COALESCE(SUM(a.expense), 0)', 'total')
        .where({ tripId: In(ids) })
        .groupBy('a.tripId')
        .getRawMany<{ tripId: number; total: string }>(),
      // Only expenses in the trip's currency (or with none) count; amounts are never converted.
      this.tripExpenses
        .createQueryBuilder('x')
        .select('x.tripId', 'tripId')
        .addSelect('x.currency', 'currency')
        .addSelect('COALESCE(SUM(x.amount), 0)', 'total')
        .where({ tripId: In(ids) })
        .groupBy('x.tripId, x.currency')
        .getRawMany<{ tripId: number; currency?: string | null; total: string }>(),
    ]);
    const sumFor = (rows: { tripId: number; total: string }[], id: number) =>
      Number(rows.find((r) => Number(r.tripId) === id)?.total ?? 0);
    for (const trip of trips) {
      trip.memberCount = Number(counts.find((c) => Number(c.tripId) === trip.id)?.count ?? 0);
      const inTripCurrency = listed.filter((r) => !r.currency || r.currency.toUpperCase() === (trip.currency ?? 'EUR'));
      trip.totalExpenses = roundMoney(sumFor(expenses, trip.id) + sumFor(inTripCurrency, trip.id));
      trip.totalExpensesPerPerson = roundMoney(
        trip.totalExpenses / Math.max(trip.travelersCount ?? 1, 1),
      );
    }
  }

  private normalizePlaceName(value: string | null): string {
    return (value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
  }

  /** Great-circle distance; null when either location is unavailable. */
  private distanceKm(
    fromLat: number | null,
    fromLng: number | null,
    toLat: number | null,
    toLng: number | null,
  ): number | null {
    if ([fromLat, fromLng, toLat, toLng].some((value) => value == null)) return null;
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const a =
      Math.sin(radians((toLat! - fromLat!) / 2)) ** 2 +
      Math.cos(radians(fromLat!)) *
        Math.cos(radians(toLat!)) *
        Math.sin(radians((toLng! - fromLng!) / 2)) ** 2;
    return 2 * 6371 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
}
