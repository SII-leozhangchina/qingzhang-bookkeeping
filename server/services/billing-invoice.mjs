// server/services/billing-invoice.mjs — 个人发票信息（Settings 计费面板）业务规则。
//
// localdev 专属（与 profiles/report-shares 同款接法）：可编辑的个人发票名称与
// 邮箱，独立 billing-invoice-settings.json 文件存储，仅保存在本机、按账号隔离
//（per-user 记录）——服务端没有任何把这两个字段发往云端/第三方/外部服务的
// 代码路径（本模块只有 readFile/writeFile 到注入的数据目录路径；HTTP 集成
// 测试钉死端点契约）。绝不写进账本文档，绝不触碰支付凭据（无卡号/有效期/CVV
// 字段——白名单只有 invoiceName/email/expectedRevision）。
//
// 并发安全（AGENTS.md revision 乐观锁语义）：per-user revision 计数器
//（首次创建 = 1；GET 无记录时返回 revision 0 的「旧会话兼容」默认值，
// PUT expectedRevision:0 即首次创建）。PUT 必须携带 expectedRevision：
// 不匹配 → 409；「读取 → 校验 → 写盘」整体在 store.transact 串行队列内，
// 并发 PUT 不可能互相覆盖。
//
// 能力注入：{ store, now }。store 唯一实现是本模块导出的
// createBillingInvoiceFileStore(filePath)（原子写：临时文件 + rename；
// list/transact 同一串行队列）；组合根（server.mjs）直接以数据目录路径构造，
// 测试直接用本工厂——生产与测试同一套存储、同一条队列。
//
// 错误协议与 profiles service 一致：已知业务失败 throw { status, message }
//（中文文案），由 feature 的 run 翻译成响应描述符；意外异常交给 dispatch 500。

import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

const INVOICE_NAME_MAX = 80;
const EMAIL_MAX = 254;
// 与 server/services/groups.mjs / dist/hz-ui/pages/settings/family.js 同款邮箱规则。
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INVOICE_KEYS = ['invoiceName', 'email', 'expectedRevision'];
const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = (status, message) => { throw { status, message }; };
const conflict = () => fail(409, '发票信息已被其他会话更新，请刷新后重试。');

export function validateInvoicePayload(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!INVOICE_KEYS.includes(key)) fail(400, '发票信息包含不支持的字段。');
  }
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    fail(400, 'expectedRevision 需为非负整数（乐观锁版本号）。');
  }
  // 文本字段严格是 string：true/数字/对象/数组一律 400。
  if (typeof body.invoiceName !== 'string') fail(400, '发票名称需为文本。');
  const invoiceName = body.invoiceName.trim();
  if (!invoiceName || invoiceName.length > INVOICE_NAME_MAX) {
    fail(400, `发票名称需为 1 至 ${INVOICE_NAME_MAX} 个字符。`);
  }
  if (typeof body.email !== 'string') fail(400, '邮箱需为文本（或留空）。');
  const email = body.email.trim();
  if (email.length > EMAIL_MAX || (email && !EMAIL_PATTERN.test(email))) {
    fail(400, '请输入有效的邮箱地址（或留空）。');
  }
  return { invoiceName, email, expectedRevision: body.expectedRevision };
}

// ---------- API（业务规则；并发判定在 transact 临界区内） ----------
export function createBillingInvoiceApi({ store, now = () => Date.now() }) {
  const isoOf = value => {
    const parsed = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(value ?? '');
  };

  async function getInvoiceSettings(user) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const records = await store.list();
    const record = records.find(item => item.userId === user.userId);
    if (!record) {
      // 旧会话兼容：无记录 → 空默认值 + revision 0（PUT expectedRevision:0 即首次创建）。
      return { invoiceName: '', email: '', revision: 0, updatedAt: null, hasRecord: false };
    }
    return {
      invoiceName: record.invoiceName,
      email: record.email,
      revision: record.revision,
      updatedAt: isoOf(record.updatedAt),
      hasRecord: true,
    };
  }

  async function updateInvoiceSettings(user, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateInvoicePayload(body);
    const at = isoOf(now());
    const persisted = await store.transact(records => {
      const index = records.findIndex(item => item.userId === user.userId);
      if (index < 0) {
        if (payload.expectedRevision !== 0) conflict();
        const created = {
          userId: user.userId,
          invoiceName: payload.invoiceName,
          email: payload.email,
          revision: 1,
          createdAt: at,
          updatedAt: at,
        };
        return [...records, created];
      }
      const target = records[index];
      if (Number(target.revision) !== payload.expectedRevision) conflict();
      const next = {
        ...target,
        invoiceName: payload.invoiceName,
        email: payload.email,
        revision: Number(target.revision) + 1,
        updatedAt: at,
      };
      const copy = [...records];
      copy[index] = next;
      return copy;
    });
    const saved = persisted.find(item => item.userId === user.userId);
    return {
      invoiceName: saved.invoiceName,
      email: saved.email,
      revision: saved.revision,
      updatedAt: isoOf(saved.updatedAt),
      hasRecord: true,
    };
  }

  return { getInvoiceSettings, updateInvoiceSettings };
}

// ---------- 文件存储（唯一实现；原子写：临时文件 + rename；串行队列防读-改-写竞态） ----------
// 与 server/services/profiles.mjs 的 createProfileFileStore 同一纪律（仓库现有
// 恢复策略）：写盘先落同目录临时文件（0600），rename 原子替换，失败清理临时
// 文件；list/transact 走同一 Promise 串行队列；fn 抛错则不写盘、错误原样传播；
// 文件缺失 → 空数组；JSON 损坏 → 抛错拒绝继续（绝不覆盖损坏文件——坏文件
// 原样保留，可删除/修复后重新初始化）。
export function createBillingInvoiceFileStore(filePath) {
  const readRecords = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`发票信息存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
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

export const BILLING_INVOICE_LIMITS = Object.freeze({ INVOICE_NAME_MAX, EMAIL_MAX });
