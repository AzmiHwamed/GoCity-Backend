import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Cache } from 'cache-manager';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';

export interface LanguageOption {
  code: string;
  name: string;
}

export const DEFAULT_LANGUAGE = 'en';

/** Used when the AI service is unreachable, so the picker and validation still work. */
export const FALLBACK_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'French' },
  { code: 'ar', name: 'Arabic' },
  { code: 'ja', name: 'Japanese' },
  { code: 'de', name: 'German' },
  { code: 'es', name: 'Spanish' },
  { code: 'zh-CN', name: 'Chinese' },
];

/** Response fields translated by default when a client asks for translated content. */
export const DEFAULT_TRANSLATED_FIELDS = ['title', 'name', 'description', 'summary', 'notes'];

const TIMEOUT_MS = 15000;
const LANGUAGES_TTL_MS = 60 * 60 * 1000; // 1 h
const TEXT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days: a translation of the same text does not change
const MAX_TEXT_LENGTH = 5000;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/**
 * Translates text through the ai_service FastAPI app (Google Cloud Translation behind it).
 * Other modules inject this to translate dynamic text before returning it.
 * A translation failure never throws: the original text comes back instead.
 */
@Injectable()
export class TranslationService {
  private readonly logger = new Logger(TranslationService.name);
  private readonly baseUrl: string;

  constructor(
    config: ConfigService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    this.baseUrl =
      (config.get<string>('AI_TRANSLATION_SERVICE_URL') ?? '').trim().replace(/\/$/, '') ||
      'http://localhost:8001/ai';
  }

  /** The user's preferred language code ("en" when unknown). */
  async preferredLanguageOf(userId?: number | null): Promise<string> {
    if (!userId) return DEFAULT_LANGUAGE;
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, preferredLanguage: true },
    });
    return user?.preferredLanguage || DEFAULT_LANGUAGE;
  }

  /** Languages the AI service supports (a built-in list when it is down). */
  async languages(): Promise<LanguageOption[]> {
    const hit = await this.cache.get<LanguageOption[]>('translation:languages');
    if (hit) return hit;
    try {
      const res = await this.request<{ languages: LanguageOption[] }>('GET', '/languages');
      const list = (res.languages ?? []).filter((l) => l?.code && l?.name);
      if (list.length) {
        await this.cache.set('translation:languages', list, LANGUAGES_TTL_MS);
        return list;
      }
    } catch (error) {
      this.logger.warn(`Language list unavailable, using the built-in list: ${(error as Error).message}`);
    }
    return FALLBACK_LANGUAGES;
  }

  /** The supported code matching `code` case-insensitively (e.g. "zh-cn" → "zh-CN"), or null. */
  async normalizeLanguage(code: string | null | undefined): Promise<string | null> {
    if (!code) return null;
    const wanted = code.trim().toLowerCase();
    const list = await this.languages();
    return list.find((l) => l.code.toLowerCase() === wanted)?.code ?? null;
  }

  async isSupported(code: string): Promise<boolean> {
    return (await this.normalizeLanguage(code)) !== null;
  }

  /**
   * Translates each text to `target`; `source` is auto-detected when omitted.
   * Results keep the input order. Blank or oversized texts, and any failure, keep the original.
   */
  async translateTexts(texts: string[], target: string, source?: string): Promise<string[]> {
    if (!texts.length || !target || (source && target.toLowerCase() === source.toLowerCase())) {
      return [...texts];
    }
    const results = [...texts];
    const misses: { index: number; text: string }[] = [];
    const key = (text: string) => `translation:${source ?? 'auto'}:${target}:${text}`;

    await Promise.all(
      texts.map(async (text, index) => {
        if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) return;
        const hit = await this.cache.get<string>(key(text));
        if (hit != null) results[index] = hit;
        else misses.push({ index, text });
      }),
    );
    if (!misses.length) return results;

    // Each distinct text goes to the AI service once, in a single batch.
    const unique = [...new Set(misses.map((m) => m.text))];
    try {
      const res = await this.request<{ data: unknown[] }>('POST', '/translate-json', {
        data: unique,
        target,
        ...(source ? { source } : {}),
      });
      if (!Array.isArray(res.data) || res.data.length !== unique.length) {
        throw new Error('unexpected response shape');
      }
      const map = new Map(unique.map((text, i) => [text, String(res.data[i] ?? text)]));
      await Promise.all(unique.map((text) => this.cache.set(key(text), map.get(text)!, TEXT_TTL_MS)));
      for (const { index, text } of misses) results[index] = map.get(text) ?? text;
    } catch (error) {
      this.logger.warn(`Translation to ${target} failed, returning originals: ${(error as Error).message}`);
    }
    return results;
  }

  async translateText(text: string, target: string, source?: string): Promise<string> {
    return (await this.translateTexts([text], target, source))[0];
  }

  /**
   * A copy of `data` where string values under any of `fields` (at any depth) are translated
   * to `target`. Everything else (ids, emails, URLs, dates) is left as it is.
   */
  async translateFields<T>(
    data: T,
    target: string,
    fields: string[] = DEFAULT_TRANSLATED_FIELDS,
    source?: string,
  ): Promise<T> {
    if (!target || target.toLowerCase() === DEFAULT_LANGUAGE) return data;
    const wanted = new Set(fields);
    const slots: { holder: Record<string, unknown>; key: string; text: string }[] = [];

    const copy = (value: unknown, depth: number): unknown => {
      if (depth > 12) return value;
      if (Array.isArray(value)) return value.map((item) => copy(item, depth + 1));
      if (!isPlainObject(value)) return value;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = copy(v, depth + 1);
        if (wanted.has(k) && typeof v === 'string' && /\p{L}/u.test(v)) {
          slots.push({ holder: out, key: k, text: v });
        }
      }
      return out;
    };

    const result = copy(data, 0) as T;
    if (!slots.length) return result;
    const translated = await this.translateTexts(slots.map((s) => s.text), target, source);
    slots.forEach((slot, i) => (slot.holder[slot.key] = translated[i]));
    return result;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`AI service answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
