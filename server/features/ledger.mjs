// server/features/ledger.mjs — /api/ledger 路由（请求值 → 响应描述符）。
//
// 接收能力：{ ledgerStore, authenticate, enabled, mutationOriginGate, cacheKey }。
// ledger-store 是独立的深 Module（file/Supabase 两 Adapter），本 feature 只做
// HTTP 映射；不把存储实现搬进来。
// mutationOriginGate 是「来源策略」能力（http-app.mjs 的 exactOriginGate /
// anyOriginGate，由组合根按模式注入）——feature 不感知 mode/trustedOrigin。
// cacheKey 是可选能力 { secret, keyVersion }（组合根从 COFFER_CACHE_KEY_SECRET /
// COFFER_CACHE_KEY_VERSION 注入，默认缺失 = 密钥授予安全降级）；cache-key 路由
// 实现在 ledger-cache-key.mjs，本文件只负责拼装（组合根无需感知新模块）。
//
// 旧行为（8e71d83:server.mjs:243-307）逐字保留：
//   - 路径块路由（method:'*'）：所有方法先过 enabled → Origin → 身份 → userId
//     四道门，门全过后才按方法分发；不支持的方法（含 HEAD/OPTIONS）在门后
//     405 Allow: 'GET, POST'。门失败时 404/403/401 优先于 405。
//   - GET：200 {ledger,revision} / {ledger:null,revision:0}；读失败 500+中文文案。
//   - POST 内部：来源策略门（旧行为 cloud → Origin===trustedOrigin，其余 → 带
//     Origin；即 mutationOriginGate 注入的函数）→ 403；Content-Type 首段
//     application/json → 403；15MB 上限；JSON/结构/revision 失败 400 无 body；
//     validateLedgerDocument 失败 400+JSON；200/409/500。
//   - 403/401/405/404 阶段一律不读 body（pull 模式 readBody 最后调用）。
//
// 新增（向后兼容——不带新参数/新路径的旧客户端逐字节不变）：
//   - GET ?ifRevision=<非负整数字面量>：条件读取。参数缺失/非法（负数、小数、
//     非数字、重复参数、超出安全整数）→ 完全走旧 GET。合法时存储层只取
//     revision（Supabase select=revision 不传输 payload；file 适配器复用
//     readCurrent——本地磁盘读无网络成本，payload 读了但不外发，见
//     ledger-store.mjs 的取舍说明）：相等 → 200 {matched:true,revision,
//     ledger:null}（元数据，无交易正文）；不等（含无账本 0 vs ifRevision>0）
//     → 200 {matched:false,ledger,revision}（旧字段兼容，多一个 matched）。
//     读失败仍 500 中文文案。响应头保持 JSON_HEADERS（no-store）。
//     POST 乐观锁语义完全不变。
//   - GET /api/ledger/cache-key：缓存密钥授予（见 ledger-cache-key.mjs 文件
//     头）。同四道门；仅 GET（门后 405 Allow: GET）；配置缺失安全降级。

import { LedgerConflictError } from '../../ledger-store.mjs';
import { validateLedgerDocument } from '../../server-ledger-validate.mjs';
import { JSON_HEADERS } from '../http-app.mjs';
import { createLedgerCacheKeyRoutes } from './ledger-cache-key.mjs';

const MAX_LEDGER_BYTES = 15 * 1024 * 1024;

