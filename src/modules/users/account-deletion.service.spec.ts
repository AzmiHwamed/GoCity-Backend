import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { Favorite, FavoriteType } from '../favorites/entities/favorite.entity';
import { Media, MediaType } from '../media/entities/media.entity';
import { DeviceToken } from '../notifications/entities/device-token.entity';
import { Notification } from '../notifications/entities/notification.entity';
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
import { AccountDeletionService } from './account-deletion.service';
import { User, UserRole } from './entities/user.entity';

const ME = 9;
const PASSWORD = 'Correct-horse-1';

type Call = [string, unknown, ...unknown[]];

/**
 * A fake EntityManager over a few in-memory tables. It records every write so each test can
 * check what deleting an account did.
 */
function setup({
  role = UserRole.USER,
  tables = {} as Record<string, Record<string, unknown>[]>,
  upcoming = [] as { id: number; title: string }[],
} = {}) {
  const calls: Call[] = [];
  const name = (entity: unknown) => (entity as { name: string }).name;
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      const op = v as { _type?: string; _value?: unknown[] };
      return op && op._type === 'in' ? (op._value as unknown[]).includes(row[k]) : row[k] === v;
    });
  const rows = (entity: unknown, where: unknown) => {
    const list = tables[name(entity)] ?? [];
    const clauses = (Array.isArray(where) ? where : [where ?? {}]) as Record<string, unknown>[];
    return list.filter((row) => clauses.some((c) => matches(row, c)));
  };
  const em = {
    find: jest.fn(async (entity, opts) => rows(entity, opts?.where)),
    findOne: jest.fn(async (entity, opts) => {
      const found = rows(entity, opts?.where);
      return (
        [...found].sort((a, b) => (a.createdAt as number) - (b.createdAt as number))[0] ?? null
      );
    }),
    update: jest.fn(async (entity, where, set) => {
      calls.push(['update', name(entity), where, set]);
    }),
    delete: jest.fn(async (entity, where) => {
      calls.push(['delete', name(entity), where]);
    }),
    softDelete: jest.fn(async (entity, where) => {
      calls.push(['softDelete', name(entity), where]);
    }),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, jest.Mock> = {};
      for (const m of ['delete', 'from', 'where'])
        qb[m] = jest.fn((arg) => {
          if (m === 'from') calls.push(['delete', arg]);
          return qb;
        });
      qb.execute = jest.fn(async () => undefined);
      return qb;
    }),
  };
  const conflictQb: Record<string, jest.Mock> = {};
  for (const m of ['innerJoin', 'select', 'where', 'andWhere', 'groupBy'])
    conflictQb[m] = jest.fn(() => conflictQb);
  conflictQb.getMany = jest.fn(async () => upcoming);
  const dataSource = {
    transaction: jest.fn(async (fn) => fn(em)),
    getRepository: jest.fn(() => ({ createQueryBuilder: () => conflictQb })),
  };
  const user = { id: ME, email: 'me@example.test', role, password: bcrypt.hashSync(PASSWORD, 4) };
  const users = {
    createQueryBuilder: () => ({
      addSelect() {
        return this;
      },
      where() {
        return this;
      },
      getOne: async () => user,
    }),
  };
  const media = { deleteStoredFiles: jest.fn(async (...files: [string[]]) => files && undefined) };
  const service = new AccountDeletionService(users as never, dataSource as never, media as never);
  service.documentsDir = mkdtempSync(join(tmpdir(), 'account-deletion-'));
  const writes = (entity: string) => calls.filter((c) => c[1] === entity);
  return { service, calls, writes, media, dataSource, em };
}

