// server/static.mjs — 业务静态资源、/health 与路径穿越守卫。
//
// 条件请求（固定文件名资源）：
//   - ETag 由 stat 派生（size + mtimeMs + ino），每请求只 stat 一次，绝不对
//     大文件做全量内容 hash（性能约束）；同一请求内 stat 结果即缓存，不引入
//     跨请求缓存（跨请求缓存会让「stat 未过期但内容已变」漏检，且 stat 本身
//     足够便宜）。size/mtime/ino 任一变化即视为内容变动 → 新 ETag。
//   - If-None-Match 命中当前 ETag → 304 无 body（RFC 9110：304 携带
//     Cache-Control/ETag，省略 Content-Length/Content-Type）。
//   - Cache-Control: no-cache——文件名无内容哈希，必须每次条件验证，
//     保证版本变动即刷新；不用长 max-age。
//   - HEAD 与 GET 同一 ETag/304 语义；/health、405（Allow: GET, HEAD）、
//     403 路径穿越、404 行为不变。认证/API 路由不经本模块（http-app dispatch）。

import { createGzip } from 'node:zlib';
import { acceptsGzip } from './accept-encoding.mjs';
import { pipeline } from 'node:stream/promises';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const types = {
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

// stat 派生的强 ETag：size-mtimeMs-ino（十六进制，稳定且与内容变动一一对应
// 于常规写入；原子替换换 ino，同长度原地改写换 mtimeMs，两者都覆盖）。
const etagOf = info => `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}-${info.ino.toString(16)}"`;

// If-None-Match 匹配：支持 '*'、逗号列表与 W/ 前缀比较（弱比较，RFC 9110
// §13.1.2：If-None-Match 用弱比较，W/"x" 与 "x" 视为相同）。
function noneMatchMatches(headerValue, etag) {
  if (!headerValue) return false;
  const strip = tag => tag.trim().replace(/^W\//, '');
  const target = strip(etag);
  return headerValue.split(',').some(candidate => {
    const value = candidate.trim();
    return value === '*' || strip(value) === target;
  });
}

const compressible = new Set(['.css', '.html', '.js', '.mjs', '.cjs', '.json', '.svg', '.txt']);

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

    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('Not a file');
      const extension = extname(file).toLowerCase();
      const negotiable = info.size >= 1024 && compressible.has(extension);
      const gzip = negotiable && acceptsGzip(request.headers['accept-encoding']);
      const sourceTag = etagOf(info);
      const etag = gzip ? sourceTag.slice(0, -1) + '-gzip"' : sourceTag;
      const cacheHeaders = { 'Cache-Control': 'no-cache', ETag: etag };
      if (negotiable) cacheHeaders.Vary = 'Accept-Encoding';
      if (noneMatchMatches(request.headers['if-none-match'], etag)) {
        response.writeHead(304, cacheHeaders).end();
        return;
      }
      response.writeHead(200, {
        'Content-Type': types[extension] || 'application/octet-stream',
        ...(gzip ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': info.size }),
        ...cacheHeaders,
        'X-Content-Type-Options': 'nosniff',
      });
      if (request.method === 'HEAD') response.end();
      else if (gzip) await pipeline(createReadStream(file), createGzip({level: 1}), response);
      else await pipeline(createReadStream(file), response);
    } catch {
      if (!response.headersSent && !response.destroyed) response.writeHead(404).end();
    }
  };
}
