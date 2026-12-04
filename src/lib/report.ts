import { analyzePage, differsOnlyByTrailingSlash, normalizeUrl, type PageData } from './analyze';
import { primaryLanguage, validateHreflang } from './hreflang';
import { FetchError, safeFetch, type FetchOptions, type FetchResult } from './safe-fetch';

export type Status = 'pass' | 'warn' | 'fail' | 'info';
export type Group = 'basics' | 'hreflang' | 'return-links' | 'social';

export interface Check {
  id: string;
  group: Group;
  status: Status;
  title: string;
  detail?: string;
  fix?: string;
}

export interface AlternateResult {
  hreflang: string;
  url: string | null;
  status?: number;
  error?: string;
  lang?: string | null;
  canonical?: string | null;
  returnsLink?: boolean;
}

export interface Report {
  url: string;
  finalUrl: string;
  checkedAt: string;
  score: number;
  counts: Record<Status, number>;
  page: { lang: string | null; title: string | null; description: string | null; canonical: string | null };
  alternates: AlternateResult[];
  checks: Check[];
}

export interface RunOptions {
  fetchPage?: (url: string, options: FetchOptions) => Promise<FetchResult>;
  allowPrivate?: boolean;
  /** How many alternate pages to fetch for the return-link check. */
  maxAlternates?: number;
  now?: () => Date;
}

const ALTERNATE_CONCURRENCY = 5;

export async function runCheck(inputUrl: string, options: RunOptions = {}): Promise<Report> {
  const { fetchPage = safeFetch, allowPrivate = false, maxAlternates = 10, now = () => new Date() } = options;

  const main = await fetchPage(inputUrl, { allowPrivate, timeoutMs: 8000 });
  if (main.status >= 400) {
    throw new FetchError(`The page returned HTTP ${main.status}. Check the address, or the site may block automated requests.`, 'http_error');
  }
  const page = analyzePage(main.body, main.finalUrl, main.headers);
  const self = normalizeUrl(main.finalUrl);

  // Fetch each distinct alternate URL once (not the page itself) for the return-link check.
  const targets = uniqueBy(
    page.alternates.filter((a) => a.url && normalizeUrl(a.url) !== self),
    (a) => normalizeUrl(a.url!),
  );
  const toFetch = targets.slice(0, maxAlternates);
  const fetched = await mapLimit(toFetch, ALTERNATE_CONCURRENCY, async (alt): Promise<[string, AltFetch]> => {
    try {
      const res = await fetchPage(alt.url!, { allowPrivate, timeoutMs: 6000 });
      return [normalizeUrl(alt.url!), { result: res, data: res.status === 200 ? analyzePage(res.body, res.finalUrl, res.headers) : null }];
    } catch (e) {
      return [normalizeUrl(alt.url!), { error: (e as Error).message }];
    }
  });
  const byUrl = new Map(fetched);

  const checks = [
    ...basicChecks(main, page, self),
    ...hreflangChecks(page, self),
    ...returnLinkChecks(page, self, byUrl, targets.length, toFetch.length),
    ...socialChecks(page),
  ];

  const alternates: AlternateResult[] = page.alternates.map((a) => {
    if (a.url && normalizeUrl(a.url) === self) {
      return { hreflang: a.hreflang, url: a.url, status: main.status, lang: page.lang, canonical: page.canonicals[0] ?? null, returnsLink: true };
    }
    const f = a.url ? byUrl.get(normalizeUrl(a.url)) : undefined;
    return {
      hreflang: a.hreflang,
      url: a.url,
      status: f?.result?.status,
      error: f?.error ?? (a.url ? (f ? undefined : 'Not checked (limit reached)') : 'Invalid URL'),
      lang: f?.data?.lang,
      canonical: f?.data?.canonicals[0] ?? null,
      returnsLink: f?.data ? linksBack(f.data, self, page.canonicals[0]) !== 'missing' : undefined,
    };
  });

  const counts: Record<Status, number> = { pass: 0, warn: 0, fail: 0, info: 0 };
  for (const c of checks) counts[c.status]++;
  const scored = counts.pass + counts.warn + counts.fail;
  const score = scored ? Math.round((100 * (counts.pass + counts.warn * 0.5)) / scored) : 0;

  return {
    url: inputUrl,
    finalUrl: main.finalUrl,
    checkedAt: now().toISOString(),
    score,
    counts,
    page: { lang: page.lang, title: page.title, description: page.description, canonical: page.canonicals[0] ?? null },
    alternates,
    checks,
  };
}

