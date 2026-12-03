import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  Matches,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ActivityDetailsDto } from '../../trips/dto/activity.dto';
import { OrganizationProgramType } from '../entities/organization-program.entity';
import { OrganizationBookingPayment } from '../entities/organization-booking.entity';
import { DATE_REGEX } from '../../trips/trip.utils';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export const PROGRAM_DIFFICULTIES = ['easy', 'moderate', 'challenging'] as const;

export class ProgramItineraryStopDto {
  @ApiProperty({ example: 36.7992 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;
  @ApiProperty({ example: 10.1802 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;
  @ApiProperty({ example: 'Bab El Bhar' }) @IsString() @IsNotEmpty() @MaxLength(150) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @ApiPropertyOptional({
    example: '09:30',
    description: 'Free text such as 09:30 or Day 2 morning',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  time?: string | null;
}

/** One accommodation option. Send `id` to keep an existing option; omit it to add a new one. */
export class ProgramAccommodationDto {
  @ApiPropertyOptional({ description: 'Id of an existing option to keep and update' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;
  @ApiProperty({ example: 'Double room' }) @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @ApiProperty({ example: 350, description: 'Added to the program price, per participant' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fee: number;
  @ApiPropertyOptional({ example: 'Two beds, shared bathroom' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;
  @ApiPropertyOptional({ example: 6, description: 'Places for this option; empty = no limit' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number | null;
}

/** A group of options, e.g. "Hotel stays" or "Food". Participants pick one option per group. */
export class ProgramAccommodationGroupDto {
  @ApiPropertyOptional({ description: 'Id of an existing group to keep and update' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;
  @ApiProperty({ example: 'Hotel stays' }) @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @ApiPropertyOptional({ default: true, description: 'Participants must pick an option to join' })
  @IsOptional()
  @IsBoolean()
  required?: boolean;
  @ApiProperty({ type: [ProgramAccommodationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProgramAccommodationDto)
  options: ProgramAccommodationDto[];
}

export class CreateOrganizationProgramDto {
  @ApiProperty({ enum: OrganizationProgramType })
  @IsEnum(OrganizationProgramType)
  programType: OrganizationProgramType;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) destination?: string | null;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationDays?: number;
  @ApiPropertyOptional({
    example: 180,
    description: 'Single activities: duration in minutes, 15 to 1440 (one day)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(1440)
  durationMinutes?: number | null;
  @ApiPropertyOptional({ example: 'Tunis', description: 'Single activities: the city (required)' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  city?: string | null;
  @ApiPropertyOptional({ description: 'Google placeId of the city, from GET /places city search' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  cityPlaceId?: string | null;
  @ApiPropertyOptional({
    type: ActivityDetailsDto,
    description: 'Required for an activity program',
  })
  @ValidateIf((o) => o.programType === OrganizationProgramType.ACTIVITY)
  @IsObject()
  // Without ValidateNested/Type the nested fields were stripped and the program was saved empty.
  @ValidateNested()
  @Type(() => ActivityDetailsDto)
  activity?: ActivityDetailsDto;
  @ApiPropertyOptional({ type: [ActivityDetailsDto], description: 'Required for a trip program' })
  @ValidateIf((o) => o.programType === OrganizationProgramType.TRIP)
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ActivityDetailsDto)
  itinerary?: ActivityDetailsDto[];
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() isPublished?: boolean;

  @ApiPropertyOptional({ example: 'Food & drink' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string | null;
  @ApiPropertyOptional({ example: 45, description: 'Price per person' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number | null;
  @ApiPropertyOptional({ example: 'EUR' }) @IsOptional() @IsString() @Length(3, 3) currency?:
    string | null;
  @ApiPropertyOptional({ enum: PROGRAM_DIFFICULTIES })
  @IsOptional()
  @IsIn(PROGRAM_DIFFICULTIES)
  difficulty?: (typeof PROGRAM_DIFFICULTIES)[number] | null;
  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxGroupSize?: number | null;
  @ApiPropertyOptional({ type: [String], example: ['English', 'French'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  languages?: string[] | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  highlights?: string[] | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  included?: string[] | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  excluded?: string[] | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  whatToBring?: string[] | null;
  @ApiPropertyOptional({ example: 'Bab El Bhar gate, Tunis' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  meetingPoint?: string | null;
  @ApiPropertyOptional({ example: 36.7992, description: 'Give together with meetingLongitude' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  meetingLatitude?: number | null;
  @ApiPropertyOptional({ example: 10.1802, description: 'Give together with meetingLatitude' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  meetingLongitude?: number | null;
  @ApiPropertyOptional({
    type: [ProgramItineraryStopDto],
    description: 'Map stops in visiting order',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProgramItineraryStopDto)
  itineraryStops?: ProgramItineraryStopDto[] | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) cancellationPolicy?:
    string | null;
  @ApiPropertyOptional({
    example: 'No refunds within 7 days of departure. 50% refund before that.',
    description: 'Shown to participants before they leave the program',
  })
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  refundPolicy?: string | null;
  @ApiPropertyOptional({ example: 'https://example.com/book' })
  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  bookingUrl?: string | null;
  @ApiPropertyOptional({ example: '2027-06-12' })
  @IsOptional()
  @Matches(DATE_REGEX)
  departureStartDate?: string | null;
  @ApiPropertyOptional({ example: '2027-06-15' })
  @IsOptional()
  @Matches(DATE_REGEX)
  departureEndDate?: string | null;
  @ApiPropertyOptional({
    example: 120,
    description: 'Agency-set amount required to reserve a place',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  depositAmount?: number | null;
  @ApiPropertyOptional({
    example: 30,
    description:
      'Partial payment as a percentage of the price (1–99). Replaces depositAmount when set: the deposit is price × percentage / 100.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(99)
  depositPercentage?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(3000) meetingInstructions?:
    string | null;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() @ArrayMaxSize(20) documents?:
    { title: string; url: string }[] | null;
  @ApiPropertyOptional({
    type: [ProgramAccommodationGroupDto],
    description:
      'The full list of accommodation groups with their options. Groups or options left out are removed; an empty list removes them all. Omit to leave them unchanged.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ProgramAccommodationGroupDto)
  accommodationGroups?: ProgramAccommodationGroupDto[];
}

export class SetProgramCoverDto {
  @ApiProperty({ description: 'Id of one of this program’s images' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  imageId: number;
}

export class UpdateOrganizationProgramDto extends PartialType(CreateOrganizationProgramDto) {}

export class AdminPublishProgramDto {
  @ApiProperty() @IsBoolean() isPublished: boolean;
}

export class JoinOrganizationProgramDto {
  @ApiPropertyOptional({
    enum: OrganizationBookingPayment,
    default: OrganizationBookingPayment.FULL,
    description: 'Ignored for free programs',
  })
  @IsOptional()
  @IsEnum(OrganizationBookingPayment)
  payment?: OrganizationBookingPayment;

  @ApiPropertyOptional({
    type: [Number],
    description: 'Chosen option ids, at most one per accommodation group; required groups need one',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  accommodationIds?: number[];
}

export class CreateOrganizationProgramMessageDto {
  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'Optional when a photo is attached (multipart field "image")',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  content?: string;
}

export class ProgramChatQueryDto {
  @ApiPropertyOptional({ description: 'Load messages older than this message id' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 30;
}

export class MarkProgramChatReadDto {
  @ApiPropertyOptional({
    description: 'Read up to this message id; defaults to the newest message',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  messageId?: number;
}

export const PROGRAM_WHEN = ['upcoming', 'past'] as const;
export class MyProgramsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: PROGRAM_WHEN,
    default: 'upcoming',
    description: 'past = the departure has ended',
  })
  @IsOptional()
  @IsIn(PROGRAM_WHEN)
  when: (typeof PROGRAM_WHEN)[number] = 'upcoming';
}
