import type { APIRoute } from 'astro';
import { runCheck } from '../../lib/report';
import { FetchError, parsePublicUrl } from '../../lib/safe-fetch';

export const prerender = false;

// Only in `astro dev`: a production build replaces import.meta.env.DEV with false, so this can never be switched on there.
const allowPrivate = import.meta.env.DEV && process.env.ALLOW_PRIVATE_HOSTS === '1';

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });

/** GET /api/check?url=example.com */
export const GET: APIRoute = async ({ url }) => {
  const input = url.searchParams.get('url')?.trim() ?? '';
  if (!input) return json({ error: 'Enter a web address to check.' }, 400);
  if (input.length > 2000) return json({ error: 'The address is too long.' }, 400);

  try {
    parsePublicUrl(input, allowPrivate); // fail fast on invalid or private addresses
    const report = await runCheck(input, { allowPrivate });
    // Same URL within 5 minutes is served from the CDN: faster, and protects the sites we check.
    return json(report, 200, { 'cache-control': 'public, s-maxage=300, stale-while-revalidate=600' });
  } catch (e) {
    if (e instanceof FetchError) {
      const status = e.code === 'invalid_url' || e.code === 'blocked' ? 400 : 502;
      return json({ error: e.message, code: e.code }, status);
    }
    console.error('check failed', input, e);
    return json({ error: 'Something went wrong while checking this page.' }, 500);
  }
};