interface AltFetch {
  result?: FetchResult;
  data?: PageData | null;
  error?: string;
}

function basicChecks(main: FetchResult, page: PageData, self: string): Check[] {
  const checks: Check[] = [];
  const g: Group = 'basics';

  if (main.status === 200) {
    checks.push({ id: 'status', group: g, status: 'pass', title: 'Page loads (HTTP 200)' });
  } else {
    checks.push({
      id: 'status', group: g, status: 'fail', title: `Page returns HTTP ${main.status}`,
      fix: 'Search engines index only pages that return 200. Check the address or the server.',
    });
  }

  if (main.redirects.length) {
    checks.push({
      id: 'redirects', group: g, status: 'info', title: `Redirected to ${main.finalUrl}`,
      detail: 'The checks below are for the final address.',
      fix: 'Point hreflang, canonical and internal links at the final address, not at one that redirects.',
    });
  }

  const contentType = String(main.headers['content-type'] ?? '');
  if (contentType && !contentType.includes('html')) {
    checks.push({ id: 'content-type', group: g, status: 'warn', title: `Not an HTML page (${contentType})` });
  }

  if (isNoindex(page.robots)) {
    checks.push({
      id: 'indexable', group: g, status: 'fail', title: 'The page is set to noindex',
      detail: `robots: ${page.robots}`,
      fix: 'Remove noindex if this page should appear in search. Hreflang on a noindex page is ignored.',
    });
  } else {
    checks.push({ id: 'indexable', group: g, status: 'pass', title: 'The page can be indexed' });
  }

  if (!page.lang) {
    checks.push({
      id: 'html-lang', group: g, status: 'fail', title: 'No lang attribute on <html>',
      fix: 'Add the page language, e.g. <html lang="de">. Browsers, screen readers and translation tools rely on it.',
    });
  } else {
    const v = validateHreflang(page.lang);
    checks.push(
      v.valid && page.lang.toLowerCase() !== 'x-default'
        ? { id: 'html-lang', group: g, status: 'pass', title: `Page language: lang="${page.lang}"` }
        : {
            id: 'html-lang', group: g, status: 'warn', title: `lang="${page.lang}" is not a valid language code`,
            detail: v.problem, fix: v.suggestion ? `Use lang="${v.suggestion}".` : 'Use a code like "en", "de" or "pt-BR".',
          },
    );
  }

  const titleLength = page.title?.length ?? 0;
  if (!page.title) {
    checks.push({ id: 'title', group: g, status: 'fail', title: 'No <title>', fix: 'Add a unique title in the page language.' });
  } else if (titleLength < 15 || titleLength > 65) {
    checks.push({
      id: 'title', group: g, status: 'warn', title: `Title is ${titleLength} characters`, detail: page.title,
      fix: 'Aim for 15–65 characters so the title is not cut in search results.',
    });
  } else {
    checks.push({ id: 'title', group: g, status: 'pass', title: `Title (${titleLength} characters)`, detail: page.title });
  }

  const descLength = page.description?.length ?? 0;
  if (!page.description) {
    checks.push({
      id: 'description', group: g, status: 'warn', title: 'No meta description',
      fix: 'Add a description in the page language. Otherwise search engines pick a random text fragment.',
    });
  } else if (descLength < 50 || descLength > 165) {
    checks.push({
      id: 'description', group: g, status: 'warn', title: `Meta description is ${descLength} characters`, detail: page.description,
      fix: 'Aim for 50–165 characters.',
    });
  } else {
    checks.push({ id: 'description', group: g, status: 'pass', title: `Meta description (${descLength} characters)`, detail: page.description });
  }

  const canonicals = [...new Set(page.canonicals.map(normalizeUrl))];
  if (canonicals.length === 0) {
    checks.push({
      id: 'canonical', group: g, status: 'warn', title: 'No canonical link',
      fix: `Add <link rel="canonical" href="${main.finalUrl}"> so search engines know the main address of this page.`,
    });
  } else if (canonicals.length > 1) {
    checks.push({
      id: 'canonical', group: g, status: 'fail', title: `${canonicals.length} different canonical links`,
      detail: canonicals.join('\n'), fix: 'Keep exactly one canonical link. With several, search engines ignore all of them.',
    });
  } else if (canonicals[0] === self) {
    checks.push({ id: 'canonical', group: g, status: 'pass', title: 'Canonical points to this page' });
  } else if (differsOnlyByTrailingSlash(canonicals[0], self)) {
    checks.push({
      id: 'canonical', group: g, status: 'warn', title: 'Canonical differs from this address only by a trailing slash',
      detail: canonicals[0], fix: 'Use one form of the URL everywhere: in canonical, hreflang, sitemaps and internal links.',
    });
  } else {
    checks.push({
      id: 'canonical', group: g, status: page.alternates.length ? 'fail' : 'warn',
      title: 'Canonical points to another page', detail: canonicals[0],
      fix: page.alternates.length
        ? 'A translated page must be canonical to itself, not to the original language. Otherwise Google drops it and ignores its hreflang.'
        : 'Check that this is intended: search engines will index the other address instead of this one.',
    });
  }

  return checks;
}

