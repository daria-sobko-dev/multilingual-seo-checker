import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';

type Page = { status?: number; headers?: Record<string, string>; body?: string; gzip?: boolean; delayMs?: number };

/** A tiny multilingual test site. `{base}` in a body is replaced with the server address. */
export async function startSite(pages: Record<string, Page>) {
  const server = http.createServer((req, res) => {
    const page = pages[req.url ?? ''];
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>');
      return;
    }
    const send = () => {
      const body = (page.body ?? '').replaceAll('{base}', base);
      const headers = { 'content-type': 'text/html; charset=utf-8', ...page.headers };
      if (page.gzip) {
        res.writeHead(page.status ?? 200, { ...headers, 'content-encoding': 'gzip' }).end(zlib.gzipSync(body));
      } else {
        res.writeHead(page.status ?? 200, headers).end(body);
      }
    };
    page.delayMs ? setTimeout(send, page.delayMs) : send();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

export function page(opts: {
  lang?: string;
  title?: string;
  description?: string;
  canonical?: string;
  alternates?: [string, string][];
  og?: boolean;
}): string {
  const { lang, title = 'Acme translation platform for stores', description = 'Translate your online store into 30 languages and sell to customers in their own language.', canonical, alternates = [], og = true } = opts;
  return `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head><meta charset="utf-8">
<title>${title}</title><meta name="description" content="${description}">
${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
${alternates.map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`).join('\n')}
${og ? '<meta property="og:title" content="Acme"><meta property="og:description" content="Acme"><meta property="og:image" content="{base}/og.png"><meta property="og:locale" content="en_US">' : ''}
</head><body><h1>Acme</h1></body></html>`;
}
