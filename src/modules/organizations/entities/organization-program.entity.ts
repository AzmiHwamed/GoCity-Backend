import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';
import { decimalTransformer } from '../../../common/transformers/decimal.transformer';

/** One stop of the program route shown on the map, in visiting order. */
export interface ProgramItineraryStop {
  latitude: number;
  longitude: number;
  name: string;
  description?: string | null;
  time?: string | null;
}

/**
 * `trip` is a Full Program: dated, joined and paid as a whole, with accommodation, group chat,
 * documents and participants. `activity` is a Single Activity: a one-off experience (optional
 * date, time, location and price) that travellers add to one of their own trips instead of joining.
 */
export enum OrganizationProgramType {
  ACTIVITY = 'activity',
  TRIP = 'trip',
}

/** A reusable activity or an itinerary proposed by an organization. */
@Entity('organization_programs')
@Index(['organizationId', 'isPublished'])
export class OrganizationProgram extends BaseEntity {
  @Column({ name: 'organization_id' }) organizationId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Relation<User>;

  @ApiProperty({ enum: OrganizationProgramType })
  @Column({ name: 'program_type', type: 'enum', enum: OrganizationProgramType })
  programType: OrganizationProgramType;

  @ApiProperty() @Column({ length: 200 }) title: string;
  @ApiPropertyOptional() @Column({ type: 'text', nullable: true }) description: string | null;
  // Explicit type is required because `string | null` emits Object metadata at runtime.
  @ApiPropertyOptional() @Column({ type: 'varchar', length: 150, nullable: true }) destination:
    string | null;
  @ApiProperty({ example: 1 })
  @Column({ name: 'duration_days', type: 'int', default: 1 })
  durationDays: number;
  @ApiPropertyOptional({
    example: 180,
    description:
      'Single activities only: how long it takes, in minutes (max one day). The traveller picks the trip day and start time when adding it to a trip.',
  })
  @Column({ name: 'duration_minutes', type: 'int', nullable: true })
  durationMinutes: number | null;
  @ApiPropertyOptional({
    example: 'Tunis',
    description: 'City of the activity, picked like a trip city (required for single activities)',
  })
  @Column({ type: 'varchar', length: 150, nullable: true })
  city: string | null;
  @ApiPropertyOptional({ description: 'Google placeId of the city, compared with trip.cityPlaceId' })
  @Column({ name: 'city_place_id', type: 'varchar', length: 255, nullable: true })
  cityPlaceId: string | null;
  @ApiProperty({
    description: 'ActivityDetailsDto for activity programs, or an array of them for trip programs.',
  })
  @Column({ type: 'json' })
  content: Record<string, unknown> | Record<string, unknown>[];
  @ApiProperty() @Column({ name: 'is_published', default: false }) isPublished: boolean;
  @ApiProperty() @Column({ name: 'use_count', type: 'int', default: 0 }) useCount: number;