describe('AccountDeletionService', () => {
  it('refuses a wrong or missing password and changes nothing', async () => {
    const { service, dataSource } = setup();
    await expect(service.deleteOwnAccount(ME, 'wrong')).rejects.toThrow(
      new BadRequestException('That password is incorrect.'),
    );
    await expect(service.deleteOwnAccount(ME, '')).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('deletes a trip nobody else is in, with its photos and the favorites pointing at it', async () => {
    const ctx = setup({
      tables: {
        [Trip.name]: [{ id: 1, ownerId: ME }],
        [TripMember.name]: [{ id: 10, tripId: 1, userId: ME, createdAt: 1 }],
        [TripActivity.name]: [{ id: 100, tripId: 1 }],
        [Media.name]: [{ id: 50, type: MediaType.TRIP, entityId: 1, filename: 'trip.jpg' }],
      },
    });
    const result = await ctx.service.deleteOwnAccount(ME, PASSWORD);
    expect(result).toMatchObject({ deletedTrips: [1], transferredTrips: [] });
    expect(ctx.writes(Trip.name)).toContainEqual(['delete', Trip.name, { id: 1 }]);
    expect(ctx.writes(Favorite.name)).toEqual(
      expect.arrayContaining([
        ['delete', Favorite.name, { type: FavoriteType.TRIP, targetId: '1' }],
        ['delete', Favorite.name, expect.objectContaining({ type: FavoriteType.ACTIVITY })],
      ]),
    );
    expect(ctx.media.deleteStoredFiles).toHaveBeenCalledWith(expect.arrayContaining(['trip.jpg']));
  });

  it('passes a shared trip to the member who joined earliest, as owner', async () => {
    const ctx = setup({
      tables: {
        [Trip.name]: [{ id: 2, ownerId: ME }],
        [TripMember.name]: [
          { id: 20, tripId: 2, userId: ME, createdAt: 1 },
          { id: 22, tripId: 2, userId: 33, createdAt: 5 },
          { id: 21, tripId: 2, userId: 31, createdAt: 3 },
        ],
      },
    });
    const result = await ctx.service.deleteOwnAccount(ME, PASSWORD);
    expect(result).toMatchObject({
      transferredTrips: [{ tripId: 2, newOwnerId: 31 }],
      deletedTrips: [],
    });
    expect(ctx.writes(Trip.name)).toEqual([['update', Trip.name, { id: 2 }, { ownerId: 31 }]]);
    expect(ctx.writes(TripMember.name)).toEqual([
      ['update', TripMember.name, { id: 21 }, { role: TripMemberRole.OWNER }],
      ['delete', TripMember.name, { userId: ME }],
    ]);
  });

  it('removes memberships, invitations and every piece of personal data, and anonymizes the user', async () => {
    const ctx = setup({
      tables: { [Media.name]: [{ id: 7, ownerId: ME, filename: 'avatar.png' }] },
    });
    await ctx.service.deleteOwnAccount(ME, PASSWORD);
    for (const entity of [
      RefreshToken,
      Favorite,
      IdeaVote,
      Notification,
      DeviceToken,
      TripChatRead,
      OrganizationProgramChatRead,
    ])
      expect(ctx.writes(entity.name)).toContainEqual(['delete', entity.name, { userId: ME }]);
    expect(ctx.writes(TripMember.name)).toContainEqual(['delete', TripMember.name, { userId: ME }]);
    expect(ctx.writes(TripInvitation.name)).toEqual([
      ['delete', TripInvitation.name, { invitedById: ME }],
      ['delete', TripInvitation.name, { inviteeUserId: ME }],
    ]);
    expect(ctx.calls).toContainEqual(['delete', 'user_interests']);
    expect(ctx.writes(Media.name)).toContainEqual(['delete', Media.name, [7]]);
    // Program places are given up; the rows stay for the organizer's payment records.
    expect(ctx.writes(OrganizationBooking.name)).toEqual([
      [
        'update',
        OrganizationBooking.name,
        { userId: ME, status: OrganizationBookingStatus.JOINED },
        { status: OrganizationBookingStatus.LEFT, leftAt: expect.any(Date) },
      ],
    ]);
    const anonymized = ctx
      .writes(User.name)
      .find((c) => c[0] === 'update' && (c[3] as { email?: string }).email)![3] as Record<
      string,
      unknown
    >;
    expect(anonymized).toMatchObject({
      firstName: 'Deleted',
      lastName: 'user',
      phone: null,
      aboutMe: null,
      isActive: false,
      acceptedTermsVersion: null,
    });
    expect(anonymized.email).toMatch(/^deleted-9-[0-9a-f]+@deleted\.invalid$/);
    expect(await bcrypt.compare(PASSWORD, anonymized.password as string)).toBe(false);
    expect(ctx.writes(User.name)).toContainEqual(['softDelete', User.name, { id: ME }]);
    // Files only after the transaction: the avatar is among them.
    expect(ctx.media.deleteStoredFiles).toHaveBeenCalledWith(['avatar.png']);
  });

  it('refuses admin accounts', async () => {
    const ctx = setup({ role: UserRole.ADMIN });
    await expect(ctx.service.deleteOwnAccount(ME, PASSWORD)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses an organization while an upcoming program has participants', async () => {
    const ctx = setup({ role: UserRole.ORGANIZATION, upcoming: [{ id: 4, title: 'Medina walk' }] });
    const attempt = ctx.service.deleteOwnAccount(ME, PASSWORD);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(ctx.service.deleteOwnAccount(ME, PASSWORD)).rejects.toThrow(/“Medina walk”/);
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('otherwise deletes the organization’s programs with their photos, chat photos and stored documents', async () => {
    const ctx = setup({
      role: UserRole.ORGANIZATION,
      tables: {
        [OrganizationProgram.name]: [{ id: 4, organizationId: ME }],
        [OrganizationProgramDocument.name]: [{ id: 1, programId: 4, filename: 'waiver.pdf' }],
        [Media.name]: [
          { id: 60, type: MediaType.PROGRAM, entityId: 4, filename: 'cover.jpg' },
          { id: 61, type: MediaType.CHAT, entityId: 4, filename: 'chat.jpg' },
        ],
      },
    });
    writeFileSync(join(ctx.service.documentsDir, 'waiver.pdf'), '%PDF-1.4');
    const result = await ctx.service.deleteOwnAccount(ME, PASSWORD);
    expect(result.deletedPrograms).toEqual([4]);
    expect(ctx.writes(OrganizationProgram.name)).toEqual([
      ['delete', OrganizationProgram.name, expect.anything()],
    ]);
    expect(ctx.writes(Favorite.name)).toContainEqual([
      'delete',
      Favorite.name,
      expect.objectContaining({ type: FavoriteType.PROGRAM }),
    ]);
    expect(ctx.media.deleteStoredFiles).toHaveBeenCalledWith(
      expect.arrayContaining(['cover.jpg', 'chat.jpg']),
    );
    expect(existsSync(join(ctx.service.documentsDir, 'waiver.pdf'))).toBe(false);
    rmSync(ctx.service.documentsDir, { recursive: true, force: true });
  });

  it('keeps everything when the database work fails, and deletes no files', async () => {
    const ctx = setup({
      tables: { [Media.name]: [{ id: 7, ownerId: ME, filename: 'avatar.png' }] },
    });
    ctx.em.softDelete.mockRejectedValueOnce(new Error('db down'));
    await expect(ctx.service.deleteOwnAccount(ME, PASSWORD)).rejects.toThrow('db down');
    expect(ctx.media.deleteStoredFiles).not.toHaveBeenCalled();
  });
});

describe('JwtStrategy after an account is deleted', () => {
  it('rejects a token whose user no longer exists (soft-deleted users are not found)', async () => {
    const usersService = { findById: jest.fn(async () => null) };
    const strategy = new JwtStrategy(
      { getOrThrow: () => 'secret' } as never,
      usersService as never,
    );
    await expect(
      strategy.validate({ sub: ME, email: 'me@example.test', role: UserRole.USER } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