function hreflangChecks(page: PageData, self: string): Check[] {
  const g: Group = 'hreflang';
  const alts = page.alternates;
  if (alts.length === 0) {
    return [{
      id: 'hreflang-present', group: g, status: 'warn', title: 'No hreflang links found',
      detail: 'Fine for a single-language site. If other language versions exist, search engines cannot connect them and may show the wrong language in results.',
      fix: 'In the <head> of every language version, list all versions, including the page itself: <link rel="alternate" hreflang="de" href="https://example.com/de/">',
    }];
  }

  const checks: Check[] = [];
  const languages = new Set(alts.map((a) => a.hreflang.toLowerCase()).filter((h) => h !== 'x-default'));
  const fromHeader = alts.some((a) => a.source === 'http-header');
  checks.push({
    id: 'hreflang-present', group: g, status: 'pass',
    title: `${count(alts.length, 'hreflang link')}, ${count(languages.size, 'language version')}`,
    detail: fromHeader ? 'Some of them come from the HTTP Link header.' : undefined,
  });

  const invalid = alts
    .map((a) => ({ a, v: validateHreflang(a.hreflang) }))
    .filter(({ v }) => !v.valid);
  checks.push(
    invalid.length
      ? {
          id: 'hreflang-codes', group: g, status: 'fail', title: `${count(invalid.length, 'invalid hreflang code')}`,
          detail: invalid
            .map(({ a, v }) => `"${a.hreflang}": ${v.problem}${v.suggestion ? `, use "${v.suggestion}"` : ''}`)
            .join('\n'),
          fix: 'Google ignores links with invalid codes. Use an ISO 639-1 language, optionally with an ISO 3166-1 country: "de", "pt-BR", "en-GB".',
        }
      : { id: 'hreflang-codes', group: g, status: 'pass', title: 'All hreflang codes are valid' },
  );

  const relative = alts.filter((a) => !a.isAbsolute);
  checks.push(
    relative.length
      ? {
          id: 'hreflang-absolute', group: g, status: 'fail', title: `${count(relative.length, 'hreflang link')} ${relative.length === 1 ? 'uses a relative URL' : 'use relative URLs'}`,
          detail: relative.map((a) => `${a.hreflang}: ${a.href || '(empty)'}`).join('\n'),
          fix: 'Hreflang URLs must be absolute, with https:// and the domain.',
        }
      : { id: 'hreflang-absolute', group: g, status: 'pass', title: 'All hreflang URLs are absolute' },
  );

  const byCode = new Map<string, Set<string>>();
  for (const a of alts) {
    const key = a.hreflang.toLowerCase();
    if (!byCode.has(key)) byCode.set(key, new Set());
    byCode.get(key)!.add(normalizeUrl(a.url ?? a.href));
  }
  const conflicting = [...byCode].filter(([, urls]) => urls.size > 1);
  checks.push(
    conflicting.length
      ? {
          id: 'hreflang-duplicates', group: g, status: 'fail', title: 'The same hreflang points to different pages',
          detail: conflicting.map(([code, urls]) => `${code}: ${[...urls].join(', ')}`).join('\n'),
          fix: 'Each hreflang code must appear once and point to one URL.',
        }
      : { id: 'hreflang-duplicates', group: g, status: 'pass', title: 'No conflicting hreflang codes' },
  );

  const canonical = page.canonicals[0] ? normalizeUrl(page.canonicals[0]) : null;
  const selfRef = alts.find((a) => a.url && [self, canonical].includes(normalizeUrl(a.url)));
  checks.push(
    selfRef
      ? { id: 'hreflang-self', group: g, status: 'pass', title: `The page lists itself as "${selfRef.hreflang}"` }
      : {
          id: 'hreflang-self', group: g, status: 'fail', title: 'The page does not list itself',
          fix: 'Every language version must include a hreflang link to itself, next to the links to the other versions.',
        },
  );

  if (selfRef && page.lang && selfRef.hreflang.toLowerCase() !== 'x-default') {
    const same = primaryLanguage(selfRef.hreflang) === primaryLanguage(page.lang);
    checks.push(
      same
        ? { id: 'lang-match', group: g, status: 'pass', title: 'hreflang and <html lang> agree' }
        : {
            id: 'lang-match', group: g, status: 'warn', title: 'hreflang and <html lang> disagree',
            detail: `hreflang="${selfRef.hreflang}", lang="${page.lang}"`,
            fix: 'Both should name the language of the page content.',
          },
    );
  }

  checks.push(
    byCode.has('x-default')
      ? { id: 'x-default', group: g, status: 'pass', title: 'x-default is set' }
      : {
          id: 'x-default', group: g, status: 'warn', title: 'No x-default',
          fix: 'Add hreflang="x-default" pointing to the page for visitors whose language you do not support, usually the English version or a language selector.',
        },
  );

  return checks;
}

