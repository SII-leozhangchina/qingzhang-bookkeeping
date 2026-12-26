// server/services/report-shares.mjs — Reports 月报本地分享链接业务规则。
//
// localdev 专属：服务端只存客户端提交的**脱敏汇总**（白名单逐层校验，任何
// 白名单外字段一律拒绝——不能只信客户端），链接真实七日到期（服务端时钟
// 权威，expiresAt 当刻即失效）、可撤销（幂等）、重启持久化（store 落盘）。
//
// 能力注入：{ store, now }。
//   - store：唯一实现是本模块导出的 createReportShareFileStore(filePath)
//     （report-shares.json 原子写：临时文件 + rename；list/insert/update/
//     transact 全部走同一串行队列）。生产组合根经 localdev.mjs 的
//     createReportShareStore() 薄委托注入（导出名与签名保留），测试直接
//     用本工厂——生产与测试是同一套存储、同一条队列。
//     transact(fn) 是串行事务原语：fn 在队列内拿到最新记录快照、做检查并
//     返回要落盘的新列表，「检查+写入」在同一临界区内完成（活跃上限等
//     跨 await 不变量不依赖调用方自觉）。fn 内不得再调用本 store 方法
//     （会死锁：队列任务等待自身完成）。
//   - now：() => 毫秒时间戳。核心不藏 Date.now()（与 dist/scout.js 纪律一致）：
//     生产组合根注入真实时钟，测试注入伪造时钟断言 7 天边界。
//
// 错误协议与 groups service 一致：已知业务失败 throw { status, message }
// （中文文案），由 feature 的 run 翻译成响应描述符；意外异常交给 dispatch 500。
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

// 链接寿命：真实 7 天（毫秒）。到期判定 now >= expiresAt（当刻即失效）。
export const SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// 每用户活跃链接上限（未撤销且未过期），防滥用。
export const MAX_ACTIVE_SHARES = 20;

// token：crypto.randomBytes(32).toString('hex') —— 64 个 lowercase hex 字符
// （256 位随机熵，满足 ≥128 位要求）。这是与前端的统一契约（前端校验
// /^[0-9a-f]{64}$/），不得改用其他长度/编码。唯一性由 createShare 的占用
// 集合检查 + 重试保障（256 位空间碰撞概率可忽略，重试只是兜底）。
export const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export function newShareToken() {
  return randomBytes(32).toString('hex');
}

// ---------- 白名单校验（服务端权威，拒绝一切白名单外字段） ----------
const PERIOD_KEYS = ['kind', 'key'];
// summary 严格白名单：period/withCategories 只属于顶层，summary 内出现
// （旧客户端 bug 的同值冗余副本）也一律 400——不迁就旧客户端。其余任何
// 字段（merchant/note/account/…）同样拒绝。
const SUMMARY_KEYS = ['label', 'currencies', 'categories'];
const CURRENCY_KEYS = ['currency', 'incomeCents', 'expenseCents', 'netCents'];
const CATEGORY_KEYS = ['name', 'currency', 'amountCents'];
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_KEY_PATTERN = /^\d{4}$/;
const MAX_LABEL_LENGTH = 200;
const MAX_CURRENCIES = 20;
const MAX_CATEGORIES = 100;
// 整数分：Number.isSafeInteger 且绝对值 < 1e13（与契约一致；0 合法，net 可为负）。
const MAX_AMOUNT_CENTS = 1e13;

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = message => { throw { status: 400, message }; };
// 白名单外字段（merchant/note/account/transactions/balance 等）→ 400。
const requireKeys = (value, allowed, message) => {
  if (!isPlainObject(value)) fail(message);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(message);
  }
};
const requireCents = (value, message) => {
  if (!Number.isSafeInteger(value) || Math.abs(value) >= MAX_AMOUNT_CENTS) fail(message);
};
const requireCurrency = (value, message) => {
  if (typeof value !== 'string' || !CURRENCY_PATTERN.test(value)) fail(message);
};
const requireText = (value, maxLength, message) => {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) fail(message);
};

