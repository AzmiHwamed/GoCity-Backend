import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { Favorite, FavoriteType } from '../favorites/entities/favorite.entity';
import { Media, MediaType } from '../media/entities/media.entity';
import { MediaService } from '../media/media.service';
import { DeviceToken } from '../notifications/entities/device-token.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { PROGRAM_DOCUMENTS_DIR } from '../organizations/documents/document-file-type';
import { OrganizationProgramDocument } from '../organizations/documents/organization-program-document.entity';
import {
  OrganizationBooking,
  OrganizationBookingStatus,
} from '../organizations/entities/organization-booking.entity';
import { OrganizationProgramChatRead } from '../organizations/entities/organization-program-chat-read.entity';
import { OrganizationProgram } from '../organizations/entities/organization-program.entity';
import { IdeaVote } from '../trips/entities/idea-vote.entity';
import { TripActivity } from '../trips/entities/trip-activity.entity';
import { TripChatRead } from '../trips/entities/trip-chat-read.entity';
import { TripInvitation } from '../trips/entities/trip-invitation.entity';
import { TripMember } from '../trips/entities/trip-member.entity';
import { Trip } from '../trips/entities/trip.entity';
import { TripMemberRole } from '../trips/trip.enums';
import { User, UserRole } from './entities/user.entity';

/** Shown wherever something the person wrote is kept (chat messages, shared expenses…). */
export const DELETED_USER_FIRST_NAME = 'Deleted';
export const DELETED_USER_LAST_NAME = 'user';

export interface AccountDeletionResult {
  transferredTrips: { tripId: number; newOwnerId: number }[];
  deletedTrips: number[];
  deletedPrograms: number[];
}

