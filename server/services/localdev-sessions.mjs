// server/services/localdev-sessions.mjs — localdev 登录会话登记/撤销业务规则。
//
// localdev 专属：每次 localdev 登录（tokenFor）登记一个会话（sid），令牌
// payload 携带 sid；撤销后 verifyToken 判定该 sid 无效 → 受保护接口 401。
// 会话数据是「真实记录的最小事实」：createdAt / lastSeenAt / 中性固定标签。
// 设备识别的诚实性纪律：绝不读取或伪造 User-Agent/设备名——标签是固定的
// 中性文案（NEUTRAL_SESSION_LABEL），「当前设备」由请求令牌自身的 sid 与
// 列表记录匹配得出（服务端权威），客户端可用同一 maskSid 规则复核。
//
// 能力注入：{ store, now, lastSeenGranularityMs }。
//   - store：唯一实现是本模块导出的 createLocaldevSessionFileStore(filePath)
//     （sessions.json 原子写：临时文件 + rename；list/insert/update/transact
//     全部走同一串行队列，读-改-写无竞态）。生产组合根经 localdev.mjs 的
//     createSessionStore() 注入——注意：那不是新建 store，而是返回 localdev.mjs
//     内部 tokenFor/verifyToken 正在使用的同一个实例（同一条串行队列）；
//     若允许两个实例，两条队列互不串行，并发登记/撤销会出现丢更新。
//     transact(fn) 是串行事务原语（与 report-shares store 同协议）：fn 在
//     队列内拿到最新记录快照，返回新列表则原子落盘；返回 undefined/null
//     表示只读事务。fn 内不得再调用本 store 方法（死锁）。
//   - now：() => 毫秒时间戳。核心不藏 Date.now()（与 report-shares 纪律
//     一致）：生产组合根注入真实时钟，测试注入伪造时钟断言节流边界。
//   - lastSeenGranularityMs：lastSeenAt 更新节流窗口（默认 60_000）。
//     verifyToken 每个认证请求都会经过本服务；若每个请求都写盘会造成
//     放大的磁盘写。节流语义在注释钉死：lastSeenAt 的含义是「最近一次
//     通过令牌校验的时间（分钟级粒度）」，不承诺秒级精确——这是如实
//     标注的数据粒度，不是猜测值。
//
// 错误协议与 report-shares/groups service 一致：已知业务失败 throw
// { status, message }（中文文案），由 feature 的 run 翻译成响应描述符；
// 意外异常交给 dispatch 500。
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

// sid：crypto.randomUUID()（36 字符 UUID v4，与 localdev 用户 id 同源同风格）。
// sid（以及旧令牌治理的 legacyId，见下）是「唯一公共撤销 ID」：本身不是凭据
//（凭据是 HMAC 令牌整体；伪造 payload 需要服务端密钥），对认证身份本人完整
// 展示——列表回传完整 id，revoke/revokeOthers 只认这个唯一 ID（第二阶段收敛：
// 截断/掩码样式不得作为唯一键，掩码歧义碰撞不能命中多个或错误的会话；
// 第一阶段「revoke 接受掩码 id」的做法已废弃，接口取舍在 revoke 注释说明）。
export function newSessionId() {
  return randomUUID();
}

