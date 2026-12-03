import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, mergeMap, of } from 'rxjs';
import { AuthUser } from '../auth/interfaces/auth-user.interface';
import { DEFAULT_LANGUAGE, DEFAULT_TRANSLATED_FIELDS, TranslationService } from './translation.service';

export const TRANSLATE_FIELDS_KEY = 'translateFields';
/** Header a client sends to get display text in a language: "1"/"true" = the user's preferredLanguage, or a code like "ar". */
export const TRANSLATE_HEADER = 'x-translate-content';

/**
 * Which response fields this route translates when a client asks for it (default:
 * title, name, description, summary, notes). `@TranslateFields(false)` turns it off.
 */
export const TranslateFields = (fields: string[] | false) => SetMetadata(TRANSLATE_FIELDS_KEY, fields);

/**
 * Translates dynamic text in GET responses, only when the client sends `X-Translate-Content`.
 * It is opt-in because a screen that edits a record must receive the original text: saving a
 * form filled with translated text would overwrite the original.
 */
@Injectable()
export class TranslateResponseInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly translation: TranslationService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<{
      method: string;
      headers: Record<string, string | string[] | undefined>;
      user?: AuthUser;
    }>();
    const raw = req.headers[TRANSLATE_HEADER];
    const header = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (req.method !== 'GET' || !header || header === '0' || header.toLowerCase() === 'false') {
      return next.handle();
    }
    const fields = this.reflector.getAllAndOverride<string[] | false | undefined>(TRANSLATE_FIELDS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (fields === false) return next.handle();

    return next.handle().pipe(
      mergeMap((body) => {
        if (body == null || typeof body !== 'object') return of(body);
        return from(this.translate(body, header, req.user?.id, fields ?? DEFAULT_TRANSLATED_FIELDS));
      }),
    );
  }

  private async translate(body: object, header: string, userId: number | undefined, fields: string[]) {
    const useProfile = header === '1' || header.toLowerCase() === 'true';
    const requested = useProfile ? await this.translation.preferredLanguageOf(userId) : header;
    const target = await this.translation.normalizeLanguage(requested);
    if (!target || target === DEFAULT_LANGUAGE) return body;
    // The envelope's title and error stay as they are; only the payload is translated.
    if ('response_body' in body) {
      const envelope = body as { response_body: unknown };
      return { ...envelope, response_body: await this.translation.translateFields(envelope.response_body, target, fields) };
    }
    return this.translation.translateFields(body, target, fields);
  }
}
