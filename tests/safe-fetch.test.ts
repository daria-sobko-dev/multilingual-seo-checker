import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeText, parsePublicUrl, safeFetch } from '../src/lib/safe-fetch';
import { startSite } from './fixtures/site';

describe('parsePublicUrl', () => {
  it('adds https:// when missing', () => {
    expect(parsePublicUrl('example.com/de/').href).toBe('https://example.com/de/');
  });

  it.each([
    ['ftp://example.com', 'invalid_url'],
    ['javascript:alert(1)', 'invalid_url'],
    ['https://user:pass@example.com', 'invalid_url'],
    ['http://localhost/', 'blocked'],
    ['http://169.254.169.254/latest/meta-data/', 'blocked'],
    ['http://[::1]/', 'blocked'],
    ['http://10.0.0.5/', 'blocked'],
    ['https://example.com:8080/', 'blocked'],
    ['http://router/', 'blocked'],
  ])('rejects %s', (url, code) => {
    expect(() => parsePublicUrl(url)).toThrow(expect.objectContaining({ code }));
  });
});

describe('safeFetch', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  beforeAll(async () => {
    site = await startSite({
      '/a': { status: 302, headers: { location: '/b' } },
      '/b': { body: 'final' },
      '/loop': { status: 302, headers: { location: '/loop' } },
      '/slow': { body: 'slow', delayMs: 1500 },
      '/big': { body: 'x'.repeat(50_000) },
    });
  });
  afterAll(() => site.close());

  it('blocks localhost unless explicitly allowed', async () => {
    await expect(safeFetch(`${site.base}/b`)).rejects.toMatchObject({ code: 'blocked' });
  });

  it('follows redirects and reports them', async () => {
    const res = await safeFetch(`${site.base}/a`, { allowPrivate: true });
    expect(res.finalUrl).toBe(`${site.base}/b`);
    expect(res.redirects).toEqual([`${site.base}/a`]);
    expect(res.body).toBe('final');
  });

  it('stops redirect loops', async () => {
    await expect(safeFetch(`${site.base}/loop`, { allowPrivate: true, maxRedirects: 3 })).rejects.toMatchObject({
      code: 'too_many_redirects',
    });
  });

  it('times out slow pages', async () => {
    await expect(safeFetch(`${site.base}/slow`, { allowPrivate: true, timeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('limits the response size', async () => {
    await expect(safeFetch(`${site.base}/big`, { allowPrivate: true, maxBytes: 10_000 })).rejects.toMatchObject({ code: 'too_large' });
  });

});

describe('decodeText', () => {
  it('uses the charset from the header or meta tag', () => {
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2]); // "Привіт" in windows-1251
    expect(decodeText(cp1251, 'text/html; charset=windows-1251')).toBe('Привіт');
    const withMeta = Buffer.concat([Buffer.from('<meta charset="windows-1251">'), cp1251]);
    expect(decodeText(withMeta)).toContain('Привіт');
    expect(decodeText(Buffer.from('Grüße'))).toBe('Grüße');
  });
});
