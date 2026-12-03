import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';
import { OrganizationProgram } from '../entities/organization-program.entity';
import { OrganizationBookingPayment } from '../entities/organization-booking.entity';
import type { AccommodationSelection } from '../entities/program-accommodation.entity';

export enum ProgramPaymentStatus {
  /** Checkout created; the payer hasn't paid yet. */
  INITIATED = 'initiated',
  PAID = 'paid',
  FAILED = 'failed',
  REFUNDED = 'refunded',
  VOIDED = 'voided',
}

/** One attempt to pay a program fee through a Moyasar invoice. A paid attempt makes the user a participant. */
@Entity('program_payments')
@Index(['programId', 'userId'])
export class ProgramPayment extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;

  @Column({ name: 'user_id' }) userId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The booking this payment created or renewed, once paid. */
  @Column({ name: 'booking_id', type: 'int', nullable: true }) bookingId: number | null;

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
  /** In the currency's smallest unit (halalas for SAR), as Moyasar expects. */
  @Column({ type: 'int' }) amount: number;
  @Column({ length: 3 }) currency: string;
  /**
   * What this attempt is worth in the program's own currency (booking amounts use it).
   * Set when the charge is converted into another currency; null on older rows = same currency.
   */
  @Column({
    name: 'program_amount',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  programAmount: number | null;
  @Column({ name: 'program_currency', type: 'varchar', length: 3, nullable: true })
  programCurrency: string | null;
  /** 1 program currency = exchangeRate charge currency, at checkout. */
  @Column({
    name: 'exchange_rate',
    type: 'decimal',
    precision: 18,
    scale: 8,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  exchangeRate: number | null;
  @Column({
    type: 'enum',
    enum: ProgramPaymentStatus,
    default: ProgramPaymentStatus.INITIATED,
  })
  status: ProgramPaymentStatus;

  /** The Moyasar invoice (hosted checkout) created for this attempt. */
  @Index({ unique: true })
  @Column({ name: 'moyasar_invoice_id', type: 'varchar', length: 64, nullable: true })
  moyasarInvoiceId: string | null;
  /** The invoice's paid Moyasar payment, once there is one. */
  @Index({ unique: true })
  @Column({ name: 'moyasar_payment_id', type: 'varchar', length: 64, nullable: true })
  moyasarPaymentId: string | null;
  /** creditcard, applepay, stcpay, … */
  @Column({ name: 'source_type', type: 'varchar', length: 20, nullable: true })
  sourceType: string | null;
  /** Moyasar's message for the last status, e.g. why a card was declined. */
  @Column({ type: 'varchar', length: 255, nullable: true }) message: string | null;
  @Column({ name: 'paid_at', type: 'datetime', nullable: true }) paidAt: Date | null;
}
