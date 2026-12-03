import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';
import { OrganizationProgram } from './organization-program.entity';
import type { AccommodationSelection } from './program-accommodation.entity';

export enum OrganizationBookingPayment {
  DEPOSIT = 'deposit',
  FULL = 'full',
}
/** A booking is the user's participation in a program; leaving keeps the row so they can rejoin. */
export enum OrganizationBookingStatus {
  JOINED = 'joined',
  LEFT = 'left',
}

@Entity('organization_bookings')
@Index(['programId', 'userId'], { unique: true })
@Index(['userId', 'status'])
export class OrganizationBooking extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;
  @Column({ name: 'user_id' }) userId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;
  /** One option per accommodation group (hotel, food…), copied as it was when booked. */
  @Column({ name: 'accommodation_selections', type: 'json', nullable: true })
  accommodationSelections: AccommodationSelection[] | null;
  /** The chosen options' fees added together, on top of the program price. */
  @Column({
    name: 'accommodation_fee',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  accommodationFee: number | null;
  @Column({ type: 'enum', enum: OrganizationBookingPayment }) payment: OrganizationBookingPayment;
  @Column({
    name: 'amount_paid',
    type: 'decimal',
    precision: 10,
    scale: 2,
    transformer: { to: (v: number) => v, from: (v: string) => Number(v) },
  })
  amountPaid: number;
  @Column({
    name: 'amount_due',
    type: 'decimal',
    precision: 10,
    scale: 2,
    transformer: { to: (v: number) => v, from: (v: string) => Number(v) },
  })
  amountDue: number;
  @Column({ name: 'mock_receipt_number', length: 80 }) mockReceiptNumber: string;
  @Column({
    type: 'enum',
    enum: OrganizationBookingStatus,
    default: OrganizationBookingStatus.JOINED,
  })
  status: OrganizationBookingStatus;
  @Column({ name: 'joined_at', type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  joinedAt: Date;
  @Column({ name: 'left_at', type: 'datetime', nullable: true }) leftAt: Date | null;
}
