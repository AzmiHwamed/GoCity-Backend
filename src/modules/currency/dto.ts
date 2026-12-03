import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

const CODE = /^[A-Z]{3}$/;
const CODE_MESSAGE = (field: string) => `${field} must be a 3-letter currency code like USD`;

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** "EUR,gbp" or ?to=EUR&to=GBP → ['EUR', 'GBP'] */
const codeList = ({ value }: { value: unknown }) => {
  const parts = (Array.isArray(value) ? value : [value])
    .flatMap((v) => String(v ?? '').split(','))
    .map((v) => v.trim().toUpperCase())
    .filter(Boolean);
  return [...new Set(parts)];
};

/* ───────── Queries ───────── */

export class CurrenciesQueryDto {
  @ApiPropertyOptional({
    enum: ['all'],
    description: 'Pass "all" to include retired currencies (e.g. DEM, FRF). Crypto and metals are never listed.',
  })
  @IsOptional()
  @IsIn(['all'])
  scope?: 'all';
}

export class LatestRatesQueryDto {
  @ApiPropertyOptional({ example: 'USD', default: 'EUR', description: 'Base currency' })
  @IsOptional()
  @Transform(upper)
  @Matches(CODE, { message: CODE_MESSAGE('from') })
  from?: string;

  @ApiPropertyOptional({
    example: 'EUR,GBP',
    type: String,
    description: 'Comma-separated target currencies. Leave empty for every available rate.',
  })
  @IsOptional()
  @Transform(codeList)
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(CODE, { each: true, message: CODE_MESSAGE('to') })
  to?: string[];
}

export class ConvertQueryDto {
  @ApiProperty({ example: 10, description: 'Amount in the `from` currency' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000_000_000)
  amount: number;

  @ApiProperty({ example: 'USD' })
  @Transform(upper)
  @Matches(CODE, { message: CODE_MESSAGE('from') })
  from: string;

  @ApiProperty({ example: 'EUR' })
  @Transform(upper)
  @Matches(CODE, { message: CODE_MESSAGE('to') })
  to: string;
}

/* ───────── Responses ───────── */

export class CurrencyDto {
  @ApiProperty({ example: 'USD' })
  code: string;

  @ApiProperty({ example: 'United States Dollar' })
  name: string;

  @ApiPropertyOptional({ example: '$', nullable: true, type: String })
  symbol: string | null;

}

export class LatestRatesDto {
  @ApiProperty({ example: 'USD' })
  base: string;

  @ApiProperty({ example: '2026-11-24', description: 'Date of the most recent rate returned' })
  date: string;

  @ApiProperty({
    example: { EUR: 0.9512, GBP: 0.7934 },
    description: '1 unit of base = rate units of each currency',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  rates: Record<string, number>;
}

export class ConversionDto {
  @ApiProperty({ example: 10 })
  amount: number;

  @ApiProperty({ example: 'USD' })
  from: string;

  @ApiProperty({ example: 'EUR' })
  to: string;

  @ApiProperty({ example: 0.9512, description: '1 from = rate to' })
  rate: number;

  @ApiProperty({ example: 9.512, description: 'amount × rate, rounded to 4 decimals' })
  result: number;

  @ApiProperty({ example: '2026-11-24', description: 'Date of the rate used' })
  date: string;
}
