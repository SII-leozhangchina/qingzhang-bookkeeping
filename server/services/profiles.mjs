// server/services/profiles.mjs — 本人资料（Settings Profile）业务规则。
//
// localdev 专属（与 report-shares 同款接法）：本地认证用户的显示名/地区/时区，
// 独立 profiles.json 文件存储，绝不写进账本文档（profile 与账本生命周期分离，
// 账本 POST/409 语义不受影响）。
//
// 并发安全（AGENTS.md revision 乐观锁语义）：每用户资料自带独立 revision
// 计数器（首次创建 = 1，之后单调 +1）。PUT 必须携带 expectedRevision：
//   - 服务端记录 revision !== expectedRevision → 409（客户端基于过期快照写入，
//     绝不覆盖他人/他设备的更新）；
//   - 记录不存在时 expectedRevision 必须为 0（旧会话 GET 拿到默认值 + revision
//     0 ——「旧会话兼容」契约），否则同样 409；
//   - 「读取最新记录 → 校验 revision → 写盘」整体在 store.transact 的串行队列
//     内完成，并发 PUT 不可能互相覆盖（与 report-shares 活跃上限同一原子性）。
//
// 用户隔离：所有读写都以调用方 userId 为键，service 层不存在「按 token 读
// 他人记录」的路径；他人记录对本 API 不可见（列表在 store 内部）。
//
// 能力注入：{ store, now }。store 唯一实现是本模块导出的
// createProfileFileStore(filePath)（原子写：临时文件 + rename；list/transact
// 同一串行队列）；生产组合根经 localdev.mjs 的 createProfileStore() 薄委托
// 注入，测试直接用本工厂——生产与测试同一套存储、同一条队列。now 由组合根
// 注入真实时钟（核心不藏 Date.now()，与 dist/scout.js 纪律一致）。
//
// 错误协议与 groups/report-shares service 一致：已知业务失败 throw
// { status, message }（中文文案），由 feature 的 run 翻译成响应描述符；
// 意外异常交给 dispatch 500。

import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

// ---------- 白名单校验（服务端权威，拒绝一切白名单外字段） ----------
const PROFILE_KEYS = ['displayName', 'region', 'timezone', 'expectedRevision'];
const MAX_DISPLAY_NAME = 60;
const MAX_REGION = 32;
const MAX_TIMEZONE = 64;
// 地区白名单（与前端 settings profile 面板的地区 select 完全同一集合；
// '' = 未设置）。前端展示文案经 i18n，服务端只认这些值。
export const REGIONS = ['', 'cn', 'id', 'jp', 'sg', 'other'];
// 时区白名单（IANA 主时区子集 + UTC；'' = 未设置）。
export const TIMEZONES = ['', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Jakarta', 'Asia/Singapore', 'UTC'];

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = (status, message) => { throw { status, message }; };
const conflict = () => fail(409, '资料已被其他会话更新，请刷新后重试。');

export function validateProfilePayload(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!PROFILE_KEYS.includes(key)) fail(400, '资料包含不支持的字段。');
  }
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    fail(400, 'expectedRevision 需为非负整数（乐观锁版本号）。');
  }
  // displayName：去除首尾空白后 1..60 字符（不再二次 trim 存储——客户端提交
  // 的即最终值；服务端只校验 trimmed 非空，防止「全空白」名字落库）。
  if (typeof body.displayName !== 'string' || body.displayName.trim().length === 0 || body.displayName.length > MAX_DISPLAY_NAME) {
    fail(400, `显示名需为 1 至 ${MAX_DISPLAY_NAME} 个字符。`);
  }
  if (!REGIONS.includes(body.region)) fail(400, '地区不在支持列表内。');
  if (!TIMEZONES.includes(body.timezone)) fail(400, '时区不在支持列表内。');
  return { displayName: body.displayName, region: body.region, timezone: body.timezone, expectedRevision: body.expectedRevision };
}

// 时间戳归一：对外 ISO 串（与 report-shares 契约一致）；兼容毫秒整数回写。
export function timestampOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}
const isoOf = milliseconds => new Date(milliseconds).toISOString();

// 旧会话兼容默认值：无 profile 记录时以登录身份推导（绝不报错）。
export function defaultsFor(user) {
  const name = String(user?.name || user?.email || '').trim();
  return { displayName: name.slice(0, MAX_DISPLAY_NAME), region: '', timezone: '' };
}

// ---------- API（业务规则；并发判定在 transact 临界区内） ----------
export function createProfilesApi({ store, now = () => Date.now() }) {
  const publicView = record => ({
    displayName: record.displayName,
    region: record.region,
    timezone: record.timezone,
    revision: record.revision,
    updatedAt: isoOf(timestampOf(record.updatedAt)),
  });

  async function getProfile(user) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const records = await store.list();
    const record = records.find(item => item.userId === user.userId);
    if (!record) {
      // 旧会话兼容：无记录 → 登录身份默认值 + revision 0（PUT expectedRevision:0
      // 即首次创建）。
      return { profile: defaultsFor(user), revision: 0, updatedAt: null, hasRecord: false };
    }
    return { profile: { displayName: record.displayName, region: record.region, timezone: record.timezone }, revision: record.revision, updatedAt: isoOf(timestampOf(record.updatedAt)), hasRecord: true };
  }

  async function updateProfile(user, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateProfilePayload(body);
    const at = now();
    // 「读取最新记录 → revision 校验 → 写盘」整体在串行事务内：并发 PUT 依次
    // 看到前一笔的落盘结果，后到者按过期 revision 被拒（409），绝不丢更新。
    const persisted = await store.transact(records => {
      const target = records.find(item => item.userId === user.userId);
      if (!target) {
        if (payload.expectedRevision !== 0) conflict();
        const created = {
          userId: user.userId,
          displayName: payload.displayName,
          region: payload.region,
          timezone: payload.timezone,
          revision: 1,
          createdAt: isoOf(at),
          updatedAt: isoOf(at),
        };
        return [...records, created];
      }
      if (Number(target.revision) !== payload.expectedRevision) conflict();
      const next = {
        ...target,
        displayName: payload.displayName,
        region: payload.region,
        timezone: payload.timezone,
        revision: Number(target.revision) + 1,
        updatedAt: isoOf(at),
      };
      return records.map(item => (item.userId === user.userId ? next : item));
    });
    const saved = persisted.find(item => item.userId === user.userId);
    return publicView(saved);
  }

  return { getProfile, updateProfile };
}

// ---------- 文件存储（唯一实现；原子写：临时文件 + rename；串行队列防读-改-写竞态） ----------
// 与 server/services/report-shares.mjs 的 createReportShareFileStore 同一纪律
// （localdev 的 createProfileStore 薄委托到这里，生产与测试共用这一套）：
//   - 写盘先落同目录临时文件（0600），rename 原子替换；失败清理临时文件。
//   - list/transact 走同一 Promise 串行队列；transact(fn) 在队列内拿到最新
//     记录快照（浅拷贝），返回新列表则原子落盘并返回该列表快照；fn 抛错则
//     不写盘、错误原样传播。fn 内不得再调用本 store 方法（死锁）。
//   - 文件缺失 → 空数组；JSON 损坏 → 抛错拒绝继续（绝不覆盖损坏文件）。
export function createProfileFileStore(filePath) {
  const readRecords = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`资料存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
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
