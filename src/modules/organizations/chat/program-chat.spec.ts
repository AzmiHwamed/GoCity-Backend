import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LessThan } from 'typeorm';
import { OrganizationBookingStatus } from '../entities/organization-booking.entity';
import { ProgramChatGateway } from './program-chat.gateway';
import { ProgramChatMembership } from './program-chat-membership';
import { CHAT_NOTIFY_INTERVAL_MS, ProgramChatService } from './program-chat.service';

const PROGRAM = { id: 7, organizationId: 50, title: 'Medina walk' };
const ORGANIZER = 50;
const PARTICIPANT = 9;
const OTHER_PARTICIPANT = 11;
const STRANGER = 99;

function membership(joined: number[] = [PARTICIPANT, OTHER_PARTICIPANT]) {
  const programs = {
    findOne: jest.fn(async ({ where }) => (where.id === PROGRAM.id ? PROGRAM : null)),
    exists: jest.fn(async ({ where }) => where.id === PROGRAM.id),
  };
  const bookings = {
    exists: jest.fn(
      async ({ where }) =>
        where.status === OrganizationBookingStatus.JOINED && joined.includes(where.userId),
    ),
    find: jest.fn(async () => joined.map((userId, i) => ({ id: i + 1, userId }))),
  };
  return { membership: new ProgramChatMembership(programs as never, bookings as never), bookings };
}

