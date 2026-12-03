import { ConfigService } from '@nestjs/config';
import { TranslationService } from './translation.service';

const memoryCache = () => {
  const store = new Map<string, unknown>();
  return {
    get: jest.fn(async (k: string) => store.get(k)),
    set: jest.fn(async (k: string, v: unknown) => void store.set(k, v)),
  };
};

const setup = (translate: (texts: string[], target: string) => string[] = (t, g) => t.map((x) => `${g}:${x}`)) => {
  const fetchMock = jest.fn(async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/languages')) {
      return { ok: true, json: async () => ({ languages: [{ code: 'en', name: 'English' }, { code: 'ar', name: 'Arabic' }, { code: 'zh-CN', name: 'Chinese' }] }) };
    }
    const body = JSON.parse(init!.body!);
    return { ok: true, json: async () => ({ data: translate(body.data, body.target) }) };
  });
  (global as any).fetch = fetchMock;
  const users = { findOne: jest.fn(async () => ({ id: 1, preferredLanguage: 'ar' })) };
  const config = { get: () => 'http://ai.local/ai/' } as unknown as ConfigService;
  const service = new TranslationService(config, memoryCache() as any, users as any);
  return { service, fetchMock };
};

describe('TranslationService', () => {
  it('translates each distinct text once and caches the result', async () => {
    const { service, fetchMock } = setup();
    expect(await service.translateTexts(['Hello', 'Hello', ' ', 'Trips'], 'ar')).toEqual(['ar:Hello', 'ar:Hello', ' ', 'ar:Trips']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetchMock.mock.calls[0] as any[])[1].body).data).toEqual(['Hello', 'Trips']);
    expect(fetchMock.mock.calls[0][0]).toBe('http://ai.local/ai/translate-json');

    await service.translateTexts(['Hello'], 'ar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns the originals when the AI service fails', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 500, text: async () => 'boom' }) as any);
    expect(await service.translateTexts(['Hello'], 'ar')).toEqual(['Hello']);
  });

  it('translates only the named fields, on a copy', async () => {
    const { service } = setup();
    const data = { id: 3, title: 'Desert tour', email: 'a@b.c', activities: [{ name: 'Camel ride', url: 'https://x', notes: '42' }] };
    const out = await service.translateFields(data, 'ar');
    expect(out).toEqual({ id: 3, title: 'ar:Desert tour', email: 'a@b.c', activities: [{ name: 'ar:Camel ride', url: 'https://x', notes: '42' }] });
    expect(data.title).toBe('Desert tour');
    expect(await service.translateFields(data, 'en')).toBe(data);
  });

  it('normalizes language codes against the supported list', async () => {
    const { service } = setup();
    expect(await service.normalizeLanguage('ZH-cn')).toBe('zh-CN');
    expect(await service.normalizeLanguage('xx')).toBeNull();
    expect(await service.preferredLanguageOf(1)).toBe('ar');
  });
});