/**
 * Deletes a user's own account.
 *
 * The users row stays as an anonymous tombstone (no name, a throwaway email, no password anyone
 * knows, soft-deleted), so rows other people still need keep a valid reference: program chat
 * messages show "Deleted user", shared trip expenses and ideas keep their history, and the
 * organizer keeps the payment records of a program. Everything personal is deleted, the real
 * email becomes free to register again, and the soft delete makes every existing token fail
 * (the JWT strategy no longer finds the user).
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);
  /** Where program documents are stored; overridable in tests. */
  documentsDir = PROGRAM_DOCUMENTS_DIR;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly media: MediaService,
  ) {}

  async deleteOwnAccount(userId: number, password: string): Promise<AccountDeletionResult> {
    const user = await this.users
      .createQueryBuilder('user')
      .addSelect('user.password')
      .where('user.id = :userId', { userId })
      .getOne();
    if (!user) throw new NotFoundException('This account no longer exists.');
    if (!password || !(await bcrypt.compare(password, user.password)))
      throw new BadRequestException('That password is incorrect.');
    // Keeps the platform from losing its last admin by accident; admins are removed by another admin.
    if (user.role === UserRole.ADMIN)
      throw new ConflictException(
        'Admin accounts can’t be deleted here. Ask another admin to remove it.',
      );
    if (user.role === UserRole.ORGANIZATION) await this.assertNoUpcomingParticipants(user.id);

    const mediaFiles: string[] = [];
    const documentFiles: string[] = [];
    const result = await this.dataSource.transaction(async (em) => {
      const trips = await this.handleTrips(em, user.id, mediaFiles);
      const programs =
        user.role === UserRole.ORGANIZATION
          ? await this.deletePrograms(em, user.id, mediaFiles, documentFiles)
          : [];
      await this.removePersonalData(em, user, mediaFiles);
      return { ...trips, deletedPrograms: programs };
    });

    // Files go only after the database changes are committed.
    await this.media.deleteStoredFiles(mediaFiles);
    await Promise.all(
      documentFiles.map((f) => unlink(join(this.documentsDir, f)).catch(() => undefined)),
    );
    // Sign-in/registration codes live in the auth module's own memory cache, keyed by the old
    // email; with the account gone they can't be used, and they expire on their own.
    this.logger.log(
      `User ${user.id} deleted their account (trips passed on: ${result.transferredTrips.length}, trips deleted: ${result.deletedTrips.length}, programs deleted: ${result.deletedPrograms.length})`,
    );
    return result;
  }

  /** An organization can't leave while people are booked on a program that hasn't happened yet. */
  private async assertNoUpcomingParticipants(organizationId: number) {
    const today = new Date().toISOString().slice(0, 10);
    const programs = await this.dataSource
      .getRepository(OrganizationProgram)
      .createQueryBuilder('program')
      .innerJoin(
        OrganizationBooking,
        'booking',
        'booking.program_id = program.id AND booking.status = :joined',
        {
          joined: OrganizationBookingStatus.JOINED,
        },
      )
      .select(['program.id', 'program.title'])
      .where('program.organization_id = :organizationId', { organizationId })
      // Programs without dates count as upcoming, as in "My programs".
      .andWhere(
        '(COALESCE(program.departure_end_date, program.departure_start_date) IS NULL OR COALESCE(program.departure_end_date, program.departure_start_date) >= :today)',
        { today },
      )
      .groupBy('program.id')
      .getMany();
    if (programs.length)
      throw new ConflictException(
        `Your organization still has participants on upcoming programs: ${programs.map((p) => `“${p.title}”`).join(', ')}. Cancel those programs or wait until they're over before deleting the account.`,
      );
  }

  /**
   * Trips the user owns pass to the member who joined earliest, or are deleted (with their
   * activities, expenses, tips and photos) when nobody else is in them. Memberships in other
   * people's trips are removed.
   */
  private async handleTrips(em: EntityManager, userId: number, mediaFiles: string[]) {
    const owned = await em.find(Trip, { where: { ownerId: userId }, select: { id: true } });
    const transferredTrips: { tripId: number; newOwnerId: number }[] = [];
    const deletedTrips: number[] = [];
    for (const { id: tripId } of owned) {
      const next = await em.findOne(TripMember, {
        where: { tripId, userId: In(await this.otherMemberIds(em, tripId, userId)) },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      if (next) {
        await em.update(Trip, { id: tripId }, { ownerId: next.userId });
        await em.update(TripMember, { id: next.id }, { role: TripMemberRole.OWNER });
        transferredTrips.push({ tripId, newOwnerId: next.userId });
      } else {
        await this.deleteTrip(em, tripId, mediaFiles);
        deletedTrips.push(tripId);
      }
    }
    await em.delete(TripMember, { userId });
    await em.delete(TripInvitation, { invitedById: userId });
    await em.delete(TripInvitation, { inviteeUserId: userId });
    return { transferredTrips, deletedTrips };
  }

  private async otherMemberIds(em: EntityManager, tripId: number, userId: number) {
    const rows = await em.find(TripMember, {
      where: { tripId },
      select: { id: true, userId: true },
    });
    const ids = rows.map((r) => r.userId).filter((id) => id !== userId);
    return ids.length ? ids : [0];
  }

  private async deleteTrip(em: EntityManager, tripId: number, mediaFiles: string[]) {
    const activities = await em.find(TripActivity, { where: { tripId }, select: { id: true } });
    const photos = await em.find(Media, {
      where: { type: MediaType.TRIP, entityId: tripId },
      select: { id: true, filename: true },
    });
    mediaFiles.push(...photos.map((m) => m.filename));
    if (photos.length)
      await em.delete(
        Media,
        photos.map((m) => m.id),
      );
    // Activities, expenses, ideas, tips, members, messages and invitations go with the trip.
    await em.delete(Trip, { id: tripId });
    await em.delete(Favorite, { type: FavoriteType.TRIP, targetId: String(tripId) });
    if (activities.length)
      await em.delete(Favorite, {
        type: FavoriteType.ACTIVITY,
        targetId: In(activities.map((a) => String(a.id))),
      });
  }

  /** An organization's programs go, with their documents, photos and chat (bookings and payments cascade). */
  private async deletePrograms(
    em: EntityManager,
    organizationId: number,
    mediaFiles: string[],
    documentFiles: string[],
  ) {
    const programs = await em.find(OrganizationProgram, {
      where: { organizationId },
      select: { id: true },
    });
    const ids = programs.map((p) => p.id);
    if (!ids.length) return [];
    const docs = await em.find(OrganizationProgramDocument, {
      where: { programId: In(ids) },
      select: { id: true, filename: true },
    });
    documentFiles.push(...docs.map((d) => d.filename));
    const files = await em.find(Media, {
      where: [
        { type: MediaType.PROGRAM, entityId: In(ids) },
        { type: MediaType.CHAT, entityId: In(ids) },
      ],
      select: { id: true, filename: true },
    });
    mediaFiles.push(...files.map((m) => m.filename));
    if (files.length)
      await em.delete(
        Media,
        files.map((m) => m.id),
      );
    await em.delete(OrganizationProgram, { id: In(ids) });
    await em.delete(Favorite, { type: FavoriteType.PROGRAM, targetId: In(ids.map(String)) });
    return ids;
  }

  private async removePersonalData(em: EntityManager, user: User, mediaFiles: string[]) {
    const userId = user.id;
    // Their own uploads: avatar, gallery photos, chat photos.
    const own = await em.find(Media, {
      where: { ownerId: userId },
      select: { id: true, filename: true },
    });
    mediaFiles.push(...own.map((m) => m.filename));
    await em.update(User, { id: userId }, { avatarId: null });
    if (own.length)
      await em.delete(
        Media,
        own.map((m) => m.id),
      );

    await em.delete(RefreshToken, { userId });
    await em.delete(Favorite, { userId });
    await em.delete(IdeaVote, { userId });
    await em.delete(Notification, { userId });
    await em.delete(DeviceToken, { userId });
    await em.delete(TripChatRead, { userId });
    await em.delete(OrganizationProgramChatRead, { userId });
    await em
      .createQueryBuilder()
      .delete()
      .from('user_interests')
      .where('user_id = :userId', { userId })
      .execute();
    // Places in programs are given up; the rows stay so the organizer's payment records still add up.
    await em.update(
      OrganizationBooking,
      { userId, status: OrganizationBookingStatus.JOINED },
      { status: OrganizationBookingStatus.LEFT, leftAt: new Date() },
    );

    await em.update(
      User,
      { id: userId },
      {
        firstName: DELETED_USER_FIRST_NAME,
        lastName: DELETED_USER_LAST_NAME,
        // Frees the real address; .invalid can never receive mail.
        email: `deleted-${userId}-${randomBytes(6).toString('hex')}@deleted.invalid`,
        password: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
        organizationName: null,
        organizationLocationName: null,
        organizationLatitude: null,
        organizationLongitude: null,
        homeAirportCode: null,
        phone: null,
        aboutMe: null,
        isActive: false,
        passwordChangedAt: new Date(),
        acceptedTermsVersion: null,
        acceptedTermsAt: null,
        acceptedPrivacyVersion: null,
        acceptedPrivacyAt: null,
      },
    );
    await em.softDelete(User, { id: userId });
  }
}
