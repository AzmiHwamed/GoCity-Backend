import { Module } from '@nestjs/common';
import { User } from '../users/entities/user.entity';
import { TripCoreSyncService } from './services/trip-core-sync.service';
import { ExpenseCoreSyncService } from './services/expense-core-sync.service';
import { SharedTripsController } from './controllers/shared-trips.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailModule } from '../mail/mail.module';
import { MediaModule } from '../media/media.module';
import { PlacesModule } from '../places/places.module';
import { UsersModule } from '../users/users.module';
import { TripAccessService } from './access/trip-access.service';
import { TripRoleGuard } from './access/trip-role.guard';
import { TripActivitiesController } from './controllers/trip-activities.controller';
import { TripIdeasController } from './controllers/trip-ideas.controller';
import {
  MyInvitationsController,
  TripInvitationsController,
} from './controllers/trip-invitations.controller';
import { TripMembersController } from './controllers/trip-members.controller';
import { TripsController } from './controllers/trips.controller';
import { UserProfilesController } from './controllers/user-profiles.controller';
import { TripGalleryController } from './controllers/trip-gallery.controller';
import { TripExpensesController } from './controllers/trip-expenses.controller';
import { IdeaVote } from './entities/idea-vote.entity';
import { TripActivity } from './entities/trip-activity.entity';
import { TripIdea } from './entities/trip-idea.entity';
import { TripInvitation } from './entities/trip-invitation.entity';
import { TripMember } from './entities/trip-member.entity';
import { TripExpense } from './entities/trip-expense.entity';
import { TripTip } from './entities/trip-tip.entity';
import { Trip } from './entities/trip.entity';
import { CoreSyncOutbox } from './entities/core-sync-outbox.entity';
import { Media } from '../media/entities/media.entity';
import { TripActivitiesService } from './services/trip-activities.service';
import { TripIdeasService } from './services/trip-ideas.service';
import { TripInvitationsService } from './services/trip-invitations.service';
import { TripMembersService } from './services/trip-members.service';
import { TripExpensesService } from './services/trip-expenses.service';
import { TripGalleryService } from './services/trip-gallery.service';
import { TripsService } from './services/trips.service';
import { TripRouteService } from './services/trip-route.service';
import { TripRouteController } from './controllers/trip-route.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { Favorite } from '../favorites/entities/favorite.entity';
import { OrganizationProgram } from '../organizations/entities/organization-program.entity';
import { TripMessage } from './entities/trip-message.entity';
import { TripChatRead } from './entities/trip-chat-read.entity';
import { TripMessagesController } from './controllers/trip-messages.controller';
import { TripMessagesService } from './services/trip-messages.service';
import { TripChatGateway } from './trip-chat.gateway';
import { ProgramStopsController } from './program-stops/program-stops.controller';
import { ProgramStopsService } from './program-stops/program-stops.service';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthConfig } from '../../config/auth.config';
import { TravelerCoreModule } from '../traveler-core/traveler-core.module';
import { CurrencyModule } from '../currency/currency.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Trip,
      CoreSyncOutbox,
      TripMember,
      TripInvitation,
      TripActivity,
      TripIdea,
      IdeaVote,
      TripTip,
      TripExpense,
      Media,
      Favorite,
      OrganizationProgram,
      TripMessage,
      TripChatRead,
      User,
    ]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ secret: config.getOrThrow<AuthConfig>('auth').jwtSecret }),
    }),
    UsersModule,
    MailModule,
    MediaModule,
    PlacesModule,
    NotificationsModule,
    TravelerCoreModule,
    CurrencyModule, // expense totals in the viewer's currency
  ],
  controllers: [
    TripsController,
    TripRouteController,
    TripMembersController,
    TripInvitationsController,
    MyInvitationsController,
    TripActivitiesController,
    TripIdeasController,
    UserProfilesController,
    TripGalleryController,
    TripExpensesController,
    TripMessagesController,
    ProgramStopsController,
    SharedTripsController,
  ],
  providers: [
    TripAccessService,
    TripRouteService,
    TripRoleGuard,
    TripsService,
    TripGalleryService,
    TripExpensesService,
    TripMembersService,
    TripInvitationsService,
    TripActivitiesService,
    TripIdeasService,
    TripMessagesService,
    TripChatGateway,
    ProgramStopsService,
    TripCoreSyncService,
    ExpenseCoreSyncService,
  ],
  // For features that live inside a trip (e.g. chat): reuse @TripRole + TripRoleGuard.
  exports: [TripAccessService, TripRoleGuard, TypeOrmModule],
})
export class TripsModule {}
