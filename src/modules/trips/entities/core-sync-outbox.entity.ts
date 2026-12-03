import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Durable retry record for a local mutation that could not be delivered to
 * Traveler Core. The local write remains authoritative until this record is
 * successfully replayed; no user action is lost during a Core outage.
 */
@Entity('core_sync_outbox')
@Index(['kind', 'localId'], { unique: true })
export class CoreSyncOutbox {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 32 })
  kind: 'trip' | 'expense';

  @Column({ type: 'int' })
  localId: number;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'datetime', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