type LinkBack = 'ok' | 'trailing-slash' | 'missing';

function linksBack(alt: PageData, self: string, canonical?: string): LinkBack {
  const targets = [self, canonical ? normalizeUrl(canonical) : null].filter(Boolean) as string[];
  const urls = alt.alternates.map((a) => (a.url ? normalizeUrl(a.url) : '')).filter(Boolean);
  if (urls.some((u) => targets.includes(u))) return 'ok';
  if (urls.some((u) => targets.some((t) => differsOnlyByTrailingSlash(u, t)))) return 'trailing-slash';
  return 'missing';
}

function returnLinkChecks(
  page: PageData,
  self: string,
  byUrl: Map<string, AltFetch>,
  total: number,
  checked: number,
): Check[] {
  if (total === 0) return [];
  const g: Group = 'return-links';
  const checks: Check[] = [];
  const entries = [...byUrl];

  if (checked < total) {
    checks.push({
      id: 'alternates-limit', group: g, status: 'info',
      title: `Checked the first ${checked} of ${total} language versions`,
    });
  }

  const broken = entries.filter(([, f]) => f.error || f.result?.status !== 200);
  checks.push(
    broken.length
      ? {
          id: 'alternates-reachable', group: g, status: 'fail', title: `${count(broken.length, 'language version')} ${broken.length === 1 ? 'does' : 'do'} not load`,
          detail: broken.map(([url, f]) => `${url}: ${f.error ?? `HTTP ${f.result?.status}`}`).join('\n'),
          fix: 'Hreflang must point to pages that return 200, not to redirects or errors.',
        }
      : { id: 'alternates-reachable', group: g, status: 'pass', title: entries.length === 1 ? 'The other language version loads' : `All ${entries.length} language versions load` },
  );

  const loaded = entries.filter(([, f]) => f.data);
  if (loaded.length === 0) return checks;

  const canonical = page.canonicals[0];
  const missing = loaded.filter(([, f]) => linksBack(f.data!, self, canonical) === 'missing');
  const slash = loaded.filter(([, f]) => linksBack(f.data!, self, canonical) === 'trailing-slash');
  if (missing.length) {
    checks.push({
      id: 'return-links', group: g, status: 'fail', title: `${count(missing.length, 'language version')} ${missing.length === 1 ? 'does' : 'do'} not link back`,
      detail: missing.map(([url]) => url).join('\n'),
      fix: 'Hreflang works only in pairs: if page A links to B, B must link back to A. Otherwise Google ignores the link.',
    });
  } else if (slash.length) {
    checks.push({
      id: 'return-links', group: g, status: 'warn', title: `${count(slash.length, 'return link')} ${slash.length === 1 ? 'differs' : 'differ'} only by a trailing slash`,
      detail: slash.map(([url]) => url).join('\n'),
      fix: 'Use exactly the same URL form in every hreflang set.',
    });
  } else {
    checks.push({ id: 'return-links', group: g, status: 'pass', title: 'Every language version links back' });
  }

  const altsByUrl = new Map(page.alternates.filter((a) => a.url).map((a) => [normalizeUrl(a.url!), a.hreflang]));
  const wrongLang = loaded.filter(([url, f]) => {
    const code = altsByUrl.get(url);
    return code && code.toLowerCase() !== 'x-default' && f.data!.lang && primaryLanguage(code) !== primaryLanguage(f.data!.lang);
  });
  checks.push(
    wrongLang.length
      ? {
          id: 'alternates-lang', group: g, status: 'warn', title: `${count(wrongLang.length, 'version')} ${wrongLang.length === 1 ? 'has' : 'have'} a different <html lang> than its hreflang`,
          detail: wrongLang.map(([url, f]) => `${altsByUrl.get(url)} → lang="${f.data!.lang}": ${url}`).join('\n'),
          fix: 'Check that each URL really serves the language its hreflang says, and that lang is set per version.',
        }
      : { id: 'alternates-lang', group: g, status: 'pass', title: 'Each version declares the language its hreflang promises' },
  );

  const notSelfCanonical = loaded.filter(([url, f]) => {
    const c = f.data!.canonicals[0];
    return c && normalizeUrl(c) !== url && !differsOnlyByTrailingSlash(c, url);
  });
  checks.push(
    notSelfCanonical.length
      ? {
          id: 'alternates-canonical', group: g, status: 'fail', title: `${count(notSelfCanonical.length, 'version')} ${notSelfCanonical.length === 1 ? 'is' : 'are'} canonical to another page`,
          detail: notSelfCanonical.map(([url, f]) => `${url} → ${f.data!.canonicals[0]}`).join('\n'),
          fix: 'Each language version must be canonical to itself. A common bug is all translations pointing their canonical to the English page.',
        }
      : { id: 'alternates-canonical', group: g, status: 'pass', title: 'Every version is canonical to itself' },
  );

  return checks;
}

