// server/static.mjs — 业务静态资源、/health 与路径穿越守卫。

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { createGzip } from 'node:zlib';

const LONG_CACHE_PREFIXES = ['/vendor/', '/hz/assets/', '/qz/icons/'];
const FONT_EXTS = new Set(['.woff', '.woff2']);
const NO_STORE_EXTS = new Set(['.html', '.json', '.webmanifest', '.txt', '.xml']);
const GZIP_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.cjs', '.json', '.webmanifest', '.svg', '.txt', '.xml']);

const types = {
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function createStaticFallback({ root }) {
  return async function fallback(request, response, pathname) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    if (pathname === '/health') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(request.method === 'HEAD' ? undefined : 'ok');
      return;
    }

    const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }

    // Exact file first (unchanged behaviour), then the public-site conveniences:
    // the signed-in SPA under /app and /app/* (extension-less), "/dir/" → index.html,
    // and clean public URLs "/help" → help.html. /api/* never takes these paths.
    const candidates = [file];
    const isApi = pathname === '/api' || pathname.startsWith('/api/');
    if (!isApi && !extname(pathname)) {
      if (pathname === '/app' || pathname.startsWith('/app/')) candidates.unshift(resolve(root, 'app/index.html'));
      else if (pathname.endsWith('/')) candidates.push(resolve(file, 'index.html'));
      else candidates.push(`${file}.html`);
    }
    for (const candidate of candidates) {
      if (!candidate.startsWith(root + sep)) continue;
      if (await sendFile(request, response, root, candidate, 200)) return;
    }
    // Browsers asking for a page get the designed 404 page (still status 404);
    // API clients and scripts keep the bare 404 with no body.
    const wantsPage = !isApi && request.method === 'GET' && /text\/html/.test(request.headers.accept || '');
    if (wantsPage && await sendFile(request, response, root, resolve(root, '404.html'), 404)) return;
    response.writeHead(404).end();
  };
}

function cachePolicy(relPath, ext, status) {
  if (status !== 200 || relPath === '/sw.js' || NO_STORE_EXTS.has(ext)) {
    return { cacheControl: 'no-store', useEtag: false };
  }
  if (relPath.startsWith('/fonts/') && FONT_EXTS.has(ext)) {
    return { cacheControl: 'public, max-age=31536000, immutable', useEtag: true };
  }
  if (LONG_CACHE_PREFIXES.some(prefix => relPath.startsWith(prefix))) {
    return { cacheControl: 'public, max-age=86400, must-revalidate', useEtag: true };
  }
  return { cacheControl: 'public, max-age=300, must-revalidate', useEtag: true };
}

function matchesIfNoneMatch(header, etag) {
  if (!header) return false;
  const stripWeak = token => token.trim().replace(/^W\//, '');
  const target = stripWeak(etag);
  return String(header).split(',').some(raw => {
    const token = raw.trim();
    return token === '*' || stripWeak(token) === target;
  });
}

async function sendFile(request, response, root, file, status) {
  let info;
  try {
    info = await stat(file);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;
  const ext = extname(file).toLowerCase();
  const relPath = '/' + relative(root, file).replaceAll('\\', '/');
  const { cacheControl, useEtag } = cachePolicy(relPath, ext, status);
  const etag = useEtag ? `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"` : null;

  if (etag && matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
    response.writeHead(304, {
      ETag: etag,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    }).end();
    return true;
  }

  const shouldGzip =
    request.method === 'GET' &&
    info.size >= 1024 &&
    GZIP_EXTS.has(ext) &&
    /\bgzip\b/i.test(String(request.headers['accept-encoding'] || ''));

  const headers = {
    'Content-Type': types[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  };
  if (etag) headers.ETag = etag;
  if (shouldGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  } else {
    headers['Content-Length'] = info.size;
  }
  response.writeHead(status, headers);
  if (request.method === 'HEAD') response.end();
  else if (shouldGzip) createReadStream(file).pipe(createGzip({ level: 4 })).pipe(response);
  else createReadStream(file).pipe(response);
  return true;
}
