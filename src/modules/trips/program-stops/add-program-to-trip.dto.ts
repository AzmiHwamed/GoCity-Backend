import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Matches, Min } from 'class-validator';
import { TIME_REGEX } from '../trip.utils';

export class AddProgramToTripDto {
  @ApiProperty({ example: 12, description: 'Your trip (editor or owner)' })
  @IsInt()
  @Min(1)
  tripId: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Day of the trip to put the activity on. Default 1.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  dayNumber?: number;

  @ApiPropertyOptional({
    example: '10:00',
    description: 'When it starts that day (default 09:00); the end comes from the activity duration',
  })
  @IsOptional()
  @Matches(TIME_REGEX, { message: 'startTime must be HH:MM or HH:MM:SS' })
  startTime?: string;
}