describe('ProgramChatMembership', () => {
  it('lets the organizer and current participants in, and marks the organizer', async () => {
    const { membership: m } = membership();
    await expect(m.check(7, ORGANIZER)).resolves.toEqual({ program: PROGRAM, isOrganizer: true });
    await expect(m.check(7, PARTICIPANT)).resolves.toEqual({
      program: PROGRAM,
      isOrganizer: false,
    });
  });

  it('keeps out people who never joined or who left', async () => {
    const { membership: m, bookings } = membership();
    await expect(m.check(7, STRANGER)).resolves.toBeNull();
    // Only a JOINED booking counts, so a booking with status "left" is refused.
    expect(bookings.exists).toHaveBeenCalledWith({
      where: { programId: 7, userId: STRANGER, status: OrganizationBookingStatus.JOINED },
    });
    await expect(m.assert(7, STRANGER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.assert(404, PARTICIPANT)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists the organizer and every current participant as members', async () => {
    await expect(membership().membership.memberIds(PROGRAM as never)).resolves.toEqual([
      ORGANIZER,
      PARTICIPANT,
      OTHER_PARTICIPANT,
    ]);
  });
});

function chatSetup(connected: number[] = []) {
  const { membership: m } = membership();
  let nextId = 100;
  const stored: Record<string, unknown>[] = [];
  const author = (id: number) => ({
    id,
    firstName: id === ORGANIZER ? 'Org' : `User${id}`,
    lastName: 'X',
    organizationName: id === ORGANIZER ? 'Medina Tours' : null,
    avatar: null,
  });
  const messages = {
    create: jest.fn((v) => v),
    save: jest.fn(async (v) => {
      const row = { id: ++nextId, createdAt: new Date(), ...v };
      stored.push(row);
      return row;
    }),
    findOne: jest.fn(async ({ where }) => {
      const row = stored.find((r) => r.id === where.id) as { authorId: number } | undefined;
      return row ? { ...row, author: author(row.authorId), program: PROGRAM, image: null } : null;
    }),
    find: jest.fn(async () => []),
    delete: jest.fn(async () => undefined),
    createQueryBuilder: jest.fn(),
  };
  const reads = {
    findOne: jest.fn(async () => null),
    save: jest.fn(async (v) => v),
    create: jest.fn((v) => v),
  };
  const gateway = {
    emitMessage: jest.fn(),
    emitDeleted: jest.fn(),
    connectedUserIds: jest.fn(async () => new Set(connected)),
    evict: jest.fn(),
  };
  const notifications = { create: jest.fn(async (...args: [number, unknown]) => ({ args })) };
  const media = {
    assertValidImage: jest.fn(),
    upload: jest.fn(async () => ({ id: 5, url: '/uploads/a.jpg' })),
    deleteMedia: jest.fn(),
  };
  const service = new ProgramChatService(
    messages as never,
    reads as never,
    m,
    gateway as never,
    notifications as never,
    media as never,
  );
  jest.spyOn(service, 'unreadCount').mockResolvedValue(0);
  return { service, messages, reads, gateway, notifications, media };
}

describe('ProgramChatService', () => {
  it('sends a participant message live to the room and marks the author as organizer or not', async () => {
    const { service, gateway } = chatSetup();
    const sent = await service.send(7, PARTICIPANT, '  hello all  ');
    expect(sent).toMatchObject({
      content: 'hello all',
      authorId: PARTICIPANT,
      isOrganizer: false,
      image: null,
    });
    expect(gateway.emitMessage).toHaveBeenCalledWith(7, sent);
    await expect(service.send(7, ORGANIZER, 'Meet at 9')).resolves.toMatchObject({
      isOrganizer: true,
      author: { organizationName: 'Medina Tours' },
    });
  });

  it('refuses non-members and empty messages', async () => {
    const { service, messages } = chatSetup();
    await expect(service.send(7, STRANGER, 'hi')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list(7, STRANGER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.send(7, PARTICIPANT, '   ')).rejects.toBeInstanceOf(BadRequestException);
    expect(messages.save).not.toHaveBeenCalled();
  });

  it('stores an attached photo as chat media', async () => {
    const { service, media } = chatSetup();
    const file = {
      buffer: Buffer.from('x'),
      originalname: 'a.jpg',
      size: 1,
    } as Express.Multer.File;
    await service.send(7, PARTICIPANT, '', file);
    expect(media.assertValidImage).toHaveBeenCalledWith(file);
    expect(media.upload).toHaveBeenCalledWith(PARTICIPANT, file, { type: 'chat', entityId: 7 });
  });

  it('keeps messages of a deleted account, shown as "Deleted user"', async () => {
    const { service, messages } = chatSetup();
    // A soft-deleted author isn't loaded with the message.
    messages.find.mockResolvedValue([
      {
        id: 5,
        programId: 7,
        authorId: 77,
        content: 'See you there',
        author: null,
        program: PROGRAM,
      },
    ] as never);
    const page = await service.list(7, PARTICIPANT);
    expect(page.items[0]).toMatchObject({
      content: 'See you there',
      authorId: 77,
      author: { id: 77, firstName: 'Deleted', lastName: 'user', avatarUrl: null },
    });
  });

  it('pages older messages and returns them oldest first', async () => {
    const { service, messages } = chatSetup();
    messages.find.mockResolvedValue(
      [3, 2, 1].map((id) => ({
        id,
        programId: 7,
        authorId: PARTICIPANT,
        content: `m${id}`,
        program: PROGRAM,
      })) as never,
    );
    const page = await service.list(7, PARTICIPANT, 4, 2);
    expect(messages.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { programId: 7, id: LessThan(4) },
        order: { id: 'DESC' },
        take: 3,
      }),
    );
    expect(page.items.map((m) => m.id)).toEqual([2, 3]);
    expect(page.hasMore).toBe(true);
  });

  it('notifies only members who are not watching the chat, at most once per interval', async () => {
    const { service, notifications } = chatSetup([OTHER_PARTICIPANT]);
    await service.send(7, PARTICIPANT, 'first');
    expect(notifications.create.mock.calls.map(([id]) => id)).toEqual([ORGANIZER]);
    await service.send(7, PARTICIPANT, 'second');
    expect(notifications.create).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + CHAT_NOTIFY_INTERVAL_MS + 1);
    await service.send(7, PARTICIPANT, 'later');
    expect(notifications.create).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
  });

  it('lets authors delete their own messages and the organizer delete any', async () => {
    const { service, messages, gateway } = chatSetup();
    messages.findOne.mockResolvedValue({
      id: 5,
      programId: 7,
      authorId: PARTICIPANT,
      image: null,
    } as never);
    await expect(service.remove(7, OTHER_PARTICIPANT, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await service.remove(7, PARTICIPANT, 5);
    await service.remove(7, ORGANIZER, 5);
    expect(messages.delete).toHaveBeenCalledTimes(2);
    expect(gateway.emitDeleted).toHaveBeenCalledWith(7, 5);
  });

  it('moves the read marker forward only', async () => {
    const { service, reads } = chatSetup();
    reads.findOne.mockResolvedValue({
      id: 1,
      programId: 7,
      userId: PARTICIPANT,
      lastReadMessageId: 40,
    } as never);
    await service.markRead(7, PARTICIPANT, 30);
    expect(reads.save).not.toHaveBeenCalled();
    await service.markRead(7, PARTICIPANT, 45);
    expect(reads.save).toHaveBeenCalledWith(expect.objectContaining({ lastReadMessageId: 45 }));
  });
});

describe('ProgramChatGateway', () => {
  const socket = (token?: string) => ({
    handshake: { auth: { token }, headers: {} },
    data: {} as Record<string, unknown>,
    join: jest.fn(),
    leave: jest.fn(),
    disconnect: jest.fn(),
    emit: jest.fn(),
  });
  const jwt = {
    verifyAsync: jest.fn(async (t: string) => {
      if (t !== 'good') throw new Error('bad');
      return { sub: PARTICIPANT };
    }),
  };

  it('disconnects sockets without a valid token', async () => {
    const gateway = new ProgramChatGateway(jwt as never, membership().membership);
    const bad = socket('nope');
    await gateway.handleConnection(bad as never);
    expect(bad.disconnect).toHaveBeenCalledWith(true);
    const good = socket('good');
    await gateway.handleConnection(good as never);
    expect(good.data.userId).toBe(PARTICIPANT);
  });

  it('joins the program room only for members', async () => {
    const client = socket('good');
    client.data.userId = PARTICIPANT;
    await expect(
      new ProgramChatGateway(jwt as never, membership().membership).join(
        { programId: 7 },
        client as never,
      ),
    ).resolves.toEqual({ ok: true });
    expect(client.join).toHaveBeenCalledWith('program:7');
    const outsider = socket('good');
    outsider.data.userId = STRANGER;
    await expect(
      new ProgramChatGateway(jwt as never, membership().membership).join(
        { programId: 7 },
        outsider as never,
      ),
    ).resolves.toEqual({ ok: false });
    expect(outsider.join).not.toHaveBeenCalled();
  });

  it('removes a user who left from the room and tells their sockets', async () => {
    const gateway = new ProgramChatGateway(jwt as never, membership().membership);
    const mine = { data: { userId: PARTICIPANT }, leave: jest.fn(), emit: jest.fn() };
    const theirs = { data: { userId: OTHER_PARTICIPANT }, leave: jest.fn(), emit: jest.fn() };
    gateway.server = { in: () => ({ fetchSockets: async () => [mine, theirs] }) } as never;
    await gateway.evict(7, PARTICIPANT);
    expect(mine.leave).toHaveBeenCalledWith('program:7');
    expect(mine.emit).toHaveBeenCalledWith('program:removed', { programId: 7 });
    expect(theirs.leave).not.toHaveBeenCalled();
    await expect(gateway.connectedUserIds(7)).resolves.toEqual(
      new Set([PARTICIPANT, OTHER_PARTICIPANT]),
    );
  });
});