// validateSharePayload(body) → { period, withCategories, summary }（净化后的
// 白名单子集——存储与渲染只见到这里放行的字段）。
function validatePeriod(period) {
  requireKeys(period, PERIOD_KEYS, 'period 必须是 {kind, key} 对象。');
  if (!['month', 'ytd', 'year'].includes(period.kind)) fail('period.kind 需为 month / ytd / year。');
  if (period.kind === 'month') {
    if (typeof period.key !== 'string' || !MONTH_KEY_PATTERN.test(period.key)) fail('month 期间的 key 需为 YYYY-MM（月份 01-12）。');
  } else if (typeof period.key !== 'string' || !YEAR_KEY_PATTERN.test(period.key)) {
    fail('ytd / year 期间的 key 需为 YYYY。');
  }
  return { kind: period.kind, key: period.key };
}

export function validateSharePayload(body) {
  requireKeys(body, ['period', 'withCategories', 'summary'], '分享载荷包含不支持的字段（服务端仅接受脱敏汇总）。');
  const period = validatePeriod(body.period);
  if (typeof body.withCategories !== 'boolean') fail('withCategories 需为布尔值。');
  const summary = body.summary;
  requireKeys(summary, SUMMARY_KEYS, 'summary 包含不支持的字段（服务端仅接受脱敏汇总；period/withCategories 只放顶层）。');
  requireText(summary.label, MAX_LABEL_LENGTH, `summary.label 需为 1 至 ${MAX_LABEL_LENGTH} 字符的字符串。`);
  if (!Array.isArray(summary.currencies) || summary.currencies.length === 0 || summary.currencies.length > MAX_CURRENCIES) {
    fail(`summary.currencies 需为 1 至 ${MAX_CURRENCIES} 项的数组。`);
  }
  for (const row of summary.currencies) {
    requireKeys(row, CURRENCY_KEYS, 'currencies 行包含不支持的字段（服务端仅接受脱敏汇总）。');
    requireCurrency(row.currency, '币种需为三位大写字母（如 CNY / JPY）。');
    requireCents(row.incomeCents, 'incomeCents 需为安全整数分且绝对值小于 1e13。');
    requireCents(row.expenseCents, 'expenseCents 需为安全整数分且绝对值小于 1e13。');
    requireCents(row.netCents, 'netCents 需为安全整数分且绝对值小于 1e13。');
  }
  // categories 仅在 withCategories=true 时接受；false 时出现即拒绝（不静默丢弃）。
  if (Object.prototype.hasOwnProperty.call(summary, 'categories')) {
    if (!body.withCategories) fail('withCategories=false 时不接受 categories。');
    if (!Array.isArray(summary.categories) || summary.categories.length > MAX_CATEGORIES) {
      fail(`summary.categories 需为不超过 ${MAX_CATEGORIES} 项的数组。`);
    }
    for (const row of summary.categories) {
      requireKeys(row, CATEGORY_KEYS, 'categories 行包含不支持的字段（服务端仅接受脱敏汇总）。');
      requireText(row.name, MAX_LABEL_LENGTH, `分类名需为 1 至 ${MAX_LABEL_LENGTH} 字符的字符串。`);
      requireCurrency(row.currency, '币种需为三位大写字母（如 CNY / JPY）。');
      requireCents(row.amountCents, 'amountCents 需为安全整数分且绝对值小于 1e13。');
    }
  }
  return {
    period,
    withCategories: body.withCategories,
    summary: {
      label: summary.label,
      currencies: summary.currencies.map(row => ({ currency: row.currency, incomeCents: row.incomeCents, expenseCents: row.expenseCents, netCents: row.netCents })),
      ...(body.withCategories && Array.isArray(summary.categories)
        ? { categories: summary.categories.map(row => ({ name: row.name, currency: row.currency, amountCents: row.amountCents })) }
        : {}),
    },
  };
}

// ---------- 公开页渲染（最小自包含 HTML；不 import dist 前端文件） ----------
// HTML 转义所有字符串（label/name 来自用户输入，防 XSS）。
export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// 时间戳归一：契约时间字段是 ISO 串（前端 report-share.js 头注/Date.parse
// 消费）；同时兼容毫秒整数（服务端内部/测试夹具回写）。非法值 → NaN。
export function timestampOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

