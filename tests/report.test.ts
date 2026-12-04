import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCheck, type Report } from '../src/lib/report';
import { page, startSite } from './fixtures/site';

const statusOf = (report: Report, id: string) => report.checks.find((c) => c.id === id)?.status;

describe('a correct multilingual site', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  const set: [string, string][] = [
    ['en', '{base}/en/'],
    ['de', '{base}/de/'],
    ['x-default', '{base}/en/'],
  ];
  beforeAll(async () => {
    site = await startSite({
      '/en/': { body: page({ lang: 'en', canonical: '{base}/en/', alternates: set }) },
      '/de/': { body: page({ lang: 'de', canonical: '{base}/de/', alternates: set }), gzip: true },
    });
  });
  afterAll(() => site.close());

  it('passes every check', async () => {
    const report = await runCheck(`${site.base}/en/`, { allowPrivate: true });
    const notPassed = report.checks.filter((c) => c.status !== 'pass');
    expect(notPassed).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.alternates.find((a) => a.hreflang === 'de')).toMatchObject({ status: 200, lang: 'de', returnsLink: true });
  });
});

describe('a site with typical hreflang mistakes', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  let report: Report;
  const set: [string, string][] = [
    ['en', '{base}/en/'],
    ['de', '{base}/de/'],
    ['fr', '{base}/fr/'],
    ['es', '{base}/es/'],
    ['en-UK', '{base}/en-gb/'],
    ['it', '/it/'],
  ];
  beforeAll(async () => {
    site = await startSite({
      '/en/': { body: page({ lang: 'en', canonical: '{base}/en/', alternates: set }) },
      '/de/': { body: page({ lang: 'de', canonical: '{base}/de/', alternates: set }) },
      // Copied template: wrong lang, canonical to English, no hreflang set.
      '/fr/': { body: page({ lang: 'en', canonical: '{base}/en/' }) },
      '/en-gb/': { body: page({ lang: 'en-GB', canonical: '{base}/en-gb/', alternates: set }) },
      '/it/': { status: 301, headers: { location: '/it/home' } },
      '/it/home': { body: page({ lang: 'it', canonical: '{base}/it/home', alternates: set }) },
    });
    report = await runCheck(`${site.base}/en/`, { allowPrivate: true });
  });
  afterAll(() => site.close());

  it('flags invalid codes with a suggestion', () => {
    const check = report.checks.find((c) => c.id === 'hreflang-codes')!;
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('use "en-GB"');
  });

  it('flags relative hreflang URLs', () => {
    expect(statusOf(report, 'hreflang-absolute')).toBe('fail');
  });

  it('flags missing x-default', () => {
    expect(statusOf(report, 'x-default')).toBe('warn');
  });

  it('flags a broken language version', () => {
    const check = report.checks.find((c) => c.id === 'alternates-reachable')!;
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('/es/');
  });

  it('flags missing return links, wrong lang and a canonical to another page', () => {
    expect(report.checks.find((c) => c.id === 'return-links')?.detail).toContain('/fr/');
    expect(report.checks.find((c) => c.id === 'alternates-lang')?.detail).toContain('lang="en"');
    expect(report.checks.find((c) => c.id === 'alternates-canonical')?.detail).toContain('/fr/');
  });

  it('follows redirects of alternates and accepts their return link', () => {
    const it = report.alternates.find((a) => a.hreflang === 'it');
    expect(it).toMatchObject({ status: 200, returnsLink: true });
  });

  it('still passes what is right', () => {
    expect(statusOf(report, 'hreflang-self')).toBe('pass');
    expect(statusOf(report, 'canonical')).toBe('pass');
    expect(report.score).toBeLessThan(80);
  });
});

describe('page-level problems', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  beforeAll(async () => {
    site = await startSite({
      '/bare': { body: '<html><head><title>Hi</title></head><body></body></html>' },
      '/translated': {
        body: page({ lang: 'de', canonical: '{base}/en', alternates: [['de', '{base}/translated'], ['en', '{base}/en']] }),
        headers: { 'x-robots-tag': 'noindex' },
      },
      '/en': { body: page({ lang: 'en', canonical: '{base}/en', alternates: [['de', '{base}/translated'], ['en', '{base}/en']] }) },
    });
  });
  afterAll(() => site.close());

  it('reports missing basics on a bare page', async () => {
    const report = await runCheck(`${site.base}/bare`, { allowPrivate: true });
    expect(statusOf(report, 'html-lang')).toBe('fail');
    expect(statusOf(report, 'title')).toBe('warn');
    expect(statusOf(report, 'description')).toBe('warn');
    expect(statusOf(report, 'canonical')).toBe('warn');
    expect(statusOf(report, 'hreflang-present')).toBe('warn');
    expect(statusOf(report, 'og-basics')).toBe('warn');
  });

  it('fails a translation that is noindex and canonical to the original', async () => {
    const report = await runCheck(`${site.base}/translated`, { allowPrivate: true });
    expect(statusOf(report, 'indexable')).toBe('fail');
    expect(statusOf(report, 'canonical')).toBe('fail');
  });
});

describe('pages that do not load', () => {
  it('reports the HTTP status instead of misleading checks', async () => {
    const site = await startSite({});
    await expect(runCheck(`${site.base}/missing`, { allowPrivate: true })).rejects.toMatchObject({ code: 'http_error' });
    await site.close();
  });
});
