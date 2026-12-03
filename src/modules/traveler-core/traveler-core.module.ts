import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CurrencyModule } from '../currency/currency.module';
import { MoyasarClient } from '../organizations/payments/moyasar.client';
import { TokenPurchase } from './token-purchase.entity';
import { TokenPurchasesService } from './token-purchases.service';
import { User } from '../users/entities/user.entity';
import { TravelerCoreClient } from '../auth/traveler-core.client';
import { TravelerCoreProfileService } from './traveler-core-profile.service';
import { TravelerCoreWalletService } from './traveler-core-wallet.service';
import { WalletController } from './wallet.controller';

/** TravelerCore integration: SSO (auth), shared profile (users) and the shared token wallet. */
@Module({
  imports: [TypeOrmModule.forFeature([User, TokenPurchase]), CurrencyModule],
  controllers: [WalletController],
  providers: [TravelerCoreClient, TravelerCoreProfileService, TravelerCoreWalletService, TokenPurchasesService, MoyasarClient],
  exports: [TravelerCoreClient, TravelerCoreProfileService, TravelerCoreWalletService, TokenPurchasesService],
})
export class TravelerCoreModule {}
