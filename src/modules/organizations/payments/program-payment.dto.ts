import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsOptional, Min } from 'class-validator';
import { OrganizationBookingPayment } from '../entities/organization-booking.entity';

export class StartProgramPaymentDto {
  @ApiPropertyOptional({
    enum: OrganizationBookingPayment,
    default: OrganizationBookingPayment.FULL,
    description: 'Pay the full price, or the deposit when the program allows one.',
  })
  @IsOptional()
  @IsEnum(OrganizationBookingPayment)
  payment?: OrganizationBookingPayment;

  @ApiPropertyOptional({
    enum: ['app', 'web'],
    default: 'app',
    description:
      'Where Moyasar sends the payer back: app = MOYASAR_RETURN_URL, web = <APP_BASE_URL>/payment-result.',
  })
  @IsOptional()
  @IsIn(['app', 'web'])
  returnTo?: 'app' | 'web';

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
