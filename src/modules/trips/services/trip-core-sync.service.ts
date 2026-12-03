import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { TravelerCoreClient, TravelerCoreTrip, TravelerCoreTripExpenses, TravelerCoreTripFields } from '../../auth/traveler-core.client';
import { PlacesService } from '../../places/places.service';
import { User } from '../../users/entities/user.entity';
import { TripMemberRole } from '../trip.enums';
import { Trip } from '../entities/trip.entity';
import { CoreSyncOutbox } from '../entities/core-sync-outbox.entity';
import { TripsService } from './trips.service';

const ME = 'gocity';
/**
 * `coreTripVersion` value meaning "sync stopped": the trip was deleted in SmartTravel. It is never
 * shared again (otherwise it would come back in SmartTravel as a new trip). `coreTripId` null with
 * `coreTripVersion` null means "not shared yet" and is retried.
 */
const SYNC_STOPPED = -1;

export type SharedTripView = Pick<TravelerCoreTrip, 'id' | 'title' | 'destination' | 'country' | 'startDate' | 'endDate' | 'travelers' | 'coverUrl' | 'notes' | 'budgetTotal' | 'currency' | 'platforms' | 'updatedAt'>;

/**
 * Trip sync with SmartTravel through TravelerCore ("Local trip ⇄ Core trip").
 * - `push` mirrors the common fields of a trip the user owns (after create/update).
 * - `pushDelete` tells Core the owner deleted it (SmartTravel then deletes its copy too).
 * - `pull` applies changes made in SmartTravel to linked trips and lists SmartTravel trips that are
 *   not in GoCity yet, which the traveler can `import`.
 * Only trips owned by users linked to a TravelerCore subject take part; Core outages never block GoCity.
 */
@Injectable()
export class TripCoreSyncService {
  private readonly logger = new Logger(TripCoreSyncService.name);
  /** Concurrent requests of one user share one sync run (no double imports). */
  private readonly pulling = new Map<number, Promise<SharedTripView[]>>();
  /** Core trips whose automatic import failed recently (retried after a while, not on every list). */
  private readonly importFailures = new Map<string, number>();
  private readonly publicApiUrl: string;

