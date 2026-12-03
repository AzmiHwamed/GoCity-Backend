import { Module } from '@nestjs/common';
import { TravelerCoreModule } from '../traveler-core/traveler-core.module';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthConfig } from '../../config/auth.config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Media } from '../media/entities/media.entity';
import { MediaModule } from '../media/media.module';
import {
  AdminProgramsController,
  OrganizationProfilesController,
  MyProgramsController,
  OrganizationsController,
  PublicProgramsController,
} from './organizations.controller';
import { OrganizationProgram } from './entities/organization-program.entity';
import { OrganizationBooking } from './entities/organization-booking.entity';
import {
  ProgramAccommodation,
  ProgramAccommodationGroup,
} from './entities/program-accommodation.entity';
import { OrganizationProgramMessage } from './entities/organization-program-message.entity';
import { OrganizationsService } from './organizations.service';
import { OrganizationProgramChatRead } from './entities/organization-program-chat-read.entity';
import { ProgramChatGateway } from './chat/program-chat.gateway';
import { ProgramChatMembership } from './chat/program-chat-membership';
import { ProgramChatService } from './chat/program-chat.service';
import { OrganizationProgramDocument } from './documents/organization-program-document.entity';
import { ProgramDocumentsService } from './documents/program-documents.service';
import {
  OrganizerProgramDocumentsController,
  ProgramDocumentsController,
} from './documents/program-documents.controller';
import { CurrencyModule } from '../currency/currency.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProgramPayment } from './payments/program-payment.entity';
import { MoyasarClient } from './payments/moyasar.client';
import { ProgramPaymentsService } from './payments/program-payments.service';
import {
  MoyasarCallbackController,
  OrganizerProgramBookingsController,
  ProgramPaymentsController,
} from './payments/program-payments.controller';

@Module({
  imports: [
    TravelerCoreModule,
    TypeOrmModule.forFeature([
      OrganizationProgram,
      OrganizationBooking,
      ProgramAccommodationGroup,
      ProgramAccommodation,
      OrganizationProgramMessage,
      OrganizationProgramChatRead,
      OrganizationProgramDocument,
      ProgramPayment,
      User,
      Media,
    ]),
    MediaModule,
    NotificationsModule,
    CurrencyModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<AuthConfig>('auth').jwtSecret,
      }),
    }),
  ],
  controllers: [
    OrganizerProgramDocumentsController,
    ProgramDocumentsController,
    ProgramPaymentsController,
    OrganizerProgramBookingsController,
    MoyasarCallbackController,

    MyProgramsController,
    OrganizationsController,
    PublicProgramsController,
    OrganizationProfilesController,
    AdminProgramsController,
  ],
  providers: [
    OrganizationsService,
    ProgramChatService,
    ProgramChatMembership,
    ProgramChatGateway,
    ProgramDocumentsService,
    MoyasarClient,
    ProgramPaymentsService,
  ],
})
export class OrganizationsModule {}
