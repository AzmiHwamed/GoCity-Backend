import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CurrencyService } from '../currency/currency.service';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { normalizeTime } from '../trips/trip.utils';
import { Paginated } from '../../common/dto/paginated-response.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { ProgramChatService } from './chat/program-chat.service';
import { ProgramDocumentsService } from './documents/program-documents.service';
import {
  CreateOrganizationProgramDto,
  MyProgramsQueryDto,
  ProgramAccommodationGroupDto,
  UpdateOrganizationProgramDto,
} from './dto/organization-program.dto';
import {
  OrganizationProgram,
  OrganizationProgramType,
  programDeposit,
} from './entities/organization-program.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { Media, MediaType } from '../media/entities/media.entity';
import { MediaService } from '../media/media.service';
import {
  OrganizationBooking,
  OrganizationBookingPayment,
  OrganizationBookingStatus,
} from './entities/organization-booking.entity';
import {
  AccommodationSelection,
  ProgramAccommodation,
  ProgramAccommodationGroup,
} from './entities/program-accommodation.entity';

/** The accommodation choices of a booking, as they were when booked. */
export interface BookedAccommodation {
  accommodationSelections: AccommodationSelection[] | null;
  accommodationFee: number | null;
}
const NO_ACCOMMODATION: BookedAccommodation = {
  accommodationSelections: null,
  accommodationFee: null,
};
type OptionView = ProgramAccommodation & { booked: number; spotsLeft: number | null };
type GroupView = ProgramAccommodationGroup & { options: OptionView[] };

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectRepository(OrganizationProgram)
    private readonly programs: Repository<OrganizationProgram>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Media) private readonly media: Repository<Media>,
    @InjectRepository(OrganizationBooking)
    private readonly bookings: Repository<OrganizationBooking>,
    @InjectRepository(ProgramAccommodationGroup)
    private readonly accommodationGroups: Repository<ProgramAccommodationGroup>,
    @InjectRepository(ProgramAccommodation)
    private readonly accommodations: Repository<ProgramAccommodation>,
    private readonly mediaService: MediaService,
    private readonly notifications: NotificationsService,
    private readonly chat: ProgramChatService,
    private readonly documents: ProgramDocumentsService,
    @Optional() private readonly currency?: CurrencyService,
  ) {}

  /**
   * For a signed-in viewer, a per-program-currency rate into their preferred currency.
   * Missing rates (unknown code, currency service down) just leave prices unconverted.
   */
  private async viewerRates(programs: OrganizationProgram[], viewerId?: number) {
    const rates = new Map<string, { rate: number; date: string }>();
    if (!viewerId || !this.currency || !programs.some((p) => p.price != null)) {
      return { target: null as string | null, rates };
    }
    const viewer = await this.users.findOne({
      where: { id: viewerId },
      select: { id: true, preferredCurrency: true },
    });
    const target = viewer?.preferredCurrency?.toUpperCase() || null;
    if (!target) return { target, rates };
    const sources = [...new Set(programs.map((p) => (p.currency || 'SAR').toUpperCase()))];
    await Promise.all(
      sources
        .filter((c) => c !== target)
        .map((c) =>
          this.currency!.rate(c, target)
            .then((r) => rates.set(c, { rate: r.rate, date: r.date }))
            .catch(() => undefined),
        ),
    );
    return { target, rates };
  }

  /**
   * `converted` block on a program: price and deposit in the viewer's currency, plus the rate
   * so clients can convert other amounts (accommodation fees, booking totals) the same way.
   */
  private convertedFor(
    p: OrganizationProgram,
    viewer: Awaited<ReturnType<OrganizationsService['viewerRates']>>,
  ) {
    if (!viewer.target || p.price == null) return null;
    const from = (p.currency || 'SAR').toUpperCase();
    const hit = from === viewer.target ? { rate: 1, date: null } : viewer.rates.get(from);
    if (!hit) return null;
    const money = (n: number | null) => (n == null ? null : Math.round(n * hit.rate * 100) / 100);
    return {
      currency: viewer.target,
      rate: hit.rate,
      rateDate: hit.date,
      price: money(p.price),
      depositDue: money(programDeposit(p)),
    };
  }

  async findMine(organizationId: number) {
    const programs = await this.programs.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
    });
    return this.decorate(programs);
  }
  async findPublished(viewerId?: number) {
    const programs = await this.programs.find({
      where: { isPublished: true },
      relations: { organization: true },
      order: { createdAt: 'DESC' },
    });
    return this.decorate(programs, viewerId);
  }
  browseOrganizations() {
    return this.users.find({
      where: { role: UserRole.ORGANIZATION, isActive: true },
      relations: { avatar: true },
      order: { organizationName: 'ASC' },
    });
  }
  async organizationProfile(id: number) {
    const organization = await this.users.findOne({
      where: { id, role: UserRole.ORGANIZATION, isActive: true },
      relations: { avatar: true },
    });
    if (!organization) throw new NotFoundException(`Organization #${id} not found`);
    const [gallery, programs] = await Promise.all([
      this.media.find({
        where: { ownerId: id, entityId: id, type: MediaType.OTHER },
        order: { createdAt: 'DESC' },
      }),
      this.programs.find({
        where: { organizationId: id, isPublished: true },
        order: { createdAt: 'DESC' },
      }),
    ]);
    return { ...organization, gallery, programs: await this.decorate(programs) };
  }
  addGallery(organizationId: number, files: Express.Multer.File[]) {
    return Promise.all(
      files.map((file) =>
        this.mediaService.upload(organizationId, file, {
          type: MediaType.OTHER,
          entityId: organizationId,
        }),
      ),
    );
  }
  gallery(organizationId: number) {
    return this.media.find({
      where: { ownerId: organizationId, entityId: organizationId, type: MediaType.OTHER },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: number, organizationId?: number) {
    const program = await this.programs.findOne({
      where: { id },
      relations: { organization: true },
    });
    if (!program || (!program.isPublished && program.organizationId !== organizationId))
      throw new NotFoundException(`Program #${id} not found`);
    const [[decorated], moreFromOrganization] = await Promise.all([
      this.decorate([program], organizationId),
      this.programs.find({
        where: { organizationId: program.organizationId, isPublished: true, id: Not(program.id) },
        order: { createdAt: 'DESC' },
        take: 3,
      }),
    ]);
    return {
      ...decorated,
      moreFromOrganization: await this.decorate(moreFromOrganization, organizationId),
    };
  }

  async removeProgramImage(programId: number, organizationId: number, imageId: number) {
    const program = await this.owned(programId, organizationId);
    const image = await this.media.findOne({
      where: { id: imageId, type: MediaType.PROGRAM, entityId: programId },
    });
    if (!image) throw new NotFoundException(`Image #${imageId} not found on this program`);
    await this.mediaService.deleteMedia(image);
    if (program.coverImageId === imageId) {
      program.coverImageId = null;
      await this.programs.save(program);
    }
  }

  async setProgramCover(programId: number, organizationId: number, imageId: number) {
    const program = await this.owned(programId, organizationId);
    const exists = await this.media.exists({
      where: { id: imageId, type: MediaType.PROGRAM, entityId: programId },
    });
    if (!exists) throw new NotFoundException(`Image #${imageId} not found on this program`);
    program.coverImageId = imageId;
    await this.programs.save(program);
    return { ...program, images: await this.programImages(program.id, imageId) };
  }

  async addProgramImages(programId: number, organizationId: number, files: Express.Multer.File[]) {
    if (!files.length) throw new BadRequestException('At least one image is required');
    await this.owned(programId, organizationId);
    // Validate every file before writing any of them, so a bad selection is all-or-nothing.
    files.forEach((file) => this.mediaService.assertValidImage(file));
    return Promise.all(
      files.map((file) =>
        this.mediaService.upload(organizationId, file, {
          type: MediaType.PROGRAM,
          entityId: programId,
        }),
      ),
    );
  }

  async create(organizationId: number, input: CreateOrganizationProgramDto) {
    const { accommodationGroups, ...dto } = this.forType(input);
    this.assertDeposit(dto);
    this.assertDeparture(dto);
    this.assertMeetingPin(dto);
    const content = this.content(dto);
    const saved = await this.programs.save(
      this.programs.create({
        ...dto,
        durationDays: dto.durationDays ?? 1,
        currency: dto.currency?.toUpperCase() ?? null,
        ...this.depositFields(dto),
        content,
        organizationId,
      }),
    );
    await this.syncAccommodations(saved.id, accommodationGroups);
    return { ...saved, accommodationGroups: await this.accommodationGroupsOf(saved.id) };
  }

  async update(id: number, organizationId: number, input: UpdateOrganizationProgramDto) {
    const program = await this.owned(id, organizationId);
    const { accommodationGroups, ...dto } = this.forType(input, program);
    // Check the ids before changing anything, so a bad list leaves the program untouched.
    if (accommodationGroups) await this.assertKnownAccommodations(id, accommodationGroups);
    this.assertDeposit(dto);
    const combined = {
      ...program,
      ...dto,
      ...this.depositFields(dto),
    } as CreateOrganizationProgramDto;
    this.assertDeparture(combined);
    this.assertMeetingPin(combined);
    Object.assign(
      program,
      dto,
      dto.activity || dto.itinerary || dto.programType ? { content: this.content(combined) } : {},
      dto.currency ? { currency: dto.currency.toUpperCase() } : {},
      this.depositFields(dto),
    );
    const saved = await this.programs.save(program);
    await this.syncAccommodations(id, accommodationGroups);
    return { ...saved, accommodationGroups: await this.accommodationGroupsOf(id) };
  }

  /** A program's accommodation groups with their options, in the organizer's order. */
  async accommodationGroupsOf(programId: number) {
    return (await this.groupViews([programId])).get(programId) ?? [];
  }

  /**
   * Accommodation groups of several programs, each option with how many current participants
   * picked it and how many places are left.
   */
  private async groupViews(programIds: number[]) {
    const result = new Map<number, GroupView[]>();
    if (!programIds.length) return result;
    const [groups, options] = await Promise.all([
      this.accommodationGroups.find({
        where: { programId: In(programIds) },
        order: { sortOrder: 'ASC', id: 'ASC' },
      }),
      this.accommodations.find({
        where: { programId: In(programIds) },
        order: { sortOrder: 'ASC', id: 'ASC' },
      }),
    ]);
    if (!groups.length) return result;
    const booked = await this.bookedOptionCounts(programIds);
    for (const group of groups) {
      const view: GroupView = {
        ...group,
        options: options
          .filter((o) => o.groupId === group.id)
          .map((o) => {
            const count = booked.get(o.id) ?? 0;
            return {
              ...o,
              booked: count,
              spotsLeft: o.capacity == null ? null : Math.max(0, o.capacity - count),
            };
          }),
      };
      // A group whose options were all removed has nothing to pick from.
      if (!view.options.length) continue;
      result.set(group.programId, [...(result.get(group.programId) ?? []), view]);
    }
    return result;
  }

  /** How many current participants picked each option. */
  private async bookedOptionCounts(programIds: number[]) {
    const rows = await this.bookings.find({
      where: { programId: In(programIds), status: OrganizationBookingStatus.JOINED },
      select: { id: true, programId: true, accommodationSelections: true },
    });
    const counts = new Map<number, number>();
    for (const row of rows)
      for (const pick of row.accommodationSelections ?? [])
        counts.set(pick.optionId, (counts.get(pick.optionId) ?? 0) + 1);
    return counts;
  }

  private async assertKnownAccommodations(
    programId: number,
    groups: ProgramAccommodationGroupDto[],
  ) {
    const groupIds = groups.map((g) => g.id).filter((id): id is number => id != null);
    const optionIds = groups
      .flatMap((g) => g.options)
      .map((o) => o.id)
      .filter((id): id is number => id != null);
    const [groupsFound, optionsFound] = await Promise.all([
      groupIds.length
        ? this.accommodationGroups.count({ where: { programId, id: In(groupIds) } })
        : 0,
      optionIds.length ? this.accommodations.count({ where: { programId, id: In(optionIds) } }) : 0,
    ]);
    if (groupsFound !== new Set(groupIds).size || optionsFound !== new Set(optionIds).size)
      throw new BadRequestException(
        'One of these accommodation groups or options is not on this program.',
      );
    if (new Set(groupIds).size !== groupIds.length || new Set(optionIds).size !== optionIds.length)
      throw new BadRequestException('An accommodation group or option is listed twice.');
  }

  /**
   * Replaces the program's accommodation groups and options with `groups` (undefined leaves them as
   * they are). Items sent with an id are updated, new ones are added, missing ones are removed.
   * Removal is a soft delete, and bookings keep what was chosen.
   */
  private async syncAccommodations(programId: number, groups?: ProgramAccommodationGroupDto[]) {
    if (!groups) return;
    await this.assertKnownAccommodations(programId, groups);
    const keepGroups = new Set(groups.map((g) => g.id).filter(Boolean));
    const keepOptions = new Set(
      groups
        .flatMap((g) => g.options)
        .map((o) => o.id)
        .filter(Boolean),
    );
    const [currentGroups, currentOptions] = await Promise.all([
      this.accommodationGroups.find({ where: { programId } }),
      this.accommodations.find({ where: { programId } }),
    ]);
    const goneOptions = currentOptions.filter((o) => !keepOptions.has(o.id));
    if (goneOptions.length) await this.accommodations.softRemove(goneOptions);
    const goneGroups = currentGroups.filter((g) => !keepGroups.has(g.id));
    if (goneGroups.length) await this.accommodationGroups.softRemove(goneGroups);
    for (const [index, group] of groups.entries()) {
      const saved = await this.accommodationGroups.save(
        this.accommodationGroups.create({
          ...(group.id ? { id: group.id } : {}),
          programId,
          name: group.name.trim(),
          required: group.required ?? true,
          sortOrder: index,
        }),
      );
      await this.accommodations.save(
        group.options.map((o, position) =>
          this.accommodations.create({
            ...(o.id ? { id: o.id } : {}),
            programId,
            groupId: saved.id,
            name: o.name.trim(),
            fee: o.fee,
            description: o.description?.trim() || null,
            capacity: o.capacity ?? null,
            sortOrder: position,
          }),
        ),
      );
    }
  }

  async remove(id: number, organizationId: number) {
    const program = await this.owned(id, organizationId);
    await this.documents.removeAllFiles(id);
    await this.programs.remove(program);
    await this.mediaService.removeByEntity(MediaType.PROGRAM, id);
  }

  /**
   * Programs are joined, not copied: a traveller becomes a participant (one booking row per
   * program and user). Leaving keeps the row with status `left`, so rejoining reuses it.
   * Only free programs are joined here; a program with a fee is joined by paying through
   * Moyasar (see ProgramPaymentsService), which calls `activateBooking` once the payment is paid.
   */
  async join(
    programId: number,
    userId: number,
    payment = OrganizationBookingPayment.FULL,
    accommodationIds?: number[],
  ) {
    const { program, existing, amountPaid, amountDue, accommodation } = await this.prepareJoin(
      programId,
      userId,
      payment,
      accommodationIds,
    );
    if (existing?.status === OrganizationBookingStatus.JOINED) return existing;
    if (amountPaid > 0)
      throw new BadRequestException('This program has a fee. Pay for it to join.');
    return this.activateBooking(program, userId, {
      payment,
      amountPaid,
      amountDue,
      receiptNumber: `FREE-${programId}-${userId}-${Date.now()}`,
      ...accommodation,
    });
  }

  /**
   * Checks that the user may join the program now and works out what they owe for the chosen
   * payment option and accommodation picks. The total is the program price plus the fees of the
   * options picked (one per accommodation group).
   * `existing` is their booking row, if any (it may already be `joined`).
   */
  async prepareJoin(
    programId: number,
    userId: number,
    payment = OrganizationBookingPayment.FULL,
    accommodationIds?: number[],
  ) {
    const program = await this.programs.findOne({ where: { id: programId, isPublished: true } });
    if (!program) throw new NotFoundException(`Program #${programId} not found`);
    if (program.programType === OrganizationProgramType.ACTIVITY)
      throw new BadRequestException(
        'Activities aren’t joined: add this activity to one of your trips instead.',
      );
    if (program.organizationId === userId)
      throw new BadRequestException('You run this program, so you can’t join it.');
    if (this.departed(program))
      throw new BadRequestException(
        'This program has already started, so it can’t be joined anymore.',
      );
    const existing = await this.bookings.findOne({ where: { programId, userId } });
    const joining = existing?.status !== OrganizationBookingStatus.JOINED;
    const accommodation = joining
      ? await this.pickAccommodations(programId, accommodationIds ?? [])
      : NO_ACCOMMODATION;
    const fullAmount = (program.price ?? 0) + (accommodation.accommodationFee ?? 0);
    const amountPaid =
      fullAmount <= 0
        ? 0
        : payment === OrganizationBookingPayment.DEPOSIT
          ? (programDeposit({ ...program, price: fullAmount }) ?? -1)
          : fullAmount;
    if (amountPaid < 0)
      throw new BadRequestException('This program does not allow a deposit payment.');
    if (joining) await this.assertHasSpace(program);
    return {
      program,
      existing,
      amountPaid,
      amountDue: Math.max(0, fullAmount - amountPaid),
      accommodation,
    };
  }

  /**
   * Checks the picks against the program's accommodation groups: at most one option per group,
   * one in every required group, and room left in each option picked.
   */
  private async pickAccommodations(programId: number, ids: number[]): Promise<BookedAccommodation> {
    const groups = await this.accommodationGroupsOf(programId);
    if (!groups.length) {
      if (ids.length) throw new BadRequestException('This program has no accommodation options.');
      return NO_ACCOMMODATION;
    }
    const selections: AccommodationSelection[] = [];
    for (const id of new Set(ids)) {
      const group = groups.find((g) => g.options.some((o) => o.id === id));
      const option = group?.options.find((o) => o.id === id);
      if (!group || !option)
        throw new BadRequestException('One of these options is no longer offered.');
      if (selections.some((s) => s.groupId === group.id))
        throw new BadRequestException(`Pick only one option for “${group.name}”.`);
      if (option.spotsLeft === 0)
        throw new BadRequestException(`“${option.name}” is fully booked. Choose another option.`);
      selections.push({
        groupId: group.id,
        groupName: group.name,
        optionId: option.id,
        optionName: option.name,
        fee: option.fee,
      });
    }
    const missing = groups.find((g) => g.required && !selections.some((s) => s.groupId === g.id));
    if (missing) throw new BadRequestException(`Choose an option for “${missing.name}”.`);
    // Keep the organizer's group order.
    selections.sort(
      (a, b) =>
        groups.findIndex((g) => g.id === a.groupId) - groups.findIndex((g) => g.id === b.groupId),
    );
    if (!selections.length) return NO_ACCOMMODATION;
    const fee = Math.round(selections.reduce((sum, s) => sum + s.fee, 0) * 100) / 100;
    return { accommodationSelections: selections, accommodationFee: fee };
  }

  /**
   * Makes the user a participant (creating or reusing their booking row) and tells the organizer.
   * Pass `bookings` to write inside a transaction.
   */
  async activateBooking(
    program: OrganizationProgram,
    userId: number,
    terms: {
      payment: OrganizationBookingPayment;
      amountPaid: number;
      amountDue: number;
      receiptNumber: string;
    } & Partial<BookedAccommodation>,
    bookings: Repository<OrganizationBooking> = this.bookings,
  ) {
    const existing = await bookings.findOne({ where: { programId: program.id, userId } });
    const booking = bookings.merge(existing ?? bookings.create({ programId: program.id, userId }), {
      payment: terms.payment,
      amountPaid: terms.amountPaid,
      amountDue: terms.amountDue,
      mockReceiptNumber: terms.receiptNumber.slice(0, 80),
      accommodationSelections: terms.accommodationSelections ?? null,
      accommodationFee: terms.accommodationFee ?? null,
      status: OrganizationBookingStatus.JOINED,
      joinedAt: new Date(),
      leftAt: null,
    });
    const saved = await bookings.save(booking);
    await this.notifyOrganizer(program, userId, 'joined');
    return saved;
  }

  private async assertHasSpace(program: OrganizationProgram) {
    if (
      program.maxGroupSize &&
      (await this.bookings.count({
        where: { programId: program.id, status: OrganizationBookingStatus.JOINED },
      })) >= program.maxGroupSize
    )
      throw new BadRequestException('This program is full.');
  }

  async leave(programId: number, userId: number) {
    const booking = await this.bookings.findOne({
      where: { programId, userId, status: OrganizationBookingStatus.JOINED },
      relations: { program: true },
    });
    if (!booking) throw new NotFoundException('You are not participating in this program.');
    const program = booking.program!;
    if (this.departed(program))
      throw new BadRequestException(
        'This program has already started. Contact the organizer to cancel.',
      );
    booking.status = OrganizationBookingStatus.LEFT;
    booking.leftAt = new Date();
    delete booking.program;
    const saved = await this.bookings.save(booking);
    await this.chat.evict(programId, userId).catch(() => undefined);
    await this.notifyOrganizer(program, userId, 'left');
    return saved;
  }

  /** Programs the user participates in. Programs without dates count as upcoming. */
  async myPrograms(userId: number, query: MyProgramsQueryDto) {
    const ends = 'COALESCE(program.departure_end_date, program.departure_start_date)';
    const today = this.today();
    const qb = this.bookings
      .createQueryBuilder('booking')
      .innerJoinAndSelect('booking.program', 'program')
      .leftJoinAndSelect('program.organization', 'organization')
      .where('booking.user_id = :userId AND booking.status = :status', {
        userId,
        status: OrganizationBookingStatus.JOINED,
      })
      .offset((query.page - 1) * query.limit)
      .limit(query.limit);
    if (query.when === 'past') qb.andWhere(`${ends} < :today`, { today }).orderBy(ends, 'DESC');
    else
      qb.andWhere(`(${ends} IS NULL OR ${ends} >= :today)`, { today })
        .orderBy('program.departure_start_date IS NULL', 'ASC')
        .addOrderBy('program.departure_start_date', 'ASC');
    qb.addOrderBy('booking.joined_at', 'DESC');
    const [bookings, total] = await qb.getManyAndCount();
    const programs = await this.decorate(
      bookings.map((b) => b.program!),
      userId,
    );
    const ids = programs.map((p) => p.id);
    const unread = await this.chat.unreadCounts(userId, ids);
    const items = programs.map((program, index) => {
      const booking = { ...bookings[index] };
      delete booking.program;
      return {
        ...program,
        booking,
        unreadCount: unread.get(program.id) ?? 0,
      };
    });
    return new Paginated(items, total, query.page, query.limit);
  }

  /** Who joined one of the organization's programs. */
  async participants(programId: number, organizationId: number) {
    await this.owned(programId, organizationId);
    const bookings = await this.bookings.find({
      where: { programId, status: OrganizationBookingStatus.JOINED },
      relations: { user: { avatar: true } },
      order: { joinedAt: 'ASC' },
    });
    return bookings.map(({ user, ...booking }) => ({
      ...booking,
      user: user && {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        avatar: user.avatar ?? null,
      },
    }));
  }

  async participantView(programId: number, userId: number) {
    const booking = await this.materialsAccess(programId, userId);
    const program = await this.findOne(programId, userId);
    return {
      program,
      booking,
      meetingPoint: program.meetingPoint,
      meetingLatitude: program.meetingLatitude,
      meetingLongitude: program.meetingLongitude,
      itineraryStops: program.itineraryStops ?? [],
      meetingInstructions: program.meetingInstructions,
      documents: program.documents ?? [],
      routeStops: program.content,
    };
  }

  /** Participants and the organizer see a program's materials; the booking is null for the organizer. */
  private async materialsAccess(programId: number, userId: number) {
    const program = await this.programs.findOne({ where: { id: programId } });
    if (!program) throw new NotFoundException(`Program #${programId} not found`);
    if (program.organizationId === userId) return null;
    const booking = await this.bookings.findOne({
      where: { programId, userId, status: OrganizationBookingStatus.JOINED },
    });
    if (!booking)
      throw new ForbiddenException('Join this program to access its participant materials.');
    return booking;
  }

  private async notifyOrganizer(
    program: OrganizationProgram,
    userId: number,
    action: 'joined' | 'left',
  ) {
    try {
      const user = await this.users.findOne({ where: { id: userId } });
      const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A traveller';
      await this.notifications.create(program.organizationId, {
        type: action === 'joined' ? 'program_joined' : 'program_left',
        title: action === 'joined' ? 'New participant' : 'A participant left',
        body: `${name} ${action} “${program.title}”.`.slice(0, 150),
        data: { programId: String(program.id), url: `/programs/${program.id}` },
      });
    } catch {
      // A failed notification must not undo the join or leave.
    }
  }

  private today() {
    return new Date().toISOString().slice(0, 10);
  }

  /** A program with a start date can't be joined or left once that day has passed. */
  private departed(program: OrganizationProgram) {
    return (
      !!program.departureStartDate && String(program.departureStartDate).slice(0, 10) < this.today()
    );
  }

  /** Adds images, `participantCount`, `documentCount` and, for a signed-in viewer, `isParticipating` to each program. */
  private async decorate<T extends OrganizationProgram>(programs: T[], viewerId?: number) {
    const [withImages, viewer] = await Promise.all([
      this.withImages(programs),
      this.viewerRates(programs, viewerId),
    ]);
    const ids = programs.map((p) => p.id);
    if (!ids.length)
      return withImages.map((p) => ({
        ...p,
        converted: this.convertedFor(p, viewer),
        participantCount: 0,
        documentCount: 0,
        isParticipating: false,
        depositDue: programDeposit(p),
        accommodationGroups: [] as GroupView[],
      }));
    const [counts, mine, documentCounts, groupsOf] = await Promise.all([
      this.bookings
        .createQueryBuilder('booking')
        .select('booking.program_id', 'programId')
        .addSelect('COUNT(*)', 'count')
        .where('booking.program_id IN (:...ids) AND booking.status = :status', {
          ids,
          status: OrganizationBookingStatus.JOINED,
        })
        .groupBy('booking.program_id')
        .getRawMany<{ programId: number; count: string }>(),
      viewerId
        ? this.bookings.find({
            where: {
              programId: In(ids),
              userId: viewerId,
              status: OrganizationBookingStatus.JOINED,
            },
            select: { id: true, programId: true },
          })
        : Promise.resolve([] as OrganizationBooking[]),
      this.documents.counts(ids),
      this.groupViews(ids),
    ]);
    const countOf = new Map(counts.map((c) => [Number(c.programId), Number(c.count)]));
    const joined = new Set(mine.map((b) => b.programId));
    return withImages.map((p) => ({
      ...p,
      participantCount: countOf.get(p.id) ?? 0,
      documentCount: documentCounts.get(p.id) ?? 0,
      isParticipating: joined.has(p.id),
      /** What a partial payment costs, from depositAmount or depositPercentage. */
      depositDue: programDeposit(p),
      /** Price and deposit in the viewer's preferred currency (null when not signed in). */
      converted: this.convertedFor(p, viewer),
      /** Accommodation groups (hotel, food…); the fees of the options picked add to the price. */
      accommodationGroups: groupsOf.get(p.id) ?? [],
    }));
  }

  /** Every program on the platform, drafts included, for admin moderation. */
  async adminPrograms() {
    const programs = await this.programs.find({
      relations: { organization: true },
      order: { createdAt: 'DESC' },
    });
    return this.decorate(programs);
  }

  async adminSetPublished(id: number, isPublished: boolean) {
    const program = await this.programs.findOne({ where: { id } });
    if (!program) throw new NotFoundException(`Program #${id} not found`);
    program.isPublished = isPublished;
    return this.programs.save(program);
  }

  async adminRemove(id: number) {
    const program = await this.programs.findOne({ where: { id } });
    if (!program) throw new NotFoundException(`Program #${id} not found`);
    await this.documents.removeAllFiles(id);
    await this.programs.remove(program);
    await this.mediaService.removeByEntity(MediaType.PROGRAM, id);
  }

  async analytics(organizationId: number) {
    const all = await this.decorate(await this.programs.find({ where: { organizationId } }));
    const totalParticipants = all.reduce((sum, p) => sum + p.participantCount, 0);
    return {
      totalPrograms: all.length,
      publishedPrograms: all.filter((p) => p.isPublished).length,
      activityPrograms: all.filter((p) => p.programType === OrganizationProgramType.ACTIVITY)
        .length,
      tripPrograms: all.filter((p) => p.programType === OrganizationProgramType.TRIP).length,
      totalParticipants,
      mostJoinedPrograms: [...all]
        .sort((a, b) => b.participantCount - a.participantCount)
        .slice(0, 5),
    };
  }

  /**
   * A single activity is lighter than a full program: travellers add it to their own trip instead
   * of joining, so it has no accommodation, deposit, participant documents or meeting
   * instructions. It has no date: it has a duration (`durationMinutes`) and the traveller picks
   * the trip day and start time. Its location is the meeting point (label + pin). Switching a program to an activity clears those full-program
   * fields; accommodation groups are removed (bookings keep what was chosen).
   */
  private forType<T extends UpdateOrganizationProgramDto>(
    input: T,
    current?: OrganizationProgram,
  ): T {
    const type = input.programType ?? current?.programType;
    // Only single activities have a duration in minutes.
    if (type !== OrganizationProgramType.ACTIVITY) return { ...input, durationMinutes: null };
    // The city decides which trips the activity can be added to, so an activity needs one.
    // Small updates such as publishing still work on older activities saved without a city.
    const fullSave = !current || input.programType !== undefined || input.city !== undefined;
    const city = input.city !== undefined ? input.city : current?.city;
    if (fullSave && !city?.trim())
      throw new BadRequestException('Pick the city where the activity takes place.');
    return {
      ...input,
      accommodationGroups: [],
      depositAmount: null,
      depositPercentage: null,
      documents: null,
      meetingInstructions: null,
      // An activity has no date of its own: the traveller places it on a day of their trip.
      departureStartDate: null,
      departureEndDate: null,
      durationDays: 1,
    };
  }

  /** A program takes a fixed deposit or a percentage of the price, not both. */
  private assertDeposit(dto: { depositAmount?: number | null; depositPercentage?: number | null }) {
    if (dto.depositAmount != null && dto.depositPercentage != null)
      throw new BadRequestException(
        'Set either a deposit amount or a deposit percentage, not both.',
      );
  }

  /** Setting one kind of partial payment clears the other. */
  private depositFields(dto: { depositAmount?: number | null; depositPercentage?: number | null }) {
    if (dto.depositPercentage != null)
      return { depositPercentage: dto.depositPercentage, depositAmount: null };
    if (dto.depositAmount != null)
      return { depositAmount: dto.depositAmount, depositPercentage: null };
    return {};
  }

  /** The program, if this organization runs it. */
  ownedProgram(id: number, organizationId: number) {
    return this.owned(id, organizationId);
  }

  private async owned(id: number, organizationId: number) {
    const program = await this.programs.findOne({ where: { id, organizationId } });
    if (!program) throw new NotFoundException(`Program #${id} not found`);
    return program;
  }
  private assertDeparture(dto: CreateOrganizationProgramDto) {
    if (dto.programType !== OrganizationProgramType.TRIP) return;
    if (
      !dto.departureStartDate ||
      !dto.departureEndDate ||
      dto.departureEndDate < dto.departureStartDate
    )
      throw new BadRequestException('Trip offers need valid fixed departure start and end dates.');
    if (
      dto.price == null ||
      dto.maxGroupSize == null ||
      !dto.meetingPoint ||
      !dto.meetingInstructions
    )
      throw new BadRequestException(
        'Trip offers need price, group size, meeting point, and meeting instructions.',
      );
    if (dto.depositAmount != null && dto.depositAmount > dto.price)
      throw new BadRequestException('Deposit amount cannot exceed the full price.');
  }
  /** A meeting pin needs both coordinates, or neither. */
  private assertMeetingPin(dto: {
    meetingLatitude?: number | null;
    meetingLongitude?: number | null;
  }) {
    if ((dto.meetingLatitude == null) !== (dto.meetingLongitude == null))
      throw new BadRequestException('Give both meetingLatitude and meetingLongitude, or neither.');
  }
  /** Program images in upload order, with the chosen cover image first. */
  private async programImages(programId: number, coverImageId?: number | null) {
    const images = await this.media.find({
      where: { type: MediaType.PROGRAM, entityId: programId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    const cover = images.findIndex((image) => image.id === coverImageId);
    return cover > 0
      ? [images[cover], ...images.slice(0, cover), ...images.slice(cover + 1)]
      : images;
  }
  private async withImages(programs: OrganizationProgram[]) {
    const images = await Promise.all(
      programs.map((program) => this.programImages(program.id, program.coverImageId)),
    );
    return programs.map((program, index) => ({ ...program, images: images[index] }));
  }
  /** Every stop has to end after it starts on its day, or it could never be added to a trip. */
  private assertStopTimes(stops: { name?: string; startTime?: string; endTime?: string }[]) {
    const bad = stops.find(
      (s) => s.startTime && s.endTime && normalizeTime(s.endTime) <= normalizeTime(s.startTime),
    );
    if (bad) {
      throw new BadRequestException(
        `“${bad.name ?? 'A stop'}” runs ${bad.startTime!.slice(0, 5)}–${bad.endTime!.slice(0, 5)}: it must end after it starts, on the same day.`,
      );
    }
  }

  private content(dto: CreateOrganizationProgramDto) {
    if (dto.programType === OrganizationProgramType.ACTIVITY && dto.activity) {
      this.assertStopTimes([dto.activity]);
      return dto.activity as unknown as Record<string, unknown>;
    }
    if (dto.programType === OrganizationProgramType.TRIP && dto.itinerary?.length) {
      this.assertStopTimes(dto.itinerary);
      return dto.itinerary as unknown as Record<string, unknown>[];
    }
    throw new BadRequestException(
      dto.programType === OrganizationProgramType.ACTIVITY
        ? 'activity is required for an activity program'
        : 'itinerary is required for a trip program',
    );
  }
}