  // Detail fields shown on the program page. All nullable so existing rows keep working.
  @ApiPropertyOptional({ example: 'Food & drink' })
  @Column({ type: 'varchar', length: 80, nullable: true })
  category: string | null;
  @ApiPropertyOptional({ example: 45, description: 'Price per person' })
  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  price: number | null;
  @ApiPropertyOptional({ example: 'EUR' })
  @Column({ type: 'varchar', length: 3, nullable: true })
  currency: string | null;
  @ApiPropertyOptional({ example: 'easy', enum: ['easy', 'moderate', 'challenging'] })
  @Column({ type: 'varchar', length: 20, nullable: true })
  difficulty: string | null;
  @ApiPropertyOptional({ example: 12 })
  @Column({ name: 'max_group_size', type: 'int', nullable: true })
  maxGroupSize: number | null;
  @ApiPropertyOptional({ type: [String], example: ['English', 'French'] })
  @Column({ type: 'json', nullable: true })
  languages: string[] | null;
  @ApiPropertyOptional({ type: [String], example: ['Taste 8 local dishes'] })
  @Column({ type: 'json', nullable: true })
  highlights: string[] | null;
  @ApiPropertyOptional({ type: [String], example: ['Local guide', 'All tastings'] })
  @Column({ type: 'json', nullable: true })
  included: string[] | null;
  @ApiPropertyOptional({ type: [String], example: ['Hotel pickup'] })
  @Column({ type: 'json', nullable: true })
  excluded: string[] | null;
  @ApiPropertyOptional({ type: [String], example: ['Comfortable shoes'] })
  @Column({ name: 'what_to_bring', type: 'json', nullable: true })
  whatToBring: string[] | null;
  @ApiPropertyOptional({ example: 'Bab El Bhar gate, Tunis' })
  @Column({ name: 'meeting_point', type: 'varchar', length: 255, nullable: true })
  meetingPoint: string | null;
  @ApiPropertyOptional({ example: 36.7992, description: 'Map pin of the meeting point' })
  @Column({
    name: 'meeting_latitude',
    type: 'decimal',
    precision: 10,
    scale: 7,
    nullable: true,
    transformer: decimalTransformer,
  })
  meetingLatitude: number | null;
  @ApiPropertyOptional({ example: 10.1802 })
  @Column({
    name: 'meeting_longitude',
    type: 'decimal',
    precision: 10,
    scale: 7,
    nullable: true,
    transformer: decimalTransformer,
  })
  meetingLongitude: number | null;
  @ApiPropertyOptional({
    description: 'Ordered map stops drawn as the program route',
    example: [{ latitude: 36.7992, longitude: 10.1802, name: 'Bab El Bhar', time: '09:00' }],
  })
  @Column({ name: 'itinerary_stops', type: 'json', nullable: true })
  itineraryStops: ProgramItineraryStop[] | null;
  @ApiPropertyOptional({ example: 'Free cancellation up to 24 hours before.' })
  @Column({ name: 'cancellation_policy', type: 'text', nullable: true })
  cancellationPolicy: string | null;
  @ApiPropertyOptional({
    example: 'No refunds within 7 days of departure. 50% refund before that.',
    description: 'Shown to participants before they leave the program',
  })
  @Column({ name: 'refund_policy', type: 'text', nullable: true })
  refundPolicy: string | null;
  @ApiPropertyOptional({ example: 'https://example.com/book' })
  @Column({ name: 'booking_url', type: 'varchar', length: 500, nullable: true })
  bookingUrl: string | null;
  @ApiPropertyOptional({ description: 'Media id of the image shown first' })
  @Column({ name: 'cover_image_id', type: 'int', nullable: true })
  coverImageId: number | null;

  /** Fixed departure details. Required for a published trip offer. */
  @Column({ name: 'departure_start_date', type: 'date', nullable: true }) departureStartDate:
    string | null;
  @Column({ name: 'departure_end_date', type: 'date', nullable: true }) departureEndDate:
    string | null;
  @Column({
    name: 'deposit_amount',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  depositAmount: number | null;
  /**
   * Partial payment as a share of the price (1–99). When set, it replaces depositAmount:
   * the deposit is price × depositPercentage / 100.
   */
  @Column({
    name: 'deposit_percentage',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
    transformer: {
      to: (v?: number | null) => v,
      from: (v?: string | null) => (v == null ? null : Number(v)),
    },
  })
  depositPercentage: number | null;
  @Column({ name: 'meeting_instructions', type: 'text', nullable: true }) meetingInstructions:
    string | null;
  @Column({ type: 'json', nullable: true }) documents: { title: string; url: string }[] | null;
}

/** What a traveller pays to reserve a place, or null when the program takes no partial payment. */
export function programDeposit(program: {
  price?: number | null;
  depositAmount?: number | null;
  depositPercentage?: number | null;
}): number | null {
  const price = program.price ?? 0;
  if (price <= 0) return null;
  if (program.depositPercentage != null) return Math.round(price * program.depositPercentage) / 100;
  return program.depositAmount ?? null;
}