// 分 → 元格式化：所有币种统一 cents/100（统计分值一律是「账本原币主单位
// × 100」的整数分：JPY 84 日元存 8400、IDR 1275 存 127500，不存在按币种
// 指数的特殊除数）。展示精度按币种：JPY/IDR 零小数（千分位分组保留，
// 「JPY 84」「IDR 1,275」），其余币种两位小数（「CODE 1,234.56」）。
// 服务端自实现，全程整数分 + 字符串拼接，不引入浮点误差。
const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'IDR']);
export function formatCents(cents, currency) {
  const code = CURRENCY_PATTERN.test(currency) ? currency : 'CNY';
  const negative = cents < 0;
  const absolute = Math.abs(cents);
  const grouped = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = ZERO_DECIMAL_CURRENCIES.has(code) ? '' : '.' + String(absolute % 100).padStart(2, '0');
  return `${negative ? '−' : ''}${code} ${grouped}${fraction}`;
}

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
const PAGE_STYLE = 'body{margin:0;padding:24px 16px;background:#f6f5f2;color:#20242c;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}'
  + 'main{max-width:640px;margin:0 auto;background:#fff;border:1px solid #e4e1da;border-radius:14px;padding:24px}'
  + 'h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:20px 0 8px}.sub{color:#6b7280;margin:0 0 16px}'
  + 'table{width:100%;border-collapse:collapse;margin:8px 0 4px}th,td{text-align:right;padding:8px 6px;border-bottom:1px solid #eeece6;font-variant-numeric:tabular-nums}'
  + 'th:first-child,td:first-child{text-align:left}.num{white-space:nowrap}footer{margin-top:20px;padding-top:12px;border-top:1px solid #eeece6;color:#6b7280;font-size:12px}';
const htmlPage = ({ title, body }) => '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + `<title>${escapeHtml(title)}</title><style>${PAGE_STYLE}</style></head><body><main>${body}</main></body></html>`;

const isoOf = milliseconds => new Date(milliseconds).toISOString();

export function renderShareHtml(record, {local = true} = {}) {
  const { summary, period, withCategories, expiresAt } = record;
  const kindLabel = { month: '月报', ytd: '年初至今', year: '年报' }[period.kind] || '报表';
  const currencyRows = summary.currencies.map(row => '<tr>'
    + `<td>${escapeHtml(row.currency)}</td>`
    + `<td class="num">${escapeHtml(formatCents(row.incomeCents, row.currency))}</td>`
    + `<td class="num">${escapeHtml(formatCents(row.expenseCents, row.currency))}</td>`
    + `<td class="num">${escapeHtml(formatCents(row.netCents, row.currency))}</td>`
    + '</tr>').join('');
  const categorySection = withCategories && Array.isArray(summary.categories) && summary.categories.length
    ? '<h2>分类支出 · Categories</h2><table><thead><tr><th>分类 · Category</th><th>金额 · Amount</th></tr></thead><tbody>'
      + summary.categories.map(row => `<tr><td>${escapeHtml(row.name)}</td><td class="num">${escapeHtml(formatCents(row.amountCents, row.currency))}</td></tr>`).join('')
      + '</tbody></table>'
    : '';
  const body = `<h1>${escapeHtml(summary.label)}</h1>`
    + `<p class="sub">${escapeHtml(kindLabel)} · ${escapeHtml(period.key)}</p>`
    + '<table><thead><tr><th>币种</th><th>Money in</th><th>Money out</th><th>Left over</th></tr></thead>'
    + `<tbody>${currencyRows}</tbody></table>`
    + categorySection
    + (local ? `<footer>此链接由本地开发环境生成，仅本机可达；到期时间 ${escapeHtml(isoOf(timestampOf(expiresAt)))}（UTC）。<br>`
    + 'Generated by the local development environment; reachable on this machine only. Expires at the time above.</footer>' : `<footer>到期时间 · Expires at ${escapeHtml(isoOf(timestampOf(expiresAt)))}（UTC）</footer>`);
  return { status: 200, headers: HTML_HEADERS, body: htmlPage({ title: summary.label, body }) };
}

