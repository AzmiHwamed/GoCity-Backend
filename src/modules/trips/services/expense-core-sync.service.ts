import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { TravelerCoreClient, TravelerCoreExpense } from '../../auth/traveler-core.client';
import { User } from '../../users/entities/user.entity';
import { TripExpense } from '../entities/trip-expense.entity';
import { TripMember } from '../entities/trip-member.entity';
import { Trip } from '../entities/trip.entity';
import { CoreSyncOutbox } from '../entities/core-sync-outbox.entity';
import { ExpenseCategory } from '../trip.enums';
import { roundMoney } from '../trip.utils';
import { TripCoreSyncService } from './trip-core-sync.service';

const ME = 'gocity';

/**
 * Expense sync with SmartTravel through TravelerCore ("Local expense ⇄ Core expense").
 * - GoCity expenses (origin null) are mirrored to Core after every change, and on the next
 *   `syncTrip` when that failed or the row changed elsewhere (e.g. the hotel stay follows the dates).
 * - Expenses added in SmartTravel (e.g. a scanned receipt) are copied into the trip's expenses with
 *   `origin = 'smarttravel'`. They are read-only here; they change or disappear when SmartTravel
 *   changes or deletes them.
 * Core outages never block GoCity.
 */
@Injectable()
export class ExpenseCoreSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExpenseCoreSyncService.name);
  /** Concurrent requests for one trip share one sync run. */
  private readonly running = new Map<number, Promise<void>>();
  private readonly lastRun = new Map<number, number>();

  constructor(
    private readonly core: TravelerCoreClient,
    private readonly dataSource: DataSource,
    @InjectRepository(TripExpense) private readonly expenses: Repository<TripExpense>,
    @InjectRepository(Trip) private readonly trips: Repository<Trip>,
    @InjectRepository(TripMember) private readonly members: Repository<TripMember>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CoreSyncOutbox) private readonly outbox: Repository<CoreSyncOutbox>,
    private readonly tripSync: TripCoreSyncService,
  ) {}

  /**
   * One idempotent catch-up after boot. This migrates expenses created before
   * centralized expenses were enabled (or while Core was unavailable).
   */
  onApplicationBootstrap() {
    const timer = setTimeout(() => void this.backfillExisting().catch((error) => this.logger.warn(`Centralized expense backfill skipped: ${(error as Error).message}`)), 2_000);
    timer.unref();
    const retryTimer = setInterval(() => void this.retryQueued().catch((error) => this.logger.warn(`Core expense retry failed: ${(error as Error).message}`)), 30_000);
    retryTimer.unref();
    void this.retryQueued();
  }

  private async backfillExisting() {
    if (!this.core.enabled) return;
    const rows = await this.expenses
      .createQueryBuilder('e')
      .select('DISTINCT e.trip_id', 'tripId')
      .where('e.origin IS NULL AND (e.core_synced_at IS NULL OR e.updated_at > e.core_synced_at)')
      .getRawMany<{ tripId: number }>();
    for (const { tripId } of rows) {
      // Legacy trips predate Core: establish their Core link before replaying expenses.
      await this.tripSync.push(Number(tripId));
      await this.syncTrip(Number(tripId), true);
    }
    if (rows.length) this.logger.log(`Backfilled centralized expenses for ${rows.length} GoCity trip(s).`);
  }

  /** Mirrors one GoCity expense to Core. Never throws. */
  async push(expenseId: number): Promise<void> {
    if (!this.core.enabled) return;
    try {
      const expense = await this.expenses.findOne({ where: { id: expenseId } });
      if (!expense || expense.origin) return;
      const trip = await this.trips.findOne({ where: { id: expense.tripId }, select: { id: true, ownerId: true, coreTripId: true, currency: true, startDate: true } });
      if (!trip?.coreTripId) return; // not shared yet: sent by syncTrip once it is
      const subject = (expense.createdById ? await this.subject(expense.createdById) : null) ?? (await this.subject(trip.ownerId));
      if (!subject) return;
      const shared = await this.core.expensesUpsert(subject, String(expense.id), {
        tripId: trip.coreTripId,
        amount: Number(expense.amount),
        currency: expense.currency ?? trip.currency ?? null,
        category: expense.category,
        description: expense.title,
        shop: null,
        // No date typed in: the day it was added (not the trip start, which may be weeks away).
        spentAt: expense.date ? new Date(`${expense.date}T12:00:00Z`).toISOString() : new Date(expense.createdAt).toISOString(),
      });
      // updated_at = updated_at keeps the row's own timestamp; core_synced_at = it marks "sent".
      await this.dataSource.query(
        'UPDATE `trip_expenses` SET `core_expense_id` = ?, `core_expense_version` = ?, `updated_at` = `updated_at`, `core_synced_at` = `updated_at` WHERE `id` = ?',
        [shared.id, shared.version, expense.id],
      );
    } catch (error) {
      this.logger.warn(`Expense #${expenseId} not sent to TravelerCore yet: ${(error as Error).message}`);
      await this.queue(expenseId, error);
    }
  }

  private async queue(localId: number, error: unknown) {
    const lastError = (error as Error).message.slice(0, 500);
    const nextAttemptAt = new Date(Date.now() + 30_000);
    const existing = await this.outbox.findOne({ where: { kind: 'expense', localId } });
    if (existing) {
      await this.outbox.update(existing.id, { attempts: existing.attempts + 1, nextAttemptAt, lastError });
    } else {
      await this.outbox.save(this.outbox.create({ kind: 'expense', localId, attempts: 1, nextAttemptAt, lastError }));
    }
  }

  private async retryQueued() {
    if (!this.core.enabled) return;
    const queued = await this.outbox.find({ where: { kind: 'expense', nextAttemptAt: LessThanOrEqual(new Date()) }, take: 50, order: { id: 'ASC' } });
    for (const item of queued) {
      await this.push(item.localId);
      const expense = await this.expenses.findOne({ where: { id: item.localId }, select: { id: true, coreSyncedAt: true } });
      if (expense?.coreSyncedAt) await this.outbox.delete(item.id);
    }
  }

  /** A GoCity expense is about to be deleted. Never throws (syncTrip cleans up later). */
  async pushDelete(expense: Pick<TripExpense, 'id' | 'origin' | 'createdById' | 'tripId'>): Promise<void> {
    if (!this.core.enabled || expense.origin) return;
    try {
      const trip = await this.trips.findOne({ where: { id: expense.tripId }, select: { id: true, ownerId: true } });
      const subject = (expense.createdById ? await this.subject(expense.createdById) : null) ?? (trip ? await this.subject(trip.ownerId) : null);
      if (subject) await this.core.expensesDelete(subject, String(expense.id));
    } catch (error) {
      this.logger.warn(`Deleted expense #${expense.id} still in TravelerCore: ${(error as Error).message}`);
    }
  }

  /**
   * Brings the trip's expenses in line with Core: imports/updates/removes SmartTravel expenses,
   * sends GoCity expenses not sent yet, removes Core copies of deleted GoCity expenses.
   * At most every 10 s per trip unless `force`. Never throws.
   */
  syncTrip(tripId: number, force = false): Promise<void> {
    if (!this.core.enabled) return Promise.resolve();
    const current = this.running.get(tripId);
    if (current) return current;
    if (!force && Date.now() - (this.lastRun.get(tripId) ?? 0) < 10_000) return Promise.resolve();
    this.lastRun.set(tripId, Date.now());
    const run = this.runSync(tripId)
      .catch((error) => this.logger.warn(`Expense sync for trip #${tripId} stopped early: ${(error as Error).message}`))
      .finally(() => this.running.delete(tripId));
    this.running.set(tripId, run);
    return run;
  }

  private async runSync(tripId: number) {
    const trip = await this.trips.findOne({ where: { id: tripId }, select: { id: true, ownerId: true, coreTripId: true, startDate: true, endDate: true } });
    if (!trip?.coreTripId) return;
    const subject = await this.subject(trip.ownerId);
    if (!subject) return;

    // GoCity → Core: rows never sent, or changed since they were sent.
    const dirty = await this.expenses
      .createQueryBuilder('e')
      .select('e.id', 'id')
      .where('e.trip_id = :tripId AND e.origin IS NULL AND (e.core_synced_at IS NULL OR e.updated_at > e.core_synced_at)', { tripId })
      .getRawMany<{ id: number }>();
    for (const { id } of dirty) await this.push(Number(id));

    const shared = await this.core.expensesForTrip(subject, trip.coreTripId);
    const remote = shared.expenses ?? [];

    // Core copies of GoCity expenses deleted here (e.g. the hotel stay was cleared).
    const localIds = new Set((await this.expenses.find({ where: { tripId, origin: IsNull() }, select: { id: true } })).map((e) => String(e.id)));
    for (const e of remote) {
      if (e.platform === ME && !localIds.has(e.localId)) await this.core.expensesDelete(subject, e.localId).catch(() => undefined);
    }

    // Core → GoCity: expenses added in the other apps.
    const others = remote.filter((e) => e.platform !== ME);
    const imported = await this.expenses.find({ where: { tripId, origin: Not(IsNull()) } });
    const byCoreId = new Map(imported.map((e) => [e.coreExpenseId, e]));
    const payers = await this.payersBySubject(tripId, others);
    let added = 0, changed = 0, removed = 0;
    for (const e of others) {
      const local = byCoreId.get(e.id);
      if (local && local.coreExpenseVersion === e.version) continue;
      const fields = this.toLocal(e, trip, payers.get(e.ownerSubject ?? '') ?? null);
      if (local) {
        await this.expenses.update({ id: local.id }, fields);
        changed++;
      } else {
        await this.expenses.save(this.expenses.create({ ...fields, tripId, createdById: null, isHotelStay: false, pricePerNight: null, autoNights: false }));
        added++;
      }
    }
    const remoteIds = new Set(others.map((e) => e.id));
    const gone = imported.filter((e) => !e.coreExpenseId || !remoteIds.has(e.coreExpenseId));
    if (gone.length) {
      await this.expenses.delete({ id: In(gone.map((e) => e.id)) });
      removed = gone.length;
    }
    if (added || changed || removed || dirty.length) {
      this.logger.debug(`Expense sync trip #${tripId}: sent ${dirty.length}, added ${added}, updated ${changed}, removed ${removed}`);
    }
  }

  private toLocal(e: TravelerCoreExpense, trip: Pick<Trip, 'startDate'>, paidById: number | null): Partial<TripExpense> {
    const title = (e.shop || e.description || e.category || 'Expense').trim().slice(0, 150);
    const notes = [e.shop && e.description && e.description !== e.shop ? e.description : null, e.scanned ? 'Scanned receipt (SmartTravel)' : 'Added in SmartTravel']
      .filter(Boolean)
      .join(' · ')
      .slice(0, 500);
    return {
      title,
      amount: roundMoney(Number(e.amount) || 0),
      currency: e.currency ?? null,
      category: this.category(e.category),
      date: e.spentAt ? new Date(e.spentAt).toISOString().slice(0, 10) : trip.startDate,
      notes,
      paidById,
      origin: e.platform,
      coreExpenseId: e.id,
      coreExpenseVersion: e.version,
    };
  }

  /** SmartTravel categories are the traveler's own names; map them onto GoCity's fixed list. */
  private category(name: string | null): ExpenseCategory {
    const value = (name ?? '').toLowerCase();
    if ((Object.values(ExpenseCategory) as string[]).includes(value)) return value as ExpenseCategory;
    if (/hotel|accommodation|lodging|airbnb|hostel|stay/.test(value)) return ExpenseCategory.HOTEL;
    if (/transport|taxi|uber|bus|train|metro|flight|fuel|gas|parking|car/.test(value)) return ExpenseCategory.TRANSPORT;
    if (/food|restaurant|cafe|coffee|grocer|meal|drink|bar|dining|snack/.test(value)) return ExpenseCategory.FOOD;
    if (/shop|cloth|souvenir|gift|market|store/.test(value)) return ExpenseCategory.SHOPPING;
    if (/activit|ticket|museum|tour|entertain|attraction/.test(value)) return ExpenseCategory.ACTIVITY;
    return ExpenseCategory.OTHER;
  }

  /** GoCity members of the trip, by TravelerCore subject (who paid an imported expense). */
  private async payersBySubject(tripId: number, items: TravelerCoreExpense[]) {
    const subjects = [...new Set(items.map((e) => e.ownerSubject).filter((s): s is string => !!s))];
    const map = new Map<string, number>();
    if (!subjects.length) return map;
    const users = await this.users.find({ where: { travelerCoreSubject: In(subjects) }, select: { id: true, travelerCoreSubject: true } });
    for (const user of users) {
      if (user.travelerCoreSubject && (await this.members.exists({ where: { tripId, userId: user.id } }))) map.set(user.travelerCoreSubject, user.id);
    }
    return map;
  }

  private async subject(userId: number) {
    const user = await this.users.findOne({ where: { id: userId, travelerCoreSubject: Not(IsNull()) }, select: { id: true, travelerCoreSubject: true } });
    return user?.travelerCoreSubject ?? null;
  }
}
