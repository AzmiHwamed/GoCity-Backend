import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { MediaModule } from '../media/media.module';
import { User } from './entities/user.entity';
import { Favorite } from '../favorites/entities/favorite.entity';
import { Trip } from '../trips/entities/trip.entity';
import { Interest } from '../interests/entities/interest.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { LegalModule } from '../legal/legal.module';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { CurrencyModule } from '../currency/currency.module';
import { AccountDeletionService } from './account-deletion.service';
import { TravelerCoreModule } from '../traveler-core/traveler-core.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, RefreshToken, Trip, Favorite, Interest]),
    MediaModule,
    LegalModule,
    CurrencyModule,
    TravelerCoreModule,
  ],
  controllers: [UsersController],
  providers: [UsersService, AdminBootstrapService, AccountDeletionService],
  exports: [UsersService],
})
export class UsersModule {}
