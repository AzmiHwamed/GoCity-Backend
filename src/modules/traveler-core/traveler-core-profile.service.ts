import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { TravelerCoreClient, TravelerCoreProfile, TravelerCoreProfilePatch } from '../auth/traveler-core.client';

/** Don't ask Core for the profile more often than this per user (GET /me is called a lot). */
const PULL_INTERVAL_MS = 30_000;
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;

/**
 * Keeps the profile shared with SmartTravel through TravelerCore:
 * first/last name, photo, phone, preferred language and preferred currency.
 *
 * - `push` runs after the user edits their GoCity profile.
 * - `pull` runs when the profile is loaded (GET /me, sign-in) and applies changes made in
 *   SmartTravel. Core's `profileVersion` tells whether there is anything new.
 * Only users linked to a TravelerCore subject take part; Core outages never break GoCity.
 */
@Injectable()
export class TravelerCoreProfileService {
  private readonly logger = new Logger(TravelerCoreProfileService.name);
  private readonly lastPull = new Map<number, number>();
  /** Public origin of this API, used to turn GoCity avatar paths (/files/…) into absolute URLs. */
  private readonly publicApiUrl: string;

  constructor(
    private readonly core: TravelerCoreClient,
    @InjectRepository(User) private readonly users: Repository<User>,
    config: ConfigService,
  ) {
    this.publicApiUrl = (config.get<string>('API_PUBLIC_URL') || `http://localhost:${config.get<string>('PORT') ?? 3000}`).replace(/\/+$/, '');
  }

  /** Sends the user's current GoCity profile to Core. */
  async push(userId: number): Promise<void> {
    if (!this.core.enabled) return;
    try {
      const user = await this.load(userId);
      if (!user?.travelerCoreSubject) return;
      const profile = await this.core.updateProfile(user.travelerCoreSubject, this.toPatch(user));
      await this.users.update(userId, { travelerCoreProfileVersion: profile.profileVersion });
      this.lastPull.set(userId, Date.now());
    } catch (error) {
      this.logger.warn(`Could not share the profile of user ${userId}: ${(error as Error).message}`);
    }
  }

  /**
   * Applies profile changes made in SmartTravel. When Core has no shared profile yet, this
   * user's GoCity profile becomes the shared one. `force` skips the per-user throttle.
   */
  async pull(userId: number, force = false): Promise<void> {
    if (!this.core.enabled) return;
    const last = this.lastPull.get(userId) ?? 0;
    if (!force && Date.now() - last < PULL_INTERVAL_MS) return;
    this.lastPull.set(userId, Date.now());
    try {
      const user = await this.load(userId);
      if (!user?.travelerCoreSubject) return;
      const profile = await this.core.getProfile(user.travelerCoreSubject);
      if (profile.profileVersion === 0) return this.push(userId);
      if (profile.profileVersion <= (user.travelerCoreProfileVersion ?? 0)) return;
      await this.users.update(userId, { ...this.fromProfile(user, profile), travelerCoreProfileVersion: profile.profileVersion });
    } catch (error) {
      this.logger.warn(`Could not load the shared profile of user ${userId}: ${(error as Error).message}`);
    }
  }

  private load(userId: number) {
    return this.users.findOne({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, phone: true, preferredLanguage: true, preferredCurrency: true, sharedPhotoUrl: true, avatarId: true, travelerCoreSubject: true, travelerCoreProfileVersion: true },
      relations: { avatar: true },
    });
  }

  /** The photo GoCity shows for this user, as an absolute URL. */
  private photoUrl(user: User): string | null {
    if (user.avatar?.url) return /^https?:\/\//.test(user.avatar.url) ? user.avatar.url : `${this.publicApiUrl}${user.avatar.url}`;
    return user.sharedPhotoUrl ?? null;
  }

  private toPatch(user: User): TravelerCoreProfilePatch {
    return {
      firstName: user.firstName || null,
      lastName: user.lastName || null,
      phone: user.phone || null,
      language: user.preferredLanguage || null,
      currency: user.preferredCurrency || null,
      photoUrl: this.photoUrl(user),
    };
  }

  private fromProfile(user: User, profile: TravelerCoreProfile): Partial<User> {
    const changes: Partial<User> = {};
    if (profile.firstName?.trim()) changes.firstName = profile.firstName.trim().slice(0, 100);
    if (profile.lastName?.trim()) changes.lastName = profile.lastName.trim().slice(0, 100);
    if (profile.phone !== undefined) changes.phone = profile.phone?.slice(0, 30) ?? null;
    if (profile.language && LANGUAGE_CODE.test(profile.language)) changes.preferredLanguage = profile.language;
    if (profile.currency && /^[A-Za-z]{3}$/.test(profile.currency)) changes.preferredCurrency = profile.currency.toUpperCase();
    // A different photo was set (or removed) in SmartTravel: show it instead of the GoCity avatar.
    if ((profile.photoUrl ?? null) !== this.photoUrl(user)) {
      changes.sharedPhotoUrl = profile.photoUrl ?? null;
      changes.avatarId = null;
    }
    return changes;
  }
}
