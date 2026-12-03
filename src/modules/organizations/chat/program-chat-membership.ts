import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  OrganizationProgram,
  OrganizationProgramType,
} from '../entities/organization-program.entity';
import {
  OrganizationBooking,
  OrganizationBookingStatus,
} from '../entities/organization-booking.entity';

export interface ProgramChatMember {
  program: OrganizationProgram;
  isOrganizer: boolean;
}

/**
 * Who may read and write a program's group chat: the organization that runs it and its current
 * participants. Someone who left the program loses access straight away.
 */
@Injectable()
export class ProgramChatMembership {
  constructor(
    @InjectRepository(OrganizationProgram)
    private readonly programs: Repository<OrganizationProgram>,
    @InjectRepository(OrganizationBooking)
    private readonly bookings: Repository<OrganizationBooking>,
  ) {}

  /** The member's role, or null when the user may not use this chat. */
  async check(programId: number, userId: number): Promise<ProgramChatMember | null> {
    const program = await this.programs.findOne({ where: { id: programId } });
    // Single activities are added to trips, not joined, so they have no group chat.
    if (!program || program.programType === OrganizationProgramType.ACTIVITY) return null;
    if (program.organizationId === userId) return { program, isOrganizer: true };
    const joined = await this.bookings.exists({
      where: { programId, userId, status: OrganizationBookingStatus.JOINED },
    });
    return joined ? { program, isOrganizer: false } : null;
  }

  async assert(programId: number, userId: number): Promise<ProgramChatMember> {
    const member = await this.check(programId, userId);
    if (member) return member;
    const program = await this.programs.findOne({ where: { id: programId } });
    if (!program) throw new NotFoundException(`Program #${programId} not found`);
    if (program.programType === OrganizationProgramType.ACTIVITY)
      throw new ForbiddenException('Activities don’t have a group chat.');
    throw new ForbiddenException('Join this program to use its group chat.');
  }

  /** Everyone in the chat: the organizer first, then current participants. */
  async memberIds(program: OrganizationProgram): Promise<number[]> {
    const rows = await this.bookings.find({
      where: { programId: program.id, status: OrganizationBookingStatus.JOINED },
      select: { id: true, userId: true },
    });
    return [program.organizationId, ...rows.map((r) => r.userId)];
  }
}
