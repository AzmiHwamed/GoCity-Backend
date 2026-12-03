import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';

export enum TokenPurchaseStatus {
  /** Checkout created; not paid yet. */
  INITIATED = 'initiated',
  PAID = 'paid',
  FAILED = 'failed',
}

/**
 * One attempt to buy Traveler tokens in GoCity through a Moyasar invoice. A paid purchase is
 * credited to the shared TravelerCore wallet (same balance as SmartTravel) exactly once.
 */
@Entity('token_purchases')
@Index('IDX_token_purchases_user', ['userId', 'createdAt'])
export class TokenPurchase extends BaseEntity {
  @Column({ name: 'user_id' }) userId: number;

  /** TravelerCore subject whose shared wallet receives the tokens. */
  @Column({ name: 'core_subject', type: 'varchar', length: 36 }) coreSubject: string;

  /** TravelerCore token package id (managed in SmartTravel's admin). */
  @ApiProperty() @Column({ name: 'package_id', type: 'varchar', length: 64 }) packageId: string;
  @ApiProperty({ example: '100 tokens' }) @Column({ name: 'package_name', type: 'varchar', length: 150 }) packageName: string;
  @ApiProperty({ example: 100 }) @Column({ name: 'token_count', type: 'int' }) tokenCount: number;

  /** Charged amount in the smallest currency unit (Moyasar). */
  @ApiProperty({ example: 3750 }) @Column({ type: 'int' }) amount: number;
  @ApiProperty({ example: 'SAR' }) @Column({ type: 'varchar', length: 3 }) currency: string;

  @ApiProperty({ enum: TokenPurchaseStatus })
  @Column({ type: 'enum', enum: TokenPurchaseStatus, default: TokenPurchaseStatus.INITIATED })
  status: TokenPurchaseStatus;

  @Column({ name: 'moyasar_invoice_id', type: 'varchar', length: 64, nullable: true })
  @Index('IDX_token_purchases_invoice', { unique: true })
  moyasarInvoiceId: string | null;

  /** When the tokens were added to the shared wallet (null = not yet). */
  @ApiPropertyOptional({ nullable: true })
  @Column({ name: 'core_granted_at', type: 'datetime', nullable: true })
  coreGrantedAt: Date | null;

  @ApiPropertyOptional({ nullable: true }) @Column({ type: 'varchar', length: 255, nullable: true }) message: string | null;
}