// ifRevision 解析：非负整数字面量 + 安全整数范围内才算「合法条件」；其余
// （空串、'-1'、'1.5'、'abc'、'1e3'、重复参数 getAll().length>1、超出安全
// 整数）一律返回 null → 逐字走旧 GET。/^\d+$/ 允许前导零（'007'→7，与存储层
// revision.txt 校验同款）；Number() 已归一化，无 parseInt 语义陷阱。
function parseIfRevision(query) {
  const values = query?.getAll?.('ifRevision');
  if (!values || values.length !== 1) return null;
  const raw = values[0];
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export function createLedgerRoutes({ ledgerStore, authenticate, enabled, mutationOriginGate, cacheKey = {} }) {
  return [
    {method:'*',pattern:'/api/ledger/category-mapping',async handler(ctx) {
      if (!enabled) return {status:404};
      if (!ctx.originAllowed()) return {status:403};
      const auth=await authenticate({headers:ctx.headers});
      if (!auth.ok || !auth.user?.userId) return {status:auth.status || 401};
      return ctx.method==='GET'?{status:200,headers:JSON_HEADERS,body:{complete:true,relevant:false,rows:[]}}:{status:405,headers:{Allow:'GET'}};
    }},
    // cache-key 路由放在 '/api/ledger' 精确块之前/之后均可（精确匹配互不重叠），
    // 集中在此拼装：组合根只调 createLedgerRoutes，无需新增模块接线。
    ...createLedgerCacheKeyRoutes({ authenticate, enabled, cacheKeySecret: cacheKey.secret, keyVersion: cacheKey.keyVersion ?? 1 }),
    {
      // 旧路径块：pathname === '/api/ledger' 精确相等（尾斜杠不命中 → 静态 404）。
      // method '*' = 旧「先门后方法」分发（见 http-app.mjs 文件头注释）。
      method: '*',
      pattern: '/api/ledger',
      maxBodyBytes: MAX_LEDGER_BYTES,
      handler: async ctx => {
        const { method, origin, headers, readBody } = ctx;
        if (!enabled) return { status: 404 };
        if (!ctx.originAllowed()) return { status: 403 };
        const verdict = await authenticate({ headers });
        if (!verdict.ok) return { status: verdict.status || 401 };
        if (!verdict.user.userId) return { status: 401 };

        if (method === 'GET') {
          const readHeaders = ctx.readGzipBody ? { ...JSON_HEADERS, 'Accept-Encoding': 'gzip' } : JSON_HEADERS;
          // 条件读取：只有 query 带合法 ifRevision 才进入新分支；缺失/非法
          // → ifRevision 为 null → 下面的旧 GET 逐字执行（旧客户端零感知）。
          // 新分支在四道门之后，读失败与旧 GET 同一 500 语义。
          const ifRevision = parseIfRevision(ctx.query);
          try {
            if (ifRevision !== null) {
              // 只取 revision（Supabase select=revision 不传输 payload；file
              // 适配器复用 readCurrent，见文件头取舍说明）。无账本 → 0。
              const revision = (await ledgerStore.readRevision(verdict.user.userId)) ?? 0;
              if (revision === ifRevision) {
                // 命中：元数据应答，无交易正文（ledger 恒 null）。
                return { status: 200, headers: readHeaders, body: { matched: true, revision, ledger: null } };
              }
              // 未命中：完整快照，字段与旧 GET 兼容（多一个 matched:false）。
              const document = await ledgerStore.read(verdict.user.userId);
              if (!document) return { status: 200, headers: readHeaders, body: { matched: false, ledger: null, revision: 0 } };
              return { status: 200, headers: readHeaders, body: { matched: false, ledger: document.payload, revision: document.revision } };
            }
            const document = await ledgerStore.read(verdict.user.userId);
            if (!document) return { status: 200, headers: readHeaders, body: { ledger: null, revision: 0 } };
            return { status: 200, headers: readHeaders, body: { ledger: document.payload, revision: document.revision } };
          } catch (error) {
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
          if (!mutationOriginGate(origin)) return { status: 403 };
          if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
          const encoding = (headers['content-encoding'] || 'identity').trim().toLowerCase();
          if (encoding !== 'identity' && (encoding !== 'gzip' || !ctx.readGzipBody)) return { status: 415 };
          let parsed;
          try {
            const body = await (encoding === 'gzip' ? ctx.readGzipBody : readBody)(MAX_LEDGER_BYTES);
            parsed = JSON.parse(body.toString('utf8'));
            const document = parsed?.ledger ?? parsed;
            if (document?.format !== 'qingzhang-backup' || document.version !== 2 || !Array.isArray(document.transactions) || !Array.isArray(document.accounts) || !Array.isArray(document.categories)) throw Error('invalid ledger');
            if (!Number.isInteger(parsed.expectedRevision) || parsed.expectedRevision < 0) throw Error('missing revision');
            parsed = { ...parsed, document, intent: parsed.ledger && parsed.intent === 'replace' ? 'replace' : undefined };
          } catch { return { status: 400 }; }
          // 内容校验在乐观锁之前：坏数据直接 400，不进入存储层（409 语义不受影响）。
          const validation = validateLedgerDocument(parsed.document);
          if (!validation.ok) {
            return { status: 400, headers: JSON_HEADERS, body: { message: '账本数据未通过服务端校验', errors: validation.errors.slice(0, 5) } };
          }
          try {
            const revision = parsed.expectedRevision === 0
              ? await ledgerStore.create(verdict.user.userId, parsed.document)
              : await ledgerStore.save(verdict.user.userId, parsed.document, parsed.expectedRevision, parsed.intent);
            return { status: 200, headers: JSON_HEADERS, body: { revision } };
          } catch (error) {
            if (error.status===422) return {status:422,headers:JSON_HEADERS,body:{message:error.message,errors:error.errors?.slice(0,5)}};
            if (error instanceof LedgerConflictError) {
              return { status: 409, headers: JSON_HEADERS, body: { message: error.message, revision: error.currentRevision } };
            }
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
