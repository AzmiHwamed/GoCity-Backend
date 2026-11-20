import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { TripVisibility } from '../../trips/trip.enums';

export class AdminTripsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search by trip name, city or owner name/email' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: TripVisibility })
  @IsOptional()
  @IsEnum(TripVisibility)
  visibility?: TripVisibility;
}
