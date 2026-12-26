// server/features/local-ledger.mjs — /api/local-ledger（legacy 本地文件端点）。
//
// 旧行为（8e71d83:server.mjs:311-368）逐字迁移：startsWith 前缀块（无段边界）
// → cloud 404 门（组合根只在非 cloud 注册）→ originAllowed → 身份 → 块内
// 路径/方法分发；'status' 精确相等 + '/api/local-ledger' 精确相等，其余路径
// 404 无 body；未支持方法在门后 405 Allow 'GET, POST'。原子写实现原样搬移
// （本轮不换存储——语义核对后再考虑改走 ledger-store，不把存储变化夹在路由拆分里）。

import { readFile, writeFile, mkdir, rename, unlink, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateLedgerDocument } from '../../server-ledger-validate.mjs';
import { JSON_HEADERS } from '../http-app.mjs';
import { createFileLedgerStore } from '../../ledger-store.mjs';
import { currentLedger } from '../storage/current-ledger.mjs';
import { decodeLedgerDocument } from '../storage/ledger-document.mjs';

const MAX_LEDGER_BYTES = 15 * 1024 * 1024;

const LOCALDEV_WRITE_CLOSED = '旧账本写入接口已关闭：请改用 POST /api/ledger（携带 expectedRevision 的乐观锁协议）。';

// 存储读取失败的统一文案兜底（与 /api/ledger GET 一致：响亮报错而非当空账本）。
const READ_FAILED_FALLBACK = '读取账本失败，数据文件可能已损坏，请勿继续保存，先恢复备份。';

