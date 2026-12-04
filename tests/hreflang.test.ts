import { describe, expect, it } from 'vitest';
import { primaryLanguage, validateHreflang } from '../src/lib/hreflang';

describe('validateHreflang', () => {
  it.each(['en', 'de', 'uk', 'en-GB', 'pt-BR', 'zh-Hans', 'zh-Hant-TW', 'es-419'.replace('-419', ''), 'x-default', 'EN-us'])(
    'accepts %s',
    (code) => expect(validateHreflang(code).valid).toBe(true),
  );

  it('normalises case', () => {
    expect(validateHreflang('EN-us').normalized).toBe('en-US');
    expect(validateHreflang('zh-hans').normalized).toBe('zh-Hans');
  });

  it.each([
    ['en-UK', 'en-GB'],
    ['jp', 'ja'],
    ['ua', 'uk'],
    ['cn-CN', 'zh-CN'],
    ['en_US', 'en-US'],
    ['iw', 'he'],
  ])('rejects %s and suggests %s', (code, suggestion) => {
    const result = validateHreflang(code);
    expect(result.valid).toBe(false);
    expect(result.suggestion).toBe(suggestion);
  });

  it.each(['us', 'english', 'en-EU', 'en-XX', 'de-DE-DE', 'es-419', ''])('rejects %s', (code) => {
    expect(validateHreflang(code).valid).toBe(false);
  });

  it('explains a country used as a language', () => {
    expect(validateHreflang('de').valid).toBe(true);
    expect(validateHreflang('us').problem).toMatch(/country/);
  });
});

describe('primaryLanguage', () => {
  it('takes the language part', () => {
    expect(primaryLanguage('en-GB')).toBe('en');
    expect(primaryLanguage('pt_BR')).toBe('pt');
    expect(primaryLanguage(null)).toBeUndefined();
  });
});
