// server/features/ledger.mjs — /api/ledger 路由（请求值 → 响应描述符）。
//
// 接收能力：{ ledgerStore, authenticate, enabled, mutationOriginGate }。
// ledger-store 是独立的深 Module（file/Supabase 两 Adapter），本 feature 只做
// HTTP 映射；不把存储实现搬进来。
// mutationOriginGate 是「来源策略」能力（http-app.mjs 的 exactOriginGate /
// anyOriginGate，由组合根按模式注入）——feature 不感知 mode/trustedOrigin。
//
// 旧行为（8e71d83:server.mjs:243-307）逐字保留：
//   - 路径块路由（method:'*'）：所有方法先过 enabled → Origin → 身份 → userId
//     四道门，门全过后才按方法分发；不支持的方法（含 HEAD/OPTIONS）在门后
//     405 Allow: 'GET, POST'。门失败时 404/403/401 优先于 405。
//   - GET：200 {ledger,revision} / {ledger:null,revision:0}；读失败 500+中文文案。
//   - POST 内部：来源策略门（旧行为 cloud → Origin===trustedOrigin，其余 → 带
//     Origin；即 mutationOriginGate 注入的函数）→ 403；Content-Type 首段
//     application/json → 403；50 MiB 上限（压缩前后）；JSON/结构/revision 失败 400 无 body；
//     validateLedgerDocument 失败 400+JSON；200/409/500。
//   - 403/401/405/404 阶段一律不读 body（pull 模式 readBody 最后调用）。

import { LedgerConflictError } from '../../ledger-store.mjs';
import { validateLedgerDocument } from '../../server-ledger-validate.mjs';
import { JSON_HEADERS } from '../http-app.mjs';

export const MAX_LEDGER_BYTES = 50 * 1024 * 1024;

export function createLedgerRoutes({ ledgerStore, authenticate, enabled, mutationOriginGate }) {
  return [
    {
      // 旧路径块：pathname === '/api/ledger' 精确相等（尾斜杠不命中 → 静态 404）。
      // method '*' = 旧「先门后方法」分发（见 http-app.mjs 文件头注释）。
      method: '*',
      pattern: '/api/ledger',
      maxBodyBytes: MAX_LEDGER_BYTES,
      handler: async ctx => {
        const { method, origin, headers, readBody } = ctx;
        if (!enabled) return { status: 404 };
        if (!ctx.originAllowed()) {
          console.warn('[ledger] blocked request origin:', origin || '(none)');
          return { status: 403 };
        }
        const verdict = await authenticate({ headers });
        if (!verdict.ok) return { status: verdict.status || 401 };
        if (!verdict.user.userId) return { status: 401 };

        if (method === 'GET') {
          try {
            const document = await ledgerStore.read(verdict.user.userId);
            const responseHeaders = ctx.readGzipBody ? { ...JSON_HEADERS, 'Accept-Encoding': 'gzip' } : JSON_HEADERS;
            if (!document) return { status: 200, headers: responseHeaders, body: { ledger: null, revision: 0 } };
            return { status: 200, headers: responseHeaders, body: { ledger: document.payload, revision: document.revision } };
          } catch (error) {
            console.error('[ledger] read failed:', error?.message || error);
            // 损坏本地文件要响亮报错，让用户先恢复备份，而不是静默清空再覆盖。
            return {
              status: 500, headers: JSON_HEADERS,
              body: { message: error.message || '读取账本失败，数据文件可能已损坏，请勿继续保存，先恢复备份。' },
            };
          }
        }

        if (method === 'POST') {
          // 来源策略门（旧行为 old:265-267：cloud → Origin===trustedOrigin；
          // 其余 → 只要求带 Origin）。cloud 注入 exactOriginGate（缺失 Origin
          // 也在其中被拒），其余注入 anyOriginGate。
          if (!mutationOriginGate(origin)) {
            console.warn('[ledger] blocked POST origin:', origin || '(none)');
            return { status: 403 };
          }
          if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
          const encoding = (headers['content-encoding'] || 'identity').trim().toLowerCase();
          if (encoding !== 'identity' && !(encoding === 'gzip' && ctx.readGzipBody)) return { status: 415 };
          let parsed;
          try {
            const body = (await (encoding === 'gzip' ? ctx.readGzipBody : readBody)(MAX_LEDGER_BYTES)).toString('utf8');
            parsed = JSON.parse(body);
            const document = parsed?.ledger ?? parsed;
            if (document?.format !== 'qingzhang-backup' || document.version !== 2 || !Array.isArray(document.transactions) || !Array.isArray(document.accounts) || !Array.isArray(document.categories)) throw Error('invalid ledger');
            if (!Number.isInteger(parsed.expectedRevision) || parsed.expectedRevision < 0) throw Error('missing revision');
            parsed = { ...parsed, document };
          } catch (error) {
            if (error instanceof Error && (error.message === 'too large' || error.code === 'ERR_BUFFER_TOO_LARGE')) {
              return { status: 413, headers: JSON_HEADERS, body: { message: '请求体过大。' } };
            }
            return { status: 400 };
          }
          // 内容校验在乐观锁之前：坏数据直接 400，不进入存储层（409 语义不受影响）。
          const validation = validateLedgerDocument(parsed.document);
          if (!validation.ok) {
            return { status: 400, headers: JSON_HEADERS, body: { message: '账本数据未通过服务端校验', errors: validation.errors.slice(0, 5) } };
          }
          try {
            const revision = parsed.expectedRevision === 0
              ? await ledgerStore.create(verdict.user.userId, parsed.document)
              : await ledgerStore.save(verdict.user.userId, parsed.document, parsed.expectedRevision);
            return { status: 200, headers: JSON_HEADERS, body: { revision } };
          } catch (error) {
            if (error instanceof LedgerConflictError) {
              return { status: 409, headers: JSON_HEADERS, body: { message: error.message, revision: error.currentRevision } };
            }
            console.error('[ledger] save failed:', error?.message || error);
            return { status: 500, headers: JSON_HEADERS, body: { message: '保存失败，请稍后重试。' } };
          }
        }

        // 旧行为：块尾（四道门之后）405 Allow 'GET, POST'，对 GET/POST 以外的
        // 一切方法（含 HEAD/OPTIONS/PUT/DELETE/PATCH）生效。
        return { status: 405, headers: { Allow: 'GET, POST' } };
      },
    },
  ];
}