  constructor(
    private readonly core: TravelerCoreClient,
    private readonly tripsService: TripsService,
    private readonly places: PlacesService,
    @InjectRepository(Trip) private readonly trips: Repository<Trip>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CoreSyncOutbox) private readonly outbox: Repository<CoreSyncOutbox>,
    config: ConfigService,
  ) {
    this.publicApiUrl = (config.get<string>('API_PUBLIC_URL') || `http://localhost:${config.get<string>('PORT') ?? 3000}`).replace(/\/+$/, '');
  }

  onApplicationBootstrap() {
    const timer = setInterval(() => void this.retryQueued().catch((error) => this.logger.warn(`Core trip retry failed: ${(error as Error).message}`)), 30_000);
    timer.unref();
    void this.retryQueued();
  }

  /** Mirrors a trip to Core. Only the owner's trips are shared. Never throws. */
  async push(tripId: number): Promise<void> {
    if (!this.core.enabled) return;
    try {
      const trip = await this.trips.findOne({ where: { id: tripId }, relations: { coverMedia: true } });
      if (!trip || (!trip.coreTripId && trip.coreTripVersion === SYNC_STOPPED)) return;
      const subject = await this.subject(trip.ownerId);
      if (!subject) return;
      const shared = await this.core.tripsUpsert(subject, String(trip.id), this.toFields(trip));
      await this.trips.update(trip.id, { coreTripId: shared.id, coreTripVersion: shared.version });
    } catch (error) {
      this.logger.warn(`Could not share trip ${tripId} with TravelerCore: ${(error as Error).message}`);
      await this.queue(tripId, error);
    }
  }

  private async queue(localId: number, error: unknown) {
    const lastError = (error as Error).message.slice(0, 500);
    const nextAttemptAt = new Date(Date.now() + 30_000);
    const existing = await this.outbox.findOne({ where: { kind: 'trip', localId } });
    if (existing) {
      await this.outbox.update(existing.id, { attempts: existing.attempts + 1, nextAttemptAt, lastError });
    } else {
      await this.outbox.save(this.outbox.create({ kind: 'trip', localId, attempts: 1, nextAttemptAt, lastError }));
    }
  }

  private async retryQueued() {
    if (!this.core.enabled) return;
    const queued = await this.outbox.find({ where: { kind: 'trip', nextAttemptAt: LessThanOrEqual(new Date()) }, take: 50, order: { id: 'ASC' } });
    for (const item of queued) {
      await this.push(item.localId);
      const trip = await this.trips.findOne({ where: { id: item.localId }, select: { id: true, coreTripId: true } });
      if (trip?.coreTripId) await this.outbox.delete(item.id);
    }
  }

  /** Call before deleting a trip (needs its owner). Never throws. */
  async pushDelete(tripId: number): Promise<void> {
    if (!this.core.enabled) return;
    try {
      const trip = await this.trips.findOne({ where: { id: tripId }, select: { id: true, ownerId: true, coreTripId: true } });
      if (!trip?.coreTripId) return;
      const subject = await this.subject(trip.ownerId);
      if (subject) await this.core.tripsDelete(subject, String(trip.id));
    } catch (error) {
      this.logger.warn(`Could not remove shared trip for ${tripId}: ${(error as Error).message}`);
    }
  }

  /**
   * Applies SmartTravel changes to linked trips, retries trips never shared, and returns the
   * traveler's shared trips that GoCity does not have yet. Never throws.
   */
  async pull(userId: number): Promise<SharedTripView[]> {
    const running = this.pulling.get(userId);
    if (running) return running;
    const run = this.runPull(userId).finally(() => this.pulling.delete(userId));
    this.pulling.set(userId, run);
    return run;
  }

  private async runPull(userId: number): Promise<SharedTripView[]> {
    if (!this.core.enabled) { this.logger.warn('Trip sync is off: TRAVELER_CORE_URL or TRAVELER_CORE_CLIENT is not set'); return []; }
    try {
      const subject = await this.subject(userId);
      if (!subject) { this.logger.warn(`Trip sync skipped for user ${userId}: not linked to a Traveler account (sign out and sign in again)`); return []; }
      const shared = await this.core.tripsList(subject);
      const toAdd = shared.filter((t) => !t.localId && !t.deleted).length;
      this.logger.debug(`Trip sync user ${userId}: ${shared.length} shared trip(s) in TravelerCore, ${toAdd} not in GoCity yet`);
      const available: SharedTripView[] = [];
      for (const item of shared) {
        if (!item.localId) {
          if (!item.deleted) available.push(this.view(item));
          continue;
        }
        const local = await this.trips.findOne({ where: { id: Number(item.localId) } });
        if (!local) { await this.core.tripsUnlink(subject, item.localId).catch(() => undefined); continue; }
        if (item.deleted) {
          // Deleted in SmartTravel: delete it here too (only trips this user owns).
          await this.core.tripsUnlink(subject, item.localId).catch(() => undefined);
          await this.trips.update(local.id, { coreTripId: null, coreTripVersion: SYNC_STOPPED });
          if (local.ownerId === userId) await this.tripsService.remove(local.id).catch((error) => this.logger.warn(`Could not delete trip ${local.id} deleted in SmartTravel: ${(error as Error).message}`));
          continue;
        }
        if (item.version > (local.coreTripVersion ?? 0) && item.updatedBy !== ME) await this.apply(local, item);
        else if (local.coreTripId !== item.id) await this.trips.update(local.id, { coreTripId: item.id, coreTripVersion: item.version });
      }
      // Every trip is shared: SmartTravel trips not in GoCity yet are added automatically.
      const imported = new Set<string>();
      for (const item of shared.filter((t) => !t.localId && !t.deleted)) {
        if (await this.autoImport(userId, subject, item, shared)) imported.add(item.id);
      }
      // Trips that could not be shared earlier (Core down, created before SSO): try again.
      const unshared = await this.trips.find({ where: { ownerId: userId, coreTripId: IsNull(), coreTripVersion: IsNull() }, select: { id: true } });
      for (const trip of unshared) await this.push(trip.id);
      return available.filter((item) => !imported.has(item.id));
    } catch (error) {
      this.logger.warn(`Could not sync trips of user ${userId} with TravelerCore: ${(error as Error).message}`);
      return [];
    }
  }

  /** SmartTravel trips not in GoCity yet (always asks Core). */
  async available(userId: number): Promise<SharedTripView[]> {
    return this.pull(userId);
  }

  /** Creates a GoCity trip from a SmartTravel trip and links the two, so later edits sync both ways. */
  async import(userId: number, coreTripId: string): Promise<Trip> {
    const subject = await this.subject(userId);
    if (!subject) throw new BadRequestException('Connect your Traveler account first: sign out and sign in again with your email and password or Google.');
    const item = (await this.core.tripsList(subject)).find((t) => t.id === coreTripId && !t.deleted);
    if (!item) throw new NotFoundException('This trip is no longer available.');
    if (item.localId) throw new ConflictException('This trip is already in GoCity.');
    return this.importItem(userId, subject, item);
  }

  /**
   * Adds a SmartTravel trip to GoCity during `pull`. Never throws. Skips (and logs) a SmartTravel trip
   * that looks like a GoCity trip not linked to SmartTravel yet: the two are linked instead, so trips
   * are never doubled. Failures (e.g. city not found) retry a minute later.
   */
  private async autoImport(userId: number, subject: string, item: TravelerCoreTrip, shared: TravelerCoreTrip[]): Promise<boolean> {
    if (Date.now() - (this.importFailures.get(item.id) ?? 0) < 60_000) return false;
    try {
      const same = (a?: string | null, b?: string | null) => { const x = (a ?? '').trim().toLowerCase(); const y = (b ?? '').trim().toLowerCase(); return Boolean(x && y && (x === y || x.includes(y) || y.includes(x))); };
      const locals = await this.trips.find({ where: { ownerId: userId }, select: { id: true, name: true, city: true, startDate: true, endDate: true, coreTripId: true } });
      const twin = locals.find((t) => t.startDate === item.startDate && t.endDate === item.endDate
        && (same(t.city, item.destination) || same(t.name, item.title))
        && !shared.some((c) => c.id === t.coreTripId && c.platforms.some((p) => p !== ME)));
      if (twin) {
        // Same trip already here: link it instead of adding a copy. When both apps already shared
        // their own copy, the lower Core id is kept, so both apps make the same choice.
        const twinCore = shared.find((c) => c.id === twin.coreTripId);
        if (twinCore && twinCore.id < item.id) return false; // SmartTravel links its copy to ours
        if (twinCore) await this.core.tripsDelete(subject, String(twin.id)); // drop our duplicate
        const linked = await this.core.tripsLink(subject, item.id, String(twin.id));
        await this.trips.update(twin.id, { coreTripId: linked.id, coreTripVersion: linked.version });
        this.importFailures.delete(item.id);
        return true;
      }
      await this.importItem(userId, subject, item);
      this.importFailures.delete(item.id);
      return true;
    } catch (error) {
      this.importFailures.set(item.id, Date.now());
      this.logger.warn(`Could not add SmartTravel trip ${item.id}: ${(error as Error).message}`);
      return false;
    }
  }

  private async importItem(userId: number, subject: string, item: TravelerCoreTrip): Promise<Trip> {
    if (!item.startDate || !item.endDate) throw new BadRequestException('This trip has no dates yet. Add dates in SmartTravel first.');
    const city = await this.findCity(item);
    const travelers = Math.max(1, item.travelers || 1);
    const trip = await this.tripsService.create(userId, {
      name: item.title.slice(0, 150),
      startDate: item.startDate,
      endDate: item.endDate,
      travelersCount: travelers,
      cityPlaceId: city.placeId,
      city: city.name,
      ...(item.budgetTotal ? { budgetPerPerson: Math.round((item.budgetTotal / travelers) * 100) / 100 } : {}),
      ...(item.currency ? { currency: item.currency } : {}),
    } as never);
    let linked: TravelerCoreTrip;
    try {
      linked = await this.core.tripsLink(subject, item.id, String(trip.id));
    } catch (error) {
      // Never leave an unlinked copy behind (it would be shared back as a new trip).
      await this.tripsService.remove(trip.id).catch(() => this.trips.softDelete(trip.id));
      throw error;
    }
    await this.trips.update(trip.id, { coreTripId: linked.id, coreTripVersion: linked.version });
    return this.tripsService.findOne(trip.id, TripMemberRole.OWNER);
  }

  /** Applies a newer Core version to a linked GoCity trip; fields GoCity can't accept are skipped. */
  private async apply(local: Trip, item: TravelerCoreTrip) {
    const changes: Record<string, unknown> = {};
    if (item.title && item.title !== local.name) changes.name = item.title.slice(0, 150);
    if (item.travelers && item.travelers !== local.travelersCount) changes.travelersCount = item.travelers;
    if (item.startDate && item.endDate && (item.startDate !== local.startDate || item.endDate !== local.endDate)) {
      changes.startDate = item.startDate;
      changes.endDate = item.endDate;
    }
    if (item.budgetTotal != null && (!item.currency || item.currency === local.currency)) {
      changes.budgetPerPerson = Math.round((item.budgetTotal / Math.max(1, item.travelers || local.travelersCount)) * 100) / 100;
    }
    if (item.destination && item.destination.toLowerCase() !== (local.city ?? '').toLowerCase()) {
      const city = await this.findCity(item).catch(() => null);
      if (city) { changes.cityPlaceId = city.placeId; changes.city = city.name; }
    }
    if (Object.keys(changes).length) {
      try {
        // The normal update keeps GoCity's rules (dates vs. planned days, city coordinates).
        await this.tripsService.update(local.id, changes as never, TripMemberRole.OWNER);
      } catch (error) {
        this.logger.warn(`Trip ${local.id}: could not apply all SmartTravel changes (${(error as Error).message}); applying the simple ones`);
        const simple: Partial<Trip> = {};
        if (changes.name) simple.name = changes.name as string;
        if (changes.travelersCount) simple.travelersCount = changes.travelersCount as number;
        if (Object.keys(simple).length) await this.trips.update(local.id, simple);
      }
    }
    await this.trips.update(local.id, { coreTripId: item.id, coreTripVersion: item.version });
  }

  private async findCity(item: Pick<TravelerCoreTrip, 'destination' | 'country' | 'title'>) {
    // Try the most precise search first, then looser ones, so a trip is added whenever possible.
    const queries = [...new Set([
      [item.destination || item.title, item.country].filter(Boolean).join(', '),
      item.destination, item.title, item.country,
    ].filter((q): q is string => Boolean(q && q.trim())))];
    const query = queries[0] ?? '';
    for (const q of queries) {
      const [found] = await this.places.searchCities(q).catch(() => []);
      if (found) return found;
    }
    throw new BadRequestException(`We could not find "${query}" on the map. Create the trip in GoCity and pick the city.`);
  }

  private toFields(trip: Trip): TravelerCoreTripFields {
    const cover = trip.coverMedia?.url;
    return {
      title: trip.name,
      destination: trip.city ?? null,
      country: trip.country ?? null,
      startDate: trip.startDate,
      endDate: trip.endDate,
      travelers: trip.travelersCount,
      ...(cover ? { coverUrl: /^https?:\/\//.test(cover) ? cover : `${this.publicApiUrl}${cover}` } : {}),
      ...(trip.budgetPerPerson != null ? { budgetTotal: Math.round(trip.budgetPerPerson * trip.travelersCount * 100) / 100, currency: trip.currency } : {}),
    };
  }

  private view(item: TravelerCoreTrip): SharedTripView {
    const { id, title, destination, country, startDate, endDate, travelers, coverUrl, notes, budgetTotal, currency, platforms, updatedAt } = item;
    return { id, title, destination, country, startDate, endDate, travelers, coverUrl, notes, budgetTotal, currency, platforms, updatedAt };
  }

  /**
   * The trip's expenses from TravelerCore (added in SmartTravel). Read with the owner's account, as
   * the caller is already a member of the GoCity trip. `shared` is false when the trip is not in
   * TravelerCore (sync off, not shared yet, or stopped).
   */
  async tripExpenses(tripId: number): Promise<{ shared: boolean; coreTripId: string | null } & Partial<TravelerCoreTripExpenses>> {
    let trip = await this.trips.findOne({ where: { id: tripId }, select: { id: true, ownerId: true, coreTripId: true, coreTripVersion: true } });
    if (!trip) throw new NotFoundException('Trip not found');
    if (!this.core.enabled) return { shared: false, coreTripId: null };
    if (!trip.coreTripId && trip.coreTripVersion !== SYNC_STOPPED) {
      await this.push(trip.id);
      trip = (await this.trips.findOne({ where: { id: tripId }, select: { id: true, ownerId: true, coreTripId: true, coreTripVersion: true } }))!;
    }
    if (!trip.coreTripId) return { shared: false, coreTripId: null };
    const subject = await this.subject(trip.ownerId);
    if (!subject) return { shared: false, coreTripId: null };
    const result = await this.core.expensesForTrip(subject, trip.coreTripId);
    return { shared: true, coreTripId: trip.coreTripId, ...result };
  }

  private async subject(userId: number) {
    const user = await this.users.findOne({ where: { id: userId, travelerCoreSubject: Not(IsNull()) }, select: { id: true, travelerCoreSubject: true } });
    return user?.travelerCoreSubject ?? null;
  }
}
