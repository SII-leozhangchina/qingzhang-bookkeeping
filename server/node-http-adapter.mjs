// server/node-http-adapter.mjs — Node HTTP Adapter。
//
// 职责（仅此三件，不含业务）：
//   1. IncomingMessage → 请求值 { method, pathname, query, headers, origin, readBody }
//   2. 调用 app.dispatch
//   3. 响应描述符 → ServerResponse
//
// 不预读 body：readBody(maxBytes) 由 feature handler 在校验链最后一步调用。
// dispatch 返回 null（路由未命中）→ 调 fallback(request, response, pathname)
// （静态文件 /health 等，见 static.mjs）。fallback 的 405 门承载旧版「静态门
// 前 405 Allow: GET, HEAD」——只对没进入任何路由块的路径生效；路由块内的
// 405（门后）由各 feature 的路径块 handler 表达，本层不做方法预过滤。

import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { acceptsGzip } from './accept-encoding.mjs';

const decompressGzip = promisify(gunzip);
const compressGzip = promisify(gzip);
const MIN_LEDGER_RESPONSE_BYTES = 64 * 1024;

async function readLimitedBody(request, maxBytes) {
  if (Number(request.headers['content-length']) > maxBytes) throw new Error('too large');
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export function createNodeHttpAdapter({ app, fallback, originAllowed }) {
  return async function handle(request, response) {
    let pathname;
    try {
      // 旧行为（8e71d83:server.mjs:98-104）：恰好 decodeURIComponent 一次；
      // %2F 解码为真实 '/' 参与路由切分；畸形 % 编码 → 400 无 body。
      pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    const url = new URL(request.url, 'http://localhost');
    const requestValue = {
      method: request.method,
      pathname,
      query: url.searchParams,
      headers: request.headers,
      origin: request.headers.origin,
      originAllowed: () => originAllowed(request),
      // pull 模式：handler 决定何时读 body；超出 maxBytes 抛独立 Error('too large')，
      // 调用方按旧行为翻译（ledger POST 裸 400 无文案；orgs/groups 的 parseBody
      // catch 不区分错误来源，超限与坏 JSON 统一 400『请求格式无效。』；account
      // 400『请求内容过长。』——各处旧行为不同，本层不做统一）。
      readBody: maxBytes => readLimitedBody(request, maxBytes),
      readGzipBody: async maxBytes => decompressGzip(await readLimitedBody(request, maxBytes), { maxOutputLength: maxBytes }),
    };
    const result = await app.dispatch(requestValue);
    if (result !== null) {
      const fullLedgerRead = pathname === '/api/ledger' && request.method === 'GET' && result.status === 200 && result.body?.ledger;
      await writeResponse(response, result, fullLedgerRead ? request.headers['accept-encoding'] || '' : null);
      // 响应已定，但请求体可能未读：耗尽并丢弃，释放连接。
      drain(request);
      return;
    }
    await fallback(request, response, pathname);
  };
}

async function writeResponse(response, { status, headers, body }, acceptedEncodings) {
  if (body === undefined) {
    response.writeHead(status, headers).end();
    return;
  }
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  const ledgerBytes = acceptedEncodings === null ? 0 : Buffer.byteLength(payload);
  if (ledgerBytes >= MIN_LEDGER_RESPONSE_BYTES) {
    const responseHeaders = { ...headers, Vary: 'Accept-Encoding' };
    if (acceptsGzip(acceptedEncodings)) {
      // Negotiation is optional. Keep the confirmed snapshot available if compression fails.
      const compressed = await compressGzip(payload, { level: 1 }).catch(() => null);
      if (compressed && compressed.length < ledgerBytes) {
        response.writeHead(status, { ...responseHeaders, 'Content-Encoding': 'gzip', 'Content-Length': compressed.length }).end(compressed);
        return;
      }
    }
    response.writeHead(status, responseHeaders).end(payload);
    return;
  }
  response.writeHead(status, headers).end(payload);
}

function drain(request) {
  request.resume();
}