export function createLocalLedgerRoutes({ ledgerDirectory, authenticate, authRequired, ledgerStore = createFileLedgerStore({ directory: ledgerDirectory }) }) {
  const userLedgerFile = user => user.userId
    ? resolve(ledgerDirectory, 'users', user.userId, 'ledger.json')
    : resolve(ledgerDirectory, 'ledger.json');

  return [
    {
      // 旧 startsWith 前缀块（8e71d83:server.mjs:311，无段边界——'/api/local-ledgerfoo'
      // 也进块）：先过 origin/身份门，块内 404/405 都在门之后。
      method: '*',
      pattern: 'prefix:/api/local-ledger',
      maxBodyBytes: MAX_LEDGER_BYTES,
      handler: async ctx => {
        const { method, pathname, origin, headers, readBody } = ctx;
        if (!ctx.originAllowed()) return { status: 403 };
        const verdict = await authenticate({ headers });
        if (!verdict.ok) return { status: verdict.status || 401 };
        const user = verdict.user;
        if (pathname === '/api/local-ledger/status' && method === 'GET') {
          let hasData = false;
          try { hasData = (await stat(userLedgerFile(user))).isFile(); } catch { /* No ledger yet. */ }
          return {
            status: 200, headers: JSON_HEADERS,
            body: { available: true, hasData, authRequired, user: authRequired ? { email: user.email || '' } : null },
          };
        }
        if (pathname !== '/api/local-ledger') return { status: 404 };
        if (method === 'GET') {
          try {
            const raw = await readFile(userLedgerFile(user), 'utf8');
            const { payload } = decodeLedgerDocument(JSON.parse(raw));
            return { status: 200, headers: JSON_HEADERS, body: currentLedger(payload) };
          } catch (error) {
            if (error.code === 'ENOENT') return { status: 404, headers: JSON_HEADERS };
            return { status: 500, headers: JSON_HEADERS, body: { message: READ_FAILED_FALLBACK } };
          }
        }
        if (method === 'POST') {
          if (!origin || headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
          let data;
          let body;
          try {
            body = (await readBody(MAX_LEDGER_BYTES)).toString('utf8');
            data = JSON.parse(body);
            if (data?.format !== 'qingzhang-backup' || data.version !== 2 || !Array.isArray(data.transactions) || !Array.isArray(data.accounts) || !Array.isArray(data.categories)) throw Error('invalid ledger');
          } catch { return { status: 400 }; }
          // 内容校验：坏数据直接 400，绝不落盘写坏用户的 ledger.json。
          const validation = validateLedgerDocument(data);
          if (!validation.ok) {
            return { status: 400, headers: JSON_HEADERS, body: { message: '账本数据未通过服务端校验', errors: validation.errors.slice(0, 5) } };
          }
          try {
            data = currentLedger(data);
          } catch (error) {
            return { status: 400, headers: JSON_HEADERS, body: { message: error.message, errors: error.errors?.slice(0, 5) } };
          }
          const target = userLedgerFile(user);
          const targetDirectory = user.userId ? resolve(ledgerDirectory, 'users', user.userId) : ledgerDirectory;
          try {
            if (user.userId) {
              const current = await ledgerStore.read(user.userId);
              if (current) await ledgerStore.save(user.userId, data, current.revision);
              else await ledgerStore.create(user.userId, data);
              return { status: 204, headers: { 'Cache-Control': 'no-store' } };
            }
            await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
            const temporary = target + '.tmp-' + process.pid;
            try {
              await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
              await rename(temporary, target);
            } catch (error) { await unlink(temporary).catch(() => {}); throw error; }
            return { status: 204, headers: { 'Cache-Control': 'no-store' } };
          } catch { return { status: 500 }; }
        }
        // 旧行为：门后块尾 405 Allow 'GET, POST'。
        return { status: 405, headers: { Allow: 'GET, POST' } };
      },
    },
  ];
}

export function createLocaldevLocalLedgerRoutes({ ledgerStore, authenticate, authRequired }) {
  return [
    {
      // 与 legacy 相同的 startsWith 前缀块；门序一致：originAllowed → 身份 →
      // （userId 判空，对齐 /api/ledger 的第四道门）→ 路径/方法分发。
      method: '*',
      pattern: 'prefix:/api/local-ledger',
      maxBodyBytes: MAX_LEDGER_BYTES,
      handler: async ctx => {
        const { method, pathname, headers } = ctx;
        if (!ctx.originAllowed()) return { status: 403 };
        const verdict = await authenticate({ headers });
        if (!verdict.ok) return { status: verdict.status || 401 };
        const user = verdict.user;
        if (!user.userId) return { status: 401 };
        // status：存储层判断账本是否存在（read() 抛错 = 损坏 → 500 响亮报错）。
        if (pathname === '/api/local-ledger/status' && method === 'GET') {
          let hasData = false;
          try { hasData = (await ledgerStore.read(user.userId)) !== null; } catch (error) {
            return { status: 500, headers: JSON_HEADERS, body: { message: error.message || READ_FAILED_FALLBACK } };
          }
          return {
            status: 200, headers: JSON_HEADERS,
            body: { available: true, hasData, authRequired, user: authRequired ? { email: user.email || '' } : null },
          };
        }
        if (pathname !== '/api/local-ledger') return { status: 404 };
        if (method === 'GET') {
          // 与 /api/ledger 同一个 ledgerStore：返回账本 payload（_storage 保留
          // 字段已在存储层剥离，不会外露）。
          try {
            const document = await ledgerStore.read(user.userId);
            if (!document) return { status: 404, headers: JSON_HEADERS };
            return { status: 200, headers: JSON_HEADERS, body: document.payload };
          } catch (error) {
            return { status: 500, headers: JSON_HEADERS, body: { message: error.message || READ_FAILED_FALLBACK } };
          }
        }
        // 写入入口已关闭：POST/其他方法（含 PUT/HEAD/OPTIONS）在门后一律
        // 405 Allow: GET。不调用 readBody → 请求体不被读取；不触碰任何文件。
        return { status: 405, headers: { Allow: 'GET', ...JSON_HEADERS }, body: { message: LOCALDEV_WRITE_CLOSED } };
      },
    },
  ];
}
