# CLAUDE.md

Notes for working on this repository with an AI coding tool.

## What this is

A free web tool that checks the multilingual SEO setup of one page: hreflang, return links, `<html lang>`,
canonical and Open Graph. Astro, static page plus one serverless endpoint on Vercel.

## Commands

```bash
npm install
npm run dev        # http://localhost:4321
npm test           # vitest, ~2 s, no network needed
npm run check      # TypeScript and Astro diagnostics
npm run build
```

To test against a local site in development: `ALLOW_PRIVATE_HOSTS=1 npm run dev`.

## Layout

- `src/lib/safe-fetch.ts`: the only place that makes outbound HTTP requests.
- `src/lib/ip.ts`: blocked IP ranges and hostnames.
- `src/lib/analyze.ts`: HTML → `PageData`. No network.
- `src/lib/hreflang.ts`: code validation through `Intl.DisplayNames`.
- `src/lib/report.ts`: all checks and the score.
- `src/pages/api/check.ts`: the endpoint. `src/pages/index.astro` + `src/scripts/render.ts`: the UI.

## Rules

- **Never fetch a URL from user input without `safeFetch`.** It blocks private networks, cloud metadata,
  non-standard ports and checks the IP at connect time and on every redirect. Do not add `fetch()` calls
  to remote pages anywhere else.
- `allowPrivate` is only for tests and `astro dev`. It must stay impossible to enable in a production build.
- Text from checked pages (titles, URLs, descriptions) is untrusted. Render it with `textContent`, never `innerHTML`.
- Every new check needs a test in `tests/report.test.ts` with a fixture page that triggers it and one that passes.
- Keep the page fast: no UI framework, no web fonts, no images except the OG image. Mobile PageSpeed must stay ≥ 90.
- Analytics: push events to `window.dataLayer` only. Send the domain, never the full URL.
