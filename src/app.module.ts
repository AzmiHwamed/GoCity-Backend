import { ClassSerializerInterceptor, Module } from '@nestjs/common';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import appConfig from './config/app.config';
import authConfig from './config/auth.config';
import databaseConfig from './config/database.config';
import mailConfig from './config/mail.config';
import swaggerConfig from './config/swagger.config';
import uploadConfig from './config/upload.config';
import moyasarConfig from './config/moyasar.config';
import { envValidationSchema } from './config/env.validation';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from './modules/auth/guards/roles.guard';
import { MediaModule } from './modules/media/media.module';
import { TripsModule } from './modules/trips/trips.module';
import { UsersModule } from './modules/users/users.module';
import { PlacesModule } from './modules/places/places.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { FavoritesModule } from './modules/favorites/favorites.module';
import { LegalModule } from './modules/legal/legal.module';
import { InterestsModule } from './modules/interests/interests.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { BookingModule } from './modules/booking/booking.module';
import { CurrencyModule } from './modules/currency/currency.module';
import { TranslationModule } from './modules/translation/translation.module';
import { TranslateResponseInterceptor } from './modules/translation/translate-response.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [appConfig, authConfig, databaseConfig, mailConfig, swaggerConfig, uploadConfig, moyasarConfig],
      validationSchema: envValidationSchema,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => config.getOrThrow('database'),
    }),
    UsersModule,
    AuthModule,
    MediaModule,
    TripsModule,
    PlacesModule,
    NotificationsModule,
    FavoritesModule,
    LegalModule,
    InterestsModule,
    OrganizationsModule,
    BookingModule,
    CurrencyModule,
    TranslationModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: rate limit first (failed sign-ins count too), then authenticate, then check roles.
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Registered before the serializer so it sees the final, serialized response (opt-in per request).
    { provide: APP_INTERCEPTOR, useExisting: TranslateResponseInterceptor },
    {
      provide: APP_INTERCEPTOR,
      inject: [Reflector],
      useFactory: (reflector: Reflector) => new ClassSerializerInterceptor(reflector),
    },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
  ],
})
export class AppModule {}
