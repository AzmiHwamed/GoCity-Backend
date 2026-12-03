import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import {
  OrganizationBookingPayment,
  OrganizationBookingStatus,
} from './entities/organization-booking.entity';
import { OrganizationProgramType } from './entities/organization-program.entity';
import { MyProgramsQueryDto } from './dto/organization-program.dto';

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

function qb(result: unknown) {
  const builder: Record<string, jest.Mock> = {};
  for (const m of [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'groupBy',
    'innerJoinAndSelect',
    'leftJoinAndSelect',
    'offset',
    'limit',
    'orderBy',
    'addOrderBy',
  ])
    builder[m] = jest.fn(() => builder);
  builder.getRawMany = jest.fn().mockResolvedValue(result);
  builder.getManyAndCount = jest.fn().mockResolvedValue(result);
  return builder;
}

function setup(program: Record<string, unknown> | null = {}) {
  const base = program && {
    id: 7,
    organizationId: 50,
    title: 'Medina walk',
    isPublished: true,
    programType: OrganizationProgramType.TRIP,
    price: null,
    depositAmount: null,
    maxGroupSize: null,
    departureStartDate: null,
    departureEndDate: null,
    coverImageId: null,
    ...program,
  };
  const programs = {
    findOne: jest.fn().mockResolvedValue(base),
    find: jest.fn().mockResolvedValue([]),
  };
  const bookings = {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((v) => ({ ...v })),
    merge: jest.fn((target, v) => Object.assign(target, v)),
    save: jest.fn(async (v) => ({ id: 1, ...v })),
    createQueryBuilder: jest.fn(() => qb([])),
  };
  const groups = {
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((v) => ({ ...v })),
    save: jest.fn(async (v) => ({ id: v.id ?? 900, ...v })),
    softRemove: jest.fn(async (v) => v),
  };
  const accommodations = {
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((v) => ({ ...v })),
    save: jest.fn(async (v) => v),
    softRemove: jest.fn(async (v) => v),
  };
  const users = {
    findOne: jest.fn().mockResolvedValue({ id: 9, firstName: 'Sam', lastName: 'Lee' }),
  };
  const media = { find: jest.fn().mockResolvedValue([]) };
  const chat = {
    evict: jest.fn().mockResolvedValue(undefined),
    unreadCounts: jest.fn().mockResolvedValue(new Map([[7, 4]])),
  };
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  const documents = {
    counts: jest.fn().mockResolvedValue(new Map([[7, 2]])),
    removeAllFiles: jest.fn(),
  };
  const service = new OrganizationsService(
    programs as never,
    users as never,
    media as never,
    bookings as never,
    groups as never,
    accommodations as never,
    {} as never,
    notifications as never,
    chat as never,
    documents as never,
  );
  return { service, programs, bookings, notifications, chat, accommodations, groups };
}

