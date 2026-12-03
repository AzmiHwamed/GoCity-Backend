import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One click on a partner link (Aviasales, Airalo, Holafly…) through GET /booking/go. Ids only:
 * no IP address, user agent or other personal data. sub_id is the same value sent to
 * Travelpayouts, so clicks here can be matched with its statistics.
 */
@Entity('partner_clicks')
@Index(['tripId'])
@Index(['userId'])
@Index(['createdAt'])
export class PartnerClick {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int', nullable: true })
  userId: number | null;

  @Column({ name: 'trip_id', type: 'int', nullable: true })
  tripId: number | null;

  /** booking: a trip's booking panel; travel: the standalone travel bookings page. */
  @Column({ length: 20 })
  screen: string;

  /** aviasales, airalo, holafly, travelpayouts… */
  @Column({ length: 30 })
  partner: string;

  /** What was clicked: "search", a flight (TP439-2027-01-15), an eSIM plan or card. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  offer: string | null;

  @Column({ name: 'sub_id', length: 60 })
  subId: string;

  @Column({ name: 'target_url', type: 'text' })
  targetUrl: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
