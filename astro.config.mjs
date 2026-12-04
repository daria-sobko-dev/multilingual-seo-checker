// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';

// Canonical and Open Graph URLs need the production address.
// On Vercel it is read from VERCEL_PROJECT_PRODUCTION_URL; set SITE_URL to override (e.g. a custom domain).
const site =
  process.env.SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'http://localhost:4321');

export default defineConfig({
  site,
  // Pages are static (fast, cached on the CDN); only /api/check runs as a serverless function.
  adapter: vercel({ maxDuration: 30 }),
});