describe('OrganizationsService accommodation groups', () => {
  const hotel = { id: 1, programId: 7, name: 'Hotel stays', required: true, sortOrder: 0 };
  const food = { id: 2, programId: 7, name: 'Food', required: false, sortOrder: 1 };
  const single = { id: 11, programId: 7, groupId: 1, name: 'Single room', fee: 200, capacity: 1 };
  const double = {
    id: 12,
    programId: 7,
    groupId: 1,
    name: 'Double room',
    fee: 350,
    capacity: null,
  };
  const meals = { id: 21, programId: 7, groupId: 2, name: 'All meals', fee: 100, capacity: null };
  const breakfast = {
    id: 22,
    programId: 7,
    groupId: 2,
    name: 'Breakfast only',
    fee: 40,
    capacity: null,
  };
  const withGroups = (program: Record<string, unknown> = { price: 1000 }) => {
    const ctx = setup(program);
    ctx.groups.find.mockResolvedValue([hotel, food]);
    ctx.accommodations.find.mockResolvedValue([single, double, meals, breakfast]);
    return ctx;
  };

  it('adds the fee of one option per group to the price and keeps the picks', async () => {
    const { service } = withGroups();
    const result = await service.prepareJoin(7, 9, OrganizationBookingPayment.FULL, [22, 12]);
    expect(result).toMatchObject({
      amountPaid: 1390,
      amountDue: 0,
      accommodation: {
        accommodationFee: 390,
        accommodationSelections: [
          {
            groupId: 1,
            groupName: 'Hotel stays',
            optionId: 12,
            optionName: 'Double room',
            fee: 350,
          },
          { groupId: 2, groupName: 'Food', optionId: 22, optionName: 'Breakfast only', fee: 40 },
        ],
      },
    });
  });

  it('lets an optional group be skipped', async () => {
    const { service } = withGroups();
    const result = await service.prepareJoin(7, 9, OrganizationBookingPayment.FULL, [11]);
    expect(result).toMatchObject({ amountPaid: 1200, accommodation: { accommodationFee: 200 } });
  });

  it('takes the deposit percentage of the total including the picks', async () => {
    const { service } = withGroups({ price: 1000, depositPercentage: 20 });
    const result = await service.prepareJoin(7, 9, OrganizationBookingPayment.DEPOSIT, [12, 21]);
    expect(result).toMatchObject({ amountPaid: 290, amountDue: 1160 });
  });

  it('needs an option in every required group', async () => {
    const { service } = withGroups();
    await expect(service.prepareJoin(7, 9, OrganizationBookingPayment.FULL, [21])).rejects.toThrow(
      'Choose an option for “Hotel stays”.',
    );
  });

  it('refuses two options from the same group', async () => {
    const { service } = withGroups();
    await expect(
      service.prepareJoin(7, 9, OrganizationBookingPayment.FULL, [11, 12]),
    ).rejects.toThrow('Pick only one option for “Hotel stays”.');
  });

  it('refuses a fully booked option', async () => {
    const { service, bookings } = withGroups();
    bookings.find.mockResolvedValue([
      { id: 5, programId: 7, accommodationSelections: [{ optionId: 11 }] },
    ]);
    await expect(service.prepareJoin(7, 9, OrganizationBookingPayment.FULL, [11])).rejects.toThrow(
      'fully booked',
    );
  });

  it('skips the step when the program has no groups', async () => {
    const { service } = setup({ price: 100 });
    const result = await service.prepareJoin(7, 9);
    expect(result).toMatchObject({
      amountPaid: 100,
      accommodation: { accommodationSelections: null, accommodationFee: null },
    });
  });

  it('a free program with a paid room needs paying', async () => {
    const { service } = withGroups({ price: null });
    await expect(service.join(7, 9, OrganizationBookingPayment.FULL, [12])).rejects.toThrow(
      'Pay for it to join',
    );
  });

  it('replaces groups and options on update: keeps, adds and removes', async () => {
    const { service, programs, groups, accommodations } = withGroups({ price: 100 });
    programs.findOne.mockResolvedValue({ id: 7, organizationId: 50, price: 100 });
    (programs as Record<string, jest.Mock>).save = jest.fn(async (v) => v);
    groups.count.mockResolvedValue(1);
    accommodations.count.mockResolvedValue(1);
    await service.update(7, 50, {
      accommodationGroups: [
        {
          id: 1,
          name: 'Hotel stays',
          required: true,
          options: [
            { id: 12, name: 'Double room', fee: 300 },
            { name: 'Triple room', fee: 150 },
          ],
        },
      ],
    });
    expect(groups.softRemove).toHaveBeenCalledWith([food]);
    expect(accommodations.softRemove).toHaveBeenCalledWith([single, meals, breakfast]);
    expect(accommodations.save).toHaveBeenCalledWith([
      expect.objectContaining({ id: 12, groupId: 1, fee: 300, sortOrder: 0 }),
      expect.objectContaining({ name: 'Triple room', groupId: 1, sortOrder: 1 }),
    ]);
  });

  it('refuses an option id from another program', async () => {
    const { service, programs, accommodations } = setup({ price: 100 });
    programs.findOne.mockResolvedValue({ id: 7, organizationId: 50 });
    accommodations.count.mockResolvedValue(0);
    await expect(
      service.update(7, 50, {
        accommodationGroups: [{ name: 'Food', options: [{ id: 99, name: 'X', fee: 1 }] }],
      }),
    ).rejects.toThrow('not on this program');
  });
});

