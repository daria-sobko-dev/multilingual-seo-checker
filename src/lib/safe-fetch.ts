import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { isBlockedAddress, isBlockedHostname } from './ip';

export class FetchError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_url' | 'blocked' | 'timeout' | 'too_large' | 'too_many_redirects' | 'network' | 'http_error',
  ) {
    super(message);
  }
}

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Tests and local development only: allow localhost and private IPs. */
  allowPrivate?: boolean;
}

export interface FetchResult {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  redirects: string[];
}

const USER_AGENT =
  'Mozilla/5.0 (compatible; MultilingualSEOChecker/1.0; +https://github.com/daria-sobko-dev/multilingual-seo-checker)';

/**
 * Fetches a public HTML page with SSRF protection.
 *
 * The IP check runs inside the socket's DNS lookup, so the address that is validated is the one we
 * connect to. That closes the DNS-rebinding gap of "resolve, check, then fetch". Every redirect hop
 * is validated again.
 */
export async function safeFetch(rawUrl: string, options: FetchOptions = {}): Promise<FetchResult> {
  const { timeoutMs = 8000, maxBytes = 3_000_000, maxRedirects = 5, allowPrivate = false } = options;
  const redirects: string[] = [];
  let url = parsePublicUrl(rawUrl, allowPrivate);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await request(url, { timeoutMs, maxBytes, allowPrivate });
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      redirects.push(url.href);
      url = parsePublicUrl(new URL(location, url).href, allowPrivate);
      continue;
    }
    return { requestedUrl: rawUrl, finalUrl: url.href, status: res.status, headers: res.headers, body: res.body, redirects };
  }
  throw new FetchError(`More than ${maxRedirects} redirects`, 'too_many_redirects');
}

/** Accepts "example.com" as well as full URLs; only http(s) on default ports. */
export function parsePublicUrl(input: string, allowPrivate = false): URL {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new FetchError('This does not look like a web address', 'invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchError('Only http and https addresses can be checked', 'invalid_url');
  }
  if (url.username || url.password) throw new FetchError('Addresses with a login are not supported', 'invalid_url');
  if (!allowPrivate) {
    if (url.port && url.port !== '80' && url.port !== '443') {
      throw new FetchError('Only the standard ports 80 and 443 are allowed', 'blocked');
    }
    if (isBlockedHostname(url.hostname)) throw new FetchError('Private and local addresses cannot be checked', 'blocked');
  }
  url.hash = '';
  return url;
}

function guardedLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err, '', 4);
      const list = addresses as dns.LookupAddress[];
      const blocked = !allowPrivate && list.some((a) => isBlockedAddress(a.address));
      if (blocked || list.length === 0) {
        return callback(new FetchError('This address points to a private network', 'blocked'), '', 4);
      }
      // Node may ask for all addresses (happy eyeballs) or for one.
      if ((options as dns.LookupOptions).all) return (callback as any)(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

function request(
  url: URL,
  { timeoutMs, maxBytes, allowPrivate }: Required<Pick<FetchOptions, 'timeoutMs' | 'maxBytes' | 'allowPrivate'>>,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (e: unknown) => {
      if (settled) return;
      settled = true;
      reject(toFetchError(e));
      req.destroy();
    };

    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup(allowPrivate),
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'en;q=0.9, *;q=0.5',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        // Redirect bodies are not needed.
        if (status >= 300 && status < 400) {
          res.resume();
          settled = true;
          return resolve({ status, headers: res.headers, body: '' });
        }
        res.on('error', fail);
        const stream = decode(res);
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          if (settled) return;
          size += chunk.length;
          if (size > maxBytes) {
            fail(new FetchError(`The page is larger than ${formatBytes(maxBytes)}`, 'too_large'));
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({ status, headers: res.headers, body: decodeText(Buffer.concat(chunks), res.headers['content-type']) });
        });
      },
    );
    req.setTimeout(timeoutMs, () => fail(new FetchError(`No response within ${timeoutMs / 1000} s`, 'timeout')));
    req.on('error', fail);
    req.end();
  });
}

const formatBytes = (n: number) => (n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} KB`);

function decode(res: http.IncomingMessage): Readable {
  switch ((res.headers['content-encoding'] ?? '').toLowerCase()) {
    case 'gzip':
      return res.pipe(zlib.createGunzip());
    case 'deflate':
      return res.pipe(zlib.createInflate());
    case 'br':
      return res.pipe(zlib.createBrotliDecompress());
    default:
      return res;
  }
}

/** Decodes with the charset from the Content-Type header or <meta charset>, falling back to UTF-8. */
export function decodeText(buffer: Buffer, contentType = ''): string {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const charset =
    contentType.match(/charset=["']?([\w-]+)/i)?.[1] ??
    head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(charset.toLowerCase()).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function toFetchError(e: unknown): FetchError {
  if (e instanceof FetchError) return e;
  const err = e as NodeJS.ErrnoException;
  if (err?.code === 'ENOTFOUND') return new FetchError('This domain does not exist', 'network');
  if (err?.code === 'ECONNREFUSED') return new FetchError('The server refused the connection', 'network');
  if (err?.code?.startsWith('ERR_TLS') || err?.code?.includes('CERT')) {
    return new FetchError('The site has an invalid HTTPS certificate', 'network');
  }
  return new FetchError(err?.message || 'The page could not be loaded', 'network');
}