function socialChecks(page: PageData): Check[] {
  const g: Group = 'social';
  const checks: Check[] = [];
  const missing = ['og:title', 'og:description', 'og:image'].filter((k) => !page.og[k]?.length);
  checks.push(
    missing.length
      ? {
          id: 'og-basics', group: g, status: 'warn', title: `Missing ${missing.join(', ')}`,
          fix: 'Without these tags, links shared on LinkedIn, Facebook or Slack show a random text or no image. Translate them for every language version.',
        }
      : { id: 'og-basics', group: g, status: 'pass', title: 'Open Graph title, description and image are set' },
  );

  const image = page.og['og:image']?.[0];
  if (image && !/^https?:\/\//i.test(image)) {
    checks.push({
      id: 'og-image-absolute', group: g, status: 'warn', title: 'og:image is a relative URL', detail: image,
      fix: 'Social networks need the full address of the image, with https:// and the domain.',
    });
  }

  const locale = page.og['og:locale']?.[0];
  if (locale && !/^[a-z]{2,3}_[A-Z]{2}$/.test(locale)) {
    checks.push({
      id: 'og-locale', group: g, status: 'warn', title: `og:locale "${locale}" has the wrong format`,
      fix: 'Open Graph uses language_TERRITORY with an underscore, e.g. "en_US" or "uk_UA" (not "en-US").',
    });
  } else if (locale) {
    checks.push({ id: 'og-locale', group: g, status: 'pass', title: `og:locale is "${locale}"` });
  } else if (page.alternates.length) {
    checks.push({
      id: 'og-locale', group: g, status: 'info', title: 'No og:locale',
      fix: 'Optional: add og:locale and og:locale:alternate so social networks know the language of each version.',
    });
  }

  return checks;
}

/** "noindex", "none", "googlebot: noindex"; but not "max-image-preview:none". */
export function isNoindex(robots: string | null): boolean {
  if (!robots) return false;
  return robots
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^[a-z]+:\s*/, ''))
    .some((d) => d === 'noindex' || d === 'none');
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}