describe('OrganizationsService participation', () => {
  describe('join', () => {
    it('makes the user a participant and tells the organizer, without copying anything into a trip', async () => {
      const { service, bookings, notifications } = setup();
      const booking = await service.join(7, 9);
      expect(booking).toMatchObject({
        programId: 7,
        userId: 9,
        status: OrganizationBookingStatus.JOINED,
        payment: OrganizationBookingPayment.FULL,
        amountPaid: 0,
        amountDue: 0,
        leftAt: null,
      });
      expect(bookings.save).toHaveBeenCalledTimes(1);
      expect(notifications.create).toHaveBeenCalledWith(
        50,
        expect.objectContaining({ type: 'program_joined', body: 'Sam Lee joined “Medina walk”.' }),
      );
    });

    it('is idempotent for someone already participating', async () => {
      const { service, bookings } = setup();
      const existing = { id: 3, programId: 7, userId: 9, status: OrganizationBookingStatus.JOINED };
      bookings.findOne.mockResolvedValue(existing);
      await expect(service.join(7, 9)).resolves.toBe(existing);
      expect(bookings.save).not.toHaveBeenCalled();
    });

    it('reuses the row when someone who left joins again', async () => {
      const { service, bookings } = setup();
      bookings.findOne.mockResolvedValue({
        id: 3,
        programId: 7,
        userId: 9,
        status: OrganizationBookingStatus.LEFT,
        leftAt: new Date(),
      });
      const booking = await service.join(7, 9);
      expect(booking).toMatchObject({
        id: 3,
        status: OrganizationBookingStatus.JOINED,
        leftAt: null,
      });
      expect(bookings.create).not.toHaveBeenCalled();
    });

    it('refuses a full program, counting only current participants', async () => {
      const { service, bookings } = setup({ maxGroupSize: 2 });
      bookings.count.mockResolvedValue(2);
      await expect(service.join(7, 9)).rejects.toThrow(
        new BadRequestException('This program is full.'),
      );
      expect(bookings.count).toHaveBeenCalledWith({
        where: { programId: 7, status: OrganizationBookingStatus.JOINED },
      });
    });

    it('refuses a program whose departure has passed, and the organizer joining their own program', async () => {
      await expect(
        setup({ departureStartDate: day(-1) }).service.join(7, 9),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(setup().service.join(7, 50)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('still accepts joining on the departure day', async () => {
      await expect(setup({ departureStartDate: day(0) }).service.join(7, 9)).resolves.toMatchObject(
        { status: OrganizationBookingStatus.JOINED },
      );
    });

    it('sends a program with a fee to payment instead of joining it for free', async () => {
      const { service, bookings } = setup({ price: 40 });
      await expect(service.join(7, 9)).rejects.toThrow(
        new BadRequestException('This program has a fee. Pay for it to join.'),
      );
      expect(bookings.save).not.toHaveBeenCalled();
    });

    it('works out the deposit when the program allows one, and nothing to pay for a free program', async () => {
      await expect(
        setup({ price: 40, depositAmount: 10 }).service.prepareJoin(
          7,
          9,
          OrganizationBookingPayment.DEPOSIT,
        ),
      ).resolves.toMatchObject({ amountPaid: 10, amountDue: 30 });
      await expect(
        setup({ price: 40 }).service.prepareJoin(7, 9, OrganizationBookingPayment.DEPOSIT),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        setup().service.join(7, 9, OrganizationBookingPayment.DEPOSIT),
      ).resolves.toMatchObject({ amountPaid: 0, amountDue: 0 });
    });

    it('works out a percentage deposit from the price', async () => {
      await expect(
        setup({ price: 150, depositPercentage: 30 }).service.prepareJoin(
          7,
          9,
          OrganizationBookingPayment.DEPOSIT,
        ),
      ).resolves.toMatchObject({ amountPaid: 45, amountDue: 105 });
      await expect(
        setup({ price: 99.99, depositPercentage: 33.33 }).service.prepareJoin(
          7,
          9,
          OrganizationBookingPayment.DEPOSIT,
        ),
      ).resolves.toMatchObject({ amountPaid: 33.33 });
    });

    it('refuses a program with both a deposit amount and a deposit percentage', async () => {
      const { service } = setup();
      await expect(
        service.create(50, {
          programType: OrganizationProgramType.TRIP,
          title: 'Medina walk',
          price: 100,
          depositAmount: 20,
          depositPercentage: 20,
        } as never),
      ).rejects.toThrow('Set either a deposit amount or a deposit percentage, not both.');
    });

    it('needs a city to create a single activity', async () => {
      const { service } = setup();
      await expect(
        service.create(50, {
          programType: OrganizationProgramType.ACTIVITY,
          title: 'Cooking class',
          activity: { name: 'Cooking class', dayNumber: 1, startTime: '00:00', endTime: '03:00' },
        } as never),
      ).rejects.toThrow('Pick the city where the activity takes place.');
    });

    it('refuses to join a single activity: it is added to a trip instead', async () => {
      const { service } = setup({ programType: OrganizationProgramType.ACTIVITY });
      await expect(service.join(7, 9)).rejects.toThrow('add this activity to one of your trips');
    });

    it('records what was paid when a payment activates the booking', async () => {
      const { service, programs } = setup({ price: 40 });
      const program = await programs.findOne();
      await expect(
        service.activateBooking(program, 9, {
          payment: OrganizationBookingPayment.FULL,
          amountPaid: 40,
          amountDue: 0,
          receiptNumber: 'pay_123',
        }),
      ).resolves.toMatchObject({
        status: OrganizationBookingStatus.JOINED,
        amountPaid: 40,
        mockReceiptNumber: 'pay_123',
      });
    });

    it('does not find unpublished programs', async () => {
      await expect(setup(null).service.join(7, 9)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('keeps the join when the notification fails', async () => {
      const { service, notifications } = setup();
      notifications.create.mockRejectedValue(new Error('socket down'));
      await expect(service.join(7, 9)).resolves.toMatchObject({
        status: OrganizationBookingStatus.JOINED,
      });
    });
  });

  describe('leave', () => {
    it('marks the participation as left, removes them from the live chat and tells the organizer', async () => {
      const { service, bookings, notifications, chat } = setup();
      bookings.findOne.mockResolvedValue({
        id: 3,
        programId: 7,
        userId: 9,
        status: OrganizationBookingStatus.JOINED,
        program: { id: 7, organizationId: 50, title: 'Medina walk', departureStartDate: day(3) },
      });
      const left = await service.leave(7, 9);
      expect(left).toMatchObject({
        status: OrganizationBookingStatus.LEFT,
        leftAt: expect.any(Date),
      });
      expect(left).not.toHaveProperty('program');
      expect(chat.evict).toHaveBeenCalledWith(7, 9);
      expect(notifications.create).toHaveBeenCalledWith(
        50,
        expect.objectContaining({ type: 'program_left' }),
      );
    });

    it('needs a current participation and a departure that has not passed', async () => {
      await expect(setup().service.leave(7, 9)).rejects.toBeInstanceOf(NotFoundException);
      const { service, bookings } = setup();
      bookings.findOne.mockResolvedValue({
        id: 3,
        status: OrganizationBookingStatus.JOINED,
        program: { id: 7, departureStartDate: day(-2) },
      });
      await expect(service.leave(7, 9)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('participant materials', () => {
    it('are open to current participants and the organizer only', async () => {
      const { service, bookings } = setup();
      await expect(service.participantView(7, 9)).rejects.toBeInstanceOf(ForbiddenException);
      expect(bookings.findOne).toHaveBeenCalledWith({
        where: { programId: 7, userId: 9, status: OrganizationBookingStatus.JOINED },
      });
      await expect(service.participantView(7, 50)).resolves.toMatchObject({ booking: null });
    });
  });

  describe('listing', () => {
    it('adds the participant count and whether the viewer participates', async () => {
      const { service, programs, bookings } = setup();
      programs.find.mockResolvedValue([
        { id: 7, coverImageId: null },
        { id: 8, coverImageId: null },
      ]);
      bookings.createQueryBuilder.mockReturnValue(qb([{ programId: '7', count: '3' }]));
      bookings.find.mockResolvedValue([{ id: 1, programId: 7 }]);
      const list = await service.findPublished(9);
      expect(list.map((p) => [p.id, p.participantCount, p.isParticipating])).toEqual([
        [7, 3, true],
        [8, 0, false],
      ]);
    });

    it('pages my upcoming or past programs with my booking on each', async () => {
      const { service, bookings } = setup();
      const query = Object.assign(new MyProgramsQueryDto(), {
        page: 2,
        limit: 5,
        when: 'past' as const,
      });
      const rows = qb([
        [
          {
            id: 3,
            programId: 7,
            status: OrganizationBookingStatus.JOINED,
            program: { id: 7, coverImageId: null },
          },
        ],
        6,
      ]);
      bookings.createQueryBuilder
        .mockReturnValueOnce(rows)
        .mockReturnValue(qb([{ programId: 7, count: '1' }]));
      bookings.find.mockResolvedValue([{ id: 3, programId: 7 }]);
      const page = await service.myPrograms(9, query);
      expect(rows.offset).toHaveBeenCalledWith(5);
      expect(rows.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('< :today'),
        expect.any(Object),
      );
      expect(page.meta).toEqual({ page: 2, limit: 5, total: 6, totalPages: 2 });
      expect(page.items[0]).toMatchObject({
        id: 7,
        participantCount: 1,
        isParticipating: true,
        unreadCount: 4,
        documentCount: 2,
        booking: { id: 3, status: OrganizationBookingStatus.JOINED },
      });
      expect(page.items[0].booking).not.toHaveProperty('program');
    });
  });
});
