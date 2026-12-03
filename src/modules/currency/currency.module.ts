import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { CurrencyController } from './currency.controller';
import { CurrencyService } from './currency.service';

@Module({
  // In-memory cache of Frankfurter responses (currency list 1 day, rates 10 min).
  imports: [CacheModule.register({ max: 500 })],
  controllers: [CurrencyController],
  providers: [CurrencyService],
  exports: [CurrencyService], // e.g. trip expenses can convert to the trip currency
})
export class CurrencyModule {}
