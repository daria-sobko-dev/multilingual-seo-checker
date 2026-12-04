import { describe, expect, it } from 'vitest';
import { analyzePage, differsOnlyByTrailingSlash, parseLinkHeader } from '../src/lib/analyze';
import { isNoindex } from '../src/lib/report';

const html = `<!doctype html><html lang="de"><head>
  <TITLE>Startseite – Beispiel GmbH</TITLE>
  <meta name="Description" content="Eine Beschreibung">
  <link rel="canonical" href="/de/">
  <link rel="alternate" hreflang="en" href="https://example.com/en/">
  <link rel="alternate" hreflang="de" href="/de/">
  <link rel="alternate stylesheet" href="/print.css">
  <meta property="og:title" content="Startseite">
  <meta property="og:locale" content="de_DE">
  <meta property="og:locale:alternate" content="en_US">
</head><body><link rel="alternate" hreflang="fr" href="https://example.com/fr/"></body></html>`;

describe('analyzePage', () => {
  const page = analyzePage(html, 'https://example.com/de/', {
    link: '<https://example.com/es/>; rel="alternate"; hreflang="es"',
    'x-robots-tag': 'noarchive',
  });

  it('reads basic tags case-insensitively', () => {
    expect(page.lang).toBe('de');
    expect(page.title).toBe('Startseite – Beispiel GmbH');
    expect(page.description).toBe('Eine Beschreibung');
    expect(page.canonicals).toEqual(['https://example.com/de/']);
  });

  it('collects hreflang links from <head> and the Link header only', () => {
    expect(page.alternates.map((a) => [a.hreflang, a.url, a.isAbsolute, a.source])).toEqual([
      ['en', 'https://example.com/en/', true, 'html'],
      ['de', 'https://example.com/de/', false, 'html'],
      ['es', 'https://example.com/es/', true, 'http-header'],
    ]);
  });

  it('reads Open Graph values, including repeated ones', () => {
    expect(page.og['og:locale']).toEqual(['de_DE']);
    expect(page.og['og:locale:alternate']).toEqual(['en_US']);
  });

  it('keeps robots directives from meta and header', () => {
    expect(page.robots).toBe('noarchive');
  });
});

describe('helpers', () => {
  it('parses several Link header entries', () => {
    const alts = parseLinkHeader(
      '<https://a.com/en>; rel="alternate"; hreflang="en", <https://a.com/fr>; rel=alternate; hreflang=fr, <https://a.com/x>; rel="preload"',
      'https://a.com/',
    );
    expect(alts.map((a) => a.hreflang)).toEqual(['en', 'fr']);
  });

  it('detects trailing slash differences', () => {
    expect(differsOnlyByTrailingSlash('https://a.com/de', 'https://a.com/de/')).toBe(true);
    expect(differsOnlyByTrailingSlash('https://a.com/de/', 'https://a.com/de/')).toBe(false);
    expect(differsOnlyByTrailingSlash('https://a.com/de', 'https://a.com/fr/')).toBe(false);
  });

  it.each([
    ['noindex', true],
    ['none', true],
    ['googlebot: noindex', true],
    ['NOINDEX, nofollow', true],
    ['index, follow, max-image-preview:large', false],
    ['max-image-preview:none', false],
    ['index,nofollow', false],
    [null, false],
  ])('isNoindex(%s) = %s', (value, expected) => expect(isNoindex(value)).toBe(expected));
});
