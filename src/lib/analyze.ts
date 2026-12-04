import { parse } from 'node-html-parser';

export interface Alternate {
  hreflang: string;
  /** href exactly as written in the page. */
  href: string;
  /** Absolute URL resolved against the page URL, or null if it cannot be resolved. */
  url: string | null;
  isAbsolute: boolean;
  source: 'html' | 'http-header';
}

export interface PageData {
  url: string;
  lang: string | null;
  title: string | null;
  description: string | null;
  canonicals: string[];
  robots: string | null;
  alternates: Alternate[];
  og: Record<string, string[]>;
  contentLanguage: string | null;
}

/** Extracts everything the checks need from one HTML page (and its HTTP headers). */
export function analyzePage(html: string, pageUrl: string, headers: Record<string, string | string[] | undefined> = {}): PageData {
  const root = parse(html, { lowerCaseTagName: true, comment: false });
  const head = root.querySelector('head') ?? root;

  const metaContent = (selector: string) => head.querySelector(selector)?.getAttribute('content')?.trim() || null;

  const alternates: Alternate[] = head
    .querySelectorAll('link[rel]')
    .filter((link) => relList(link.getAttribute('rel')).includes('alternate') && link.hasAttribute('hreflang'))
    .map((link) => toAlternate(link.getAttribute('hreflang') ?? '', link.getAttribute('href') ?? '', pageUrl, 'html'));

  alternates.push(...parseLinkHeader(headerValue(headers['link']), pageUrl));

  const og: Record<string, string[]> = {};
  for (const meta of head.querySelectorAll('meta[property^="og:"]')) {
    const key = meta.getAttribute('property')!.toLowerCase();
    const value = meta.getAttribute('content')?.trim();
    if (value) (og[key] ??= []).push(value);
  }

  const robotsMeta = metaContent('meta[name="robots" i]') ?? metaContent('meta[name="googlebot" i]');
  const robotsHeader = headerValue(headers['x-robots-tag']);

  return {
    url: pageUrl,
    lang: root.querySelector('html')?.getAttribute('lang')?.trim() || null,
    title: head.querySelector('title')?.text.trim() || null,
    description: metaContent('meta[name="description" i]'),
    canonicals: head
      .querySelectorAll('link[rel]')
      .filter((link) => relList(link.getAttribute('rel')).includes('canonical'))
      .map((link) => resolve(link.getAttribute('href') ?? '', pageUrl) ?? link.getAttribute('href') ?? ''),
    robots: [robotsMeta, robotsHeader].filter(Boolean).join(', ') || null,
    alternates,
    og,
    contentLanguage: headerValue(headers['content-language']),
  };
}

function toAlternate(hreflang: string, href: string, pageUrl: string, source: Alternate['source']): Alternate {
  return {
    hreflang: hreflang.trim(),
    href: href.trim(),
    url: resolve(href, pageUrl),
    isAbsolute: /^https?:\/\//i.test(href.trim()),
    source,
  };
}

/** Link: <https://example.com/de/>; rel="alternate"; hreflang="de", <...> */
export function parseLinkHeader(value: string | null, pageUrl: string): Alternate[] {
  if (!value) return [];
  const result: Alternate[] = [];
  for (const part of value.split(/,(?=\s*<)/)) {
    const href = part.match(/<([^>]*)>/)?.[1];
    const rel = part.match(/;\s*rel="?([^";]+)"?/i)?.[1];
    const hreflang = part.match(/;\s*hreflang="?([^";]+)"?/i)?.[1];
    if (href && hreflang && rel && relList(rel).includes('alternate')) {
      result.push(toAlternate(hreflang, href, pageUrl, 'http-header'));
    }
  }
  return result;
}

const relList = (rel: string | undefined) => (rel ?? '').toLowerCase().split(/\s+/);

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value.join(', ');
  return value ?? null;
}

function resolve(href: string, base: string): string | null {
  if (!href.trim()) return null;
  try {
    return new URL(href.trim(), base).href;
  } catch {
    return null;
  }
}

/**
 * Normalises a URL for comparison: lower-case scheme and host, no default port, no fragment.
 * Path, query and trailing slash are kept, because search engines treat them as different URLs.
 */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch {
    return url;
  }
}

export function differsOnlyByTrailingSlash(a: string, b: string): boolean {
  const strip = (s: string) => normalizeUrl(s).replace(/\/(?=$|\?)/, '');
  return normalizeUrl(a) !== normalizeUrl(b) && strip(a) === strip(b);
}
