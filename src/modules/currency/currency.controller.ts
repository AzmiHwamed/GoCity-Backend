import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ResponseTitle } from '../../common/response/api-response';
import { Public } from '../auth/decorators';
import {
  ConversionDto,
  ConvertQueryDto,
  CurrenciesQueryDto,
  CurrencyDto,
  LatestRatesDto,
  LatestRatesQueryDto,
} from './dto';
import { CurrencyService } from './currency.service';

/** Exchange rates and conversions (Frankfurter API, reference rates, no API key). Public: no token needed. */
@Public()
@ApiTags('Currency')
@ApiServiceUnavailableResponse({ description: 'Frankfurter API is down or rate-limiting us' })
@Controller('currency')
export class CurrencyController {
  constructor(private readonly currency: CurrencyService) {}

  @Get('currencies')
  @ApiOperation({ summary: 'List every supported currency (code, name, symbol)' })
  @ApiOkResponse({ type: [CurrencyDto] })
  @ResponseTitle('Currencies fetched')
  currencies(@Query() query: CurrenciesQueryDto): Promise<CurrencyDto[]> {
    return this.currency.getCurrencies(query.scope === 'all');
  }

  @Get('latest')
  @ApiOperation({
    summary: 'Latest exchange rates',
    description: 'e.g. ?from=USD&to=EUR,GBP. Omit `to` for every currency. Cached for 10 minutes.',
  })
  @ApiOkResponse({ type: LatestRatesDto })
  @ApiBadRequestResponse({ description: 'Invalid or unsupported currency code' })
  @ResponseTitle('Exchange rates fetched')
  latest(@Query() query: LatestRatesQueryDto): Promise<LatestRatesDto> {
    return this.currency.getLatestRates(query.from ?? 'EUR', query.to ?? []);
  }

  @Get('convert')
  @ApiOperation({
    summary: 'Convert an amount between two currencies',
    description: 'e.g. ?amount=10&from=USD&to=EUR, at the latest reference rate.',
  })
  @ApiOkResponse({ type: ConversionDto })
  @ApiBadRequestResponse({ description: 'Invalid amount or unsupported currency code' })
  @ResponseTitle('Amount converted')
  convert(@Query() query: ConvertQueryDto): Promise<ConversionDto> {
    return this.currency.convert(query.amount, query.from, query.to);
  }
}
