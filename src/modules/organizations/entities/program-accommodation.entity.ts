import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { OrganizationProgram } from './organization-program.entity';

const money = {
  to: (v: number) => v,
  from: (v: string) => Number(v),
};

/**
 * A group of accommodation choices on a program, e.g. "Hotel stays" or "Food". A participant picks
 * one option per group; a required group must be answered to join.
 * Removing a group or option soft-deletes it, and bookings keep what was chosen.
 */
@Entity('program_accommodation_groups')
@Index(['programId', 'sortOrder'])
export class ProgramAccommodationGroup extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;

  @Column({ length: 120 }) name: string;
  @Column({ type: 'boolean', default: true }) required: boolean;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
}

/** One choice inside a group, e.g. "Double room – 350 SAR". Its fee is added to the program price. */
@Entity('program_accommodations')
// Same index as the first version of this table, so schema sync doesn't drop the one the program FK uses.
@Index(['programId', 'sortOrder'])
export class ProgramAccommodation extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;

  @Column({ name: 'group_id' }) groupId: number;
  @ManyToOne(() => ProgramAccommodationGroup, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'group_id' })
  group?: Relation<ProgramAccommodationGroup>;

  @Column({ length: 120 }) name: string;
  /** Added to the program price, per participant, in the program currency. */
  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0, transformer: money })
  fee: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) description: string | null;
  /** How many participants can pick this option; null = no limit beyond the group size. */
  @Column({ type: 'int', nullable: true }) capacity: number | null;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
}

/** What a participant chose in one group, copied onto the booking and payment when they join. */
export interface AccommodationSelection {
  groupId: number;
  groupName: string;
  optionId: number;
  optionName: string;
  fee: number;
}