// 掩码规则（注释钉死，客户端 dist/hz-ui/pages/settings/security.js 用同一
// 规则把撤销 ID 掩码后用于**展示**与「当前设备」复核）：
//   前 6 位 + '…' + 后 4 位（例如 'a1b2c3…9f4e'）。
// 掩码只用于人读展示，绝不作为撤销/匹配的唯一键。过短/非法输入一律整体
// 掩成 '…'（不回显任何原文片段）。任何响应/日志绝不出现 token 原文。
export function maskSid(sid) {
  const value = String(sid || '');
  if (value.length < 11) return '…';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

// 登录会话的中性固定标签（zh 原文是存储数据的规范值；英文展示由面板的
// 已知标签映射表翻译，见 dist/hz-ui/pages/settings/security.js）。
export const NEUTRAL_SESSION_LABEL = '本地浏览器会话';
// 旧格式令牌（payload 无 sid）认领入册后的标签：如实标注「旧签名」，让用户
// 看得见这是升级前签发的会话（同样绝不伪造设备名）。
export const LEGACY_SESSION_LABEL = '旧签名会话';

// 时间戳归一：存储内 ISO 串（与 report-shares timestampOf 同协议），
// 兼容毫秒整数（测试夹具/手工回写）。非法值 → NaN。
export function timestampOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

const isoOf = milliseconds => new Date(milliseconds).toISOString();

// ---------- 文件存储（唯一实现；与 report-shares 文件存储同款纪律） ----------
//   - 写盘先落同目录临时文件（0600），rename 原子替换；失败清理临时文件。
//   - list/insert/update/transact 全部走同一 Promise 串行队列：
//     insert 在队列内重新 load 再 push 再落盘，update 在队列内重新 load
//     再 patch 再落盘——Promise.all 并发登记/撤销不会互相覆盖丢记录。
//   - 文件缺失 → 空数组；JSON 损坏 → 抛错拒绝继续（绝不覆盖损坏文件）。
//   - 记录形状（扁平数组，两类行并存——同文件同队列，撤销/认领与 cutoff
//     推进在同一临界区内原子完成）：
//       会话行：{ sid, userId, label, createdAt, lastSeenAt, revoked:false }
//               （旧令牌认领行另有 legacy:true 与确定性派生的 sid=legacyId）
//       cutoff 行：{ kind:'cutoff', userId, cutoff }（按用户旧令牌治理门槛，
//               语义见 resolveLegacySession/revokeOthers 注释）。
export function createLocaldevSessionFileStore(filePath) {
  const readRecords = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`会话存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeRecords = async records => {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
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
        if (records.some(item => item.sid === record.sid)) {
          throw { status: 500, message: '会话登记失败，请重试。' };
        }
        records.push(record);
        await writeRecords(records);
        return record;
      });
    },
    async update(sid, patch) {
      return serialize(async () => {
        const records = await readRecords();
        const target = records.find(item => item.sid === sid);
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

// ---------- API（业务规则；撤销/节流/治理判定服务端权威） ----------
export function createLocaldevSessionsApi({ store, now = () => Date.now(), lastSeenGranularityMs = 60_000 }) {
  // 身份形状校验（所有入口统一；未认证形状 → 401）。
  const user_id_ok = userId => typeof userId === 'string' && Boolean(userId);
  // 行分类：会话行（无 kind 或 kind==='session'）与 cutoff 治理行并存于同一
  // 文件/队列——认领与 cutoff 检查、撤销与 cutoff 推进因此能在同一 transact
  // 内原子完成（两个文件/两条队列做不到这一点）。
  const isSessionRow = record => !record.kind || record.kind === 'session';
  const isCutoffRow = record => record.kind === 'cutoff';
  const cutoffOf = (records, userId) => {
    const row = records.find(item => isCutoffRow(item) && item.userId === userId);
    const at = row ? timestampOf(row.cutoff) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  // cutoff 只前进（幂等）：治理事件（撤销其它/登出）推进到事件时刻。
  const withCutoffAdvanced = (records, userId, at) => {
    if (cutoffOf(records, userId) >= at) return records;
    const existing = records.find(item => isCutoffRow(item) && item.userId === userId);
    if (existing) {
      return records.map(item => (isCutoffRow(item) && item.userId === userId ? { ...item, cutoff: isoOf(at) } : item));
    }
    return [...records, { kind: 'cutoff', userId, cutoff: isoOf(at) }];
  };

  // 记录有效性：在册且未撤销。记录缺失（sessions.json 被清/未登记）一律
  // 视为无效——fail closed：令牌声称的会话必须能对上真实登记。
  const isActive = async sid => {
    if (typeof sid !== 'string' || !sid) return false;
    const records = await store.list();
    const record = records.find(item => isSessionRow(item) && item.sid === sid);
    return Boolean(record && !record.revoked);
  };

  // 令牌校验路径专用：单次 transact 内完成「有效性检查 + 节流 lastSeenAt
  // 更新」，避免每个认证请求读两遍文件。返回 boolean。
  const ensureActive = async (sid, at = now()) => {
    if (typeof sid !== 'string' || !sid) return false;
    let active = false;
    await store.transact(records => {
      const record = records.find(item => isSessionRow(item) && item.sid === sid);
      active = Boolean(record && !record.revoked);
      if (!active) return null;
      const last = timestampOf(record.lastSeenAt);
      if (Number.isFinite(last) && at - last < lastSeenGranularityMs) return null;
      return records.map(item => (isSessionRow(item) && item.sid === sid ? { ...item, lastSeenAt: isoOf(at) } : item));
    });
    return active;
  };

  // 登记（tokenFor 每次登录调用一次）。标签只接受中性固定文案，绝不读取
  // 或伪造 UA/设备名。
  const createSession = async ({ userId, label }) => {
    if (typeof userId !== 'string' || !userId) throw { status: 400, message: '登记会话需要 userId。' };
    const at = now();
    const record = {
      sid: newSessionId(),
      userId,
      label: typeof label === 'string' && label ? label : NEUTRAL_SESSION_LABEL,
      createdAt: isoOf(at),
      lastSeenAt: isoOf(at),
      revoked: false,
    };
    await store.insert(record);
    return { ...record };
  };

  // 旧格式令牌治理（verifyToken 路径；legacyId 由 localdev.mjs 用会话密钥对
  // 令牌 payload 确定性派生——同 token 永远同一标识，跨重启稳定）：
  //   - 已登记：撤销 → {active:false}；活跃 → 节流更新 lastSeenAt → {active:true}。
  //   - 未登记（首次使用）：认领入册——从此出现在本人会话列表、可被单独撤销；
  //     幂等（并发首次使用在同一 transact 内只会插入一行）。认领前先过
  //     本人 cutoff 门：iat（令牌签发时间，payload 真实字段）早于 cutoff 的
  //     未认领旧令牌一律拒绝——治理事件（撤销其它/登出）之后，从未出现过的
  //     旧令牌不允许「复活」。createdAt 用 iat（如实记录签发时刻）。
  const resolveLegacySession = async ({ userId, legacyId, issuedAt = 0 }) => {
    if (!user_id_ok(userId) || typeof legacyId !== 'string' || !legacyId) return { active: false };
    let active = false;
    await store.transact(records => {
      const record = records.find(item => isSessionRow(item) && item.sid === legacyId);
      if (record) {
        active = !record.revoked;
        if (!active) return null;
        const at = now();
        const last = timestampOf(record.lastSeenAt);
        if (Number.isFinite(last) && at - last < lastSeenGranularityMs) return null;
        return records.map(item => (isSessionRow(item) && item.sid === legacyId ? { ...item, lastSeenAt: isoOf(at) } : item));
      }
      const cutoff = cutoffOf(records, userId);
      const issued = Number.isFinite(issuedAt) ? issuedAt : 0;
      if (issued < cutoff) return null; // 拒绝认领：早于本人治理门槛的旧令牌
      const at = now();
      active = true;
      return [...records, {
        sid: legacyId,
        userId,
        label: LEGACY_SESSION_LABEL,
        createdAt: isoOf(issued > 0 ? issued : at),
        lastSeenAt: isoOf(at),
        revoked: false,
        legacy: true,
      }];
    });
    return { active };
  };

  // 本人活跃会话（不含已撤销——撤销即失效，不再展示），新的在前。
  const listByUser = async userId => {
    const records = await store.list();
    return records
      .filter(record => isSessionRow(record) && record.userId === userId && !record.revoked)
      .sort((a, b) => timestampOf(b.createdAt) - timestampOf(a.createdAt))
      .map(record => ({ ...record }));
  };

  // 对外视图：唯一公共撤销 ID（完整）+ 时间 + 标签 + 当前设备标注。绝不含
  // token 原文。id 对认证身份本人完整展示是安全的（id 不是凭据；撤销/使用
  // 都要 HMAC 令牌）。current 由请求令牌自身的 sid 匹配得出（服务端权威）；
  // 旧令牌认领后同样带 sid（=legacyId），current 语义一致。
  const publicViewOf = (record, currentSid) => ({
    id: record.sid,
    label: record.label,
    createdAt: isoOf(timestampOf(record.createdAt)),
    lastSeenAt: isoOf(timestampOf(record.lastSeenAt)),
    current: typeof currentSid === 'string' && record.sid === currentSid,
  });

  const currentSidOf = user => (user && typeof user.sid === 'string' && user.sid ? user.sid : null);

  // 列表（feature GET 直接回给客户端的形状）。
  const listForUser = async user => {
    if (!user_id_ok(user?.userId)) throw { status: 401, message: '未认证。' };
    const records = await listByUser(user.userId);
    return { sessions: records.map(record => publicViewOf(record, currentSidOf(user))) };
  };

  // 撤销单个。第二阶段收敛：只认唯一公共撤销 ID 的**精确完整匹配**（列表
  // 回传的 id / 客户端本地保存的 sessionId，二者同值）。第一阶段的「掩码 id
  // 也可撤销」废弃——掩码是展示样式，可能碰撞（同前缀+同尾 4 位），不能作
  // 为唯一键；面板始终持有列表回传的完整 id，无兼容负担（取舍在此注释钉死）。
  // 跨用户 id / 不存在的 id → 404（与 report-shares 撤销同款：统一 404 不区分
  // 「不存在」与「不是你的」，不泄露存在性）。撤销当前会话自身：允许，等价
  // 登出语义；响应带 self:true 如实说明，由客户端提示「需重新登录」。
  const revoke = async (user, id) => {
    if (!user_id_ok(user?.userId)) throw { status: 401, message: '未认证。' };
    const key = String(id || '');
    if (!key) throw { status: 404, message: '会话不存在或已退出。' };
    const records = await store.list();
    const record = records.find(item => isSessionRow(item) && item.userId === user.userId && item.sid === key);
    if (!record) throw { status: 404, message: '会话不存在或已退出。' };
    if (!record.revoked) await store.update(record.sid, { revoked: true });
    return { revoked: true, id: record.sid, self: record.sid === currentSidOf(user) };
  };

  // 批量撤销当前身份除当前会话外的全部活跃会话，并推进本人 cutoff（治理
  // 事件：此后 iat 早于 cutoff 的**未认领**旧令牌一律拒绝——撤销禁止重用）。
  // 调用者保留语义：调用者是新格式 → 保留其 sid；调用者是旧格式 → 其令牌
  // 已在 verifyToken 时认领（sid=legacyId），同样按 sid 排除，不因 cutoff
  // 误伤当前调用者（cutoff 只挡「未认领」令牌，已认领且未被本次撤销的仍活）。
  const revokeOthers = async user => {
    if (!user_id_ok(user?.userId)) throw { status: 401, message: '未认证。' };
    const callerSid = currentSidOf(user);
    const at = now();
    let targets = [];
    await store.transact(records => {
      targets = records.filter(record => isSessionRow(record) && record.userId === user.userId
        && !record.revoked && record.sid !== callerSid);
      let next = records;
      if (targets.length) {
        const targetSids = new Set(targets.map(record => record.sid));
        next = records.map(record => (isSessionRow(record) && targetSids.has(record.sid) ? { ...record, revoked: true } : record));
      }
      // 无目标也推进 cutoff（幂等治理：清场后未认领旧令牌不得复活）。
      return withCutoffAdvanced(next, user.userId, at);
    });
    return { revoked: targets.length, sessions: targets.map(record => record.sid), cutoff: isoOf(at) };
  };

  // 登出撤销（POST /api/localdev/logout 的能力底层，调用前 verifyToken 已把
  // 调用者身份与 sid 备好——旧格式令牌在本次请求中已认领）：撤销调用者当前
  // 凭证 + 推进本人 cutoff（与撤销其它同款治理：未认领旧令牌随后一律拒绝）。
  // 幂等：已撤销的调用者再次登出 → revokedSelf:false，cutoff 不回退。
  const logoutSelf = async user => {
    if (!user_id_ok(user?.userId)) throw { status: 401, message: '未认证。' };
    const callerSid = currentSidOf(user);
    const at = now();
    let revokedSelf = false;
    await store.transact(records => {
      let next = records;
      if (callerSid) {
        const record = records.find(item => isSessionRow(item) && item.sid === callerSid && item.userId === user.userId);
        if (record && !record.revoked) {
          next = records.map(item => (isSessionRow(item) && item.sid === callerSid ? { ...item, revoked: true } : item));
          revokedSelf = true;
        }
      }
      return withCutoffAdvanced(next, user.userId, at);
    });
    return { revokedSelf, cutoff: isoOf(at) };
  };

  return { isActive, ensureActive, resolveLegacySession, createSession, listByUser, listForUser, revoke, revokeOthers, logoutSelf };
}
