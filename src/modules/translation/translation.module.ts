import { CacheModule } from '@nestjs/cache-manager';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { TranslationController } from './translation.controller';
import { TranslationService } from './translation.service';
import { TranslateResponseInterceptor } from './translate-response.interceptor';

/**
 * Translation through the ai_service FastAPI app (AI_TRANSLATION_SERVICE_URL,
 * default http://localhost:8001/ai). Global, so any module can inject TranslationService.
 */
@Global()
@Module({
  // In-memory cache: the language list for 1 h, each translated text for 7 days.
  imports: [CacheModule.register({ max: 20000 }), TypeOrmModule.forFeature([User])],
  controllers: [TranslationController],
  providers: [TranslationService, TranslateResponseInterceptor],
  exports: [TranslationService, TranslateResponseInterceptor],
})
export class TranslationModule {}