// 过期/撤销 → 410；不存在 → 404。最小 HTML 说明页（中文 + 英文一行）。
export function renderGoneHtml({ status, reason, local = true }) {
  const messages = {
    expired: ['链接已过期', 'This share link has expired.'],
    revoked: ['链接已被撤销', 'This share link has been revoked.'],
    missing: ['链接不存在', 'This share link does not exist.'],
  };
  const [zh, en] = messages[reason] || messages.missing;
  const body = `<h1>${escapeHtml(zh)}</h1><p class="sub">${escapeHtml(en)}</p>`
    + (local ? '<footer>此链接由本地开发环境生成，仅本机可达。<br>Generated by the local development environment; reachable on this machine only.</footer>' : '');
  return { status, headers: HTML_HEADERS, body: htmlPage({ title: zh, body }) };
}

// ---------- 文件存储（唯一实现；原子写：临时文件 + rename；串行队列防读-改-写竞态） ----------
// 与 localdev.mjs writeJson 同款持久化纪律（localdev 的 createReportShareStore
// 现在薄委托到这里，生产与测试共用这一套）：
//   - 写盘先落同目录临时文件（0600），rename 原子替换——任何时刻读者只会
//     看到旧文件或完整新文件，并发写绝不产生半截 JSON；失败清理临时文件。
//   - list/insert/update/transact 全部走同一 Promise 串行队列：insert 在
//     队列内重新 load 再 push 再落盘，update 在队列内重新 load 再 patch 再
//     落盘，Promise.all 并发创建/撤销不会互相覆盖丢记录。
//   - transact(fn)：fn 在队列内拿到最新记录快照（浅拷贝，改快照不影响盘上
//     数据），返回新列表则原子落盘并返回该列表快照；返回 undefined/null
//     表示只读事务（不落盘，返回当前快照）。fn 抛错则不写盘、错误原样
//     传播，队列继续服务后续任务。「检查活跃上限 + 生成 token + 写入」
//     整体放进一个 transact 即原子，多个并发创建在队列里依次看到前一笔
//     的落盘结果。fn 内不得再调用本 store 的方法（死锁）。
//   - 文件缺失 → 空数组；JSON 损坏 → 抛错拒绝继续（绝不覆盖损坏文件）。
export function createReportShareFileStore(filePath) {
  const readRecords = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`分享存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeRecords = async records => {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      await writeFile(temporary, JSON.stringify(records, null, 2), { mode: 0o600 });
      await rename(temporary, filePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  };
  let queue = Promise.resolve();
  const serialize = task => { queue = queue.then(task, task); return queue; };
  return {
    async list() {
      return serialize(async () => (await readRecords()).map(record => ({ ...record })));
    },
    async insert(record) {
      return serialize(async () => {
        const records = await readRecords();
        if (records.some(item => item.token === record.token)) {
          throw { status: 500, message: '分享令牌生成失败，请重试。' };
        }
        records.push(record);
        await writeRecords(records);
        return record;
      });
    },
    async update(token, patch) {
      return serialize(async () => {
        const records = await readRecords();
        const target = records.find(record => record.token === token);
        if (target) {
          Object.assign(target, patch);
          await writeRecords(records);
        }
        return target || null;
      });
    },
    async transact(fn) {
      return serialize(async () => {
        const records = await readRecords();
        const next = await fn(records.map(record => ({ ...record })));
        if (next === undefined || next === null) return records.map(record => ({ ...record }));
        await writeRecords(next);
        return next.map(record => ({ ...record }));
      });
    },
  };
}

// ---------- API（业务规则；到期判定服务端时钟权威） ----------
export function createReportSharesApi({ store, now = () => Date.now() }) {
  // 记录形状：{ token, userId, period, withCategories, summary, createdAt,
  // expiresAt(=createdAt+7天), revoked:false }。时间戳对外是 ISO 串（与前端
  // report-share.js 的 Date.parse 消费契约一致）；内部比较经 timestampOf
  // 归一为毫秒（兼容夹具回写的毫秒整数）。
  const isActive = (record, at) => !record.revoked && at < timestampOf(record.expiresAt);

  async function createShare(user, body) {
    const payload = validateSharePayload(body);
    const at = now();
    // 「活跃上限 + token 冲突检查 + 写入」放进同一串行事务：fn 在 store 队列
    // 内拿到最新落盘列表，检查与写入之间不可能被其他创建/撤销插入（旧实现
    // list→insert 两个独立 await 之间有竞态：并发 21 个请求可能全部通过
    // 上限检查、21 条全写入）。store.transact 由唯一文件存储实现提供。
    const persisted = await store.transact(records => {
      const activeCount = records.filter(item => item.userId === user.userId && isActive(item, at)).length;
      if (activeCount >= MAX_ACTIVE_SHARES) fail(`每用户最多 ${MAX_ACTIVE_SHARES} 个活跃分享链接，请先撤销不再使用的链接。`);
      const taken = new Set(records.map(item => item.token));
      let token = newShareToken();
      for (let attempt = 0; taken.has(token) && attempt < 10; attempt++) token = newShareToken();
      if (taken.has(token)) throw { status: 500, message: '分享令牌生成失败，请重试。' };
      const created = { token, userId: user.userId, ...payload, createdAt: isoOf(at), expiresAt: isoOf(at + SHARE_TTL_MS), revoked: false };
      return [...records, created];
    });
    const created = persisted[persisted.length - 1];
    return { token: created.token, url: `/r/${created.token}`, expiresAt: created.expiresAt, revoked: false };
  }

  // 本人全部记录（含已撤销/已过期）；绝不返回他人记录。不含 summary。
  // 时间字段统一输出 ISO 串（夹具/旧文件里的毫秒整数经 timestampOf 归一）。
  async function listShares(user) {
    const records = await store.list();
    return {
      shares: records
        .filter(record => record.userId === user.userId)
        .map(record => ({
          token: record.token, period: record.period, withCategories: record.withCategories,
          createdAt: isoOf(timestampOf(record.createdAt)), expiresAt: isoOf(timestampOf(record.expiresAt)), revoked: record.revoked,
        })),
    };
  }

  // 仅 owner 可撤销；他人 token / 不存在 → 404（不泄露存在性）。
  // 重复撤销幂等 200；已过期记录仍可标记撤销（返回同样的 {revoked:true}）。
  async function revokeShare(user, token) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) throw { status: 404, message: '分享链接不存在。' };
    const records = await store.list();
    const record = records.find(item => item.token === token);
    if (!record || record.userId !== user.userId) throw { status: 404, message: '分享链接不存在。' };
    if (!record.revoked) await store.update(token, { revoked: true });
    return { revoked: true };
  }

  // 公开视图（无鉴权语义）：有效 → 200 汇总页；过期/撤销 → 410；不存在 → 404。
  // now 由调用方显式传入（路由层传真实 Date.now()，测试传伪造时钟）。
  async function publicView(token, at = now()) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return renderGoneHtml({ status: 404, reason: 'missing' });
    const records = await store.list();
    const record = records.find(item => item.token === token);
    if (!record) return renderGoneHtml({ status: 404, reason: 'missing' });
    if (record.revoked) return renderGoneHtml({ status: 410, reason: 'revoked' });
    const expiresAt = timestampOf(record.expiresAt);
    if (!Number.isFinite(expiresAt) || at >= expiresAt) return renderGoneHtml({ status: 410, reason: 'expired' });
    return renderShareHtml(record);
  }

  // 公开页日志辅助（B 卡）：按 token 查所有者 userId（不存在/非法 → null）。
  // 只返回 owner id，绝不返回 summary/他人数据；feature 层成功 GET 后据此
  // 记 report-open（actor=null）。
  async function shareOwner(token) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
    const records = await store.list();
    const record = records.find(item => item.token === token);
    return record ? record.userId : null;
  }

  return { createShare, listShares, revokeShare, publicView, shareOwner };
}