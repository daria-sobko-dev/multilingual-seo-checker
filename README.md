# Multilingual SEO Checker

A free tool that checks whether a multilingual page is set up for search engines. Paste an address and in a few seconds
you see problems with hreflang, return links, `<html lang>`, canonical and Open Graph, with a short explanation of how
to fix each one.

[![CI](https://github.com/daria-sobko-dev/multilingual-seo-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/daria-sobko-dev/multilingual-seo-checker/actions/workflows/ci.yml)

**Live:** https://multilingual-seo.vercel.app/

## Why

Hreflang mistakes are invisible: the site works, but Google shows the English page to German users or ignores the
translations. The most common ones are easy to catch automatically:

- invalid codes like `en-UK`, `jp`, `en_US` or a country used as a language;
- a language version that does not link back (Google then ignores the pair);
- translations whose canonical points to the English page;
- relative URLs in hreflang, a missing self-reference or `x-default`;
- `<html lang>` that does not match the hreflang of the page.

Free checkers like this are also a common marketing tool for translation and SEO products: they bring search traffic
from people who have exactly the problem the product solves.

## What it checks

| Group | Checks |
|---|---|
| Page basics | HTTP status and redirects, `noindex` (meta and `X-Robots-Tag`), `<html lang>`, title and description length, canonical (missing, several, pointing elsewhere, trailing slash) |
| Hreflang | Codes (ISO 639-1 + optional script and ISO 3166-1 country, with suggestions for typical mistakes), absolute URLs, conflicting codes, self-reference, `x-default`, agreement with `<html lang>`. Reads `<link>` tags and the HTTP `Link` header |
| Language versions | Opens up to 10 alternates in parallel: do they load, link back, declare the right `lang`, and are they canonical to themselves |
| Social sharing | `og:title`, `og:description`, `og:image` (absolute URL), `og:locale` format |

Every check returns `pass`, `warn`, `fail` or `info`. The score is passes plus half of the warnings, out of 100.

## How it works

```
Browser ──GET /api/check?url=…──► Vercel function
                                     │ safeFetch (SSRF-safe, 8 s timeout, 3 MB limit)
                                     ▼
                                  analyzePage ──► report checks ──► fetch alternates (5 at a time) ──► JSON
```

- **Astro**: the page is static and served from the CDN. Only `/api/check` runs as a serverless function.
- **No UI framework**: about 4.5 KB of JavaScript, system fonts, CSS inlined. Built for a mobile PageSpeed score of 90+.
- Results for the same URL are cached on the CDN for 5 minutes (`s-maxage=300`).
- Shareable reports: `/?url=example.com/de/` runs the check on page load.

### Security

The endpoint fetches addresses typed by visitors, so it is a classic SSRF target. `src/lib/safe-fetch.ts`:

- allows only `http` and `https` on ports 80 and 443, no credentials in the URL;
- blocks `localhost`, `.local`, `.internal`, single-label hosts and private, loopback, link-local (cloud metadata
  `169.254.169.254`), CGNAT, multicast and reserved IPv4/IPv6 ranges, including IPv4-mapped IPv6;
- checks the IP **inside the socket's DNS lookup**, so the address that is checked is the address we connect to
  (no DNS-rebinding gap between "check" and "fetch");
- validates every redirect hop again, stops after 5 redirects;
- limits time (8 s) and size (3 MB), and decodes gzip, deflate and Brotli.

Text from checked pages is rendered with `textContent` only, so a malicious title cannot inject HTML.

### Analytics

Events are pushed to `window.dataLayer`, ready for Google Tag Manager (set `PUBLIC_GTM_ID` to load a container):

| Event | Parameters |
|---|---|
| `seo_check_start` | `check_domain` |
| `seo_check_complete` | `check_domain`, `score`, `fail_count`, `hreflang_count` |
| `seo_check_error` | `error_code` |

Only the domain is sent, never the full URL.

## Run locally

```bash
npm install
npm run dev                         # http://localhost:4321
ALLOW_PRIVATE_HOSTS=1 npm run dev   # also allows localhost, to test against a local site
npm test                            # 105 tests, no network needed
npm run check && npm run build
```

`ALLOW_PRIVATE_HOSTS` works only in `astro dev`. A production build cannot enable it.

## Deploy on Vercel

1. Push the repository to GitHub.
2. In Vercel: **Add New → Project**, import the repository. The Astro preset is detected; no settings needed.
3. Optional environment variables: `SITE_URL` for a custom domain (otherwise the Vercel production URL is used for
   canonical and Open Graph), `PUBLIC_GTM_ID` for Google Tag Manager.

## Tests

- `tests/ip.test.ts`: blocked and allowed IPs and hostnames.
- `tests/hreflang.test.ts`: valid codes, typical mistakes and suggestions.
- `tests/analyze.test.ts`: HTML and `Link` header parsing, `noindex` detection.
- `tests/safe-fetch.test.ts`: URL rules, redirects, redirect loops, timeout, size limit, charsets.
- `tests/report.test.ts`: end-to-end runs against a local multilingual test site, one correct and one with typical
  mistakes (wrong code, broken version, missing return link, wrong `lang`, canonical to English, redirecting alternate).

## Limitations

- Checks one page and its direct alternates, not the whole site or hreflang in XML sitemaps.
- Sites that block automated requests or render tags only with JavaScript return incomplete results.
- No rate limiting beyond the CDN cache; for heavy public use, add one (e.g. Vercel Firewall rules).

## License

MIT
