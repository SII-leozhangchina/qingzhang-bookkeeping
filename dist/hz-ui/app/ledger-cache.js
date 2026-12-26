// =========================================================
// app/ledger-cache.js — 云端个人账本的设备端加密缓存（IndexedDB + AES-GCM）
//
// 设计要点：
//  - 仅服务「已登录云端个人账本 + 该用户在本机显式开启设备缓存」的组合；
//    组织/共享账本与 localdev/local 一律不写持久缓存（isEligible 把关）。
//    开关按用户命名空间存本机 localStorage（qzcoffer-ledger-cache:<userId>），
//    账号之间互不继承；未登录/新用户默认关闭。
//  - 解密密钥只存在于内存：由服务端 GET /api/ledger/cache-key 按已认证
//    会话下发（base64url 32 字节），绝不写 IndexedDB/localStorage；刷新
//    页面后重新在线获取。服务端未配置密钥材料时返回 {available:false}，
//    本模块安全降级为「无持久缓存」，不报错不阻断。
//  - 落盘条目 = {id, userId, scope:'personal', sessionId, keyVersion,
//    protocolVersion, revision, iv, ciphertext, storedAt}。iv/ciphertext
//    以原生二进制（Uint8Array，结构化克隆）存储。绑定字段任一与当前身份
//    不符 → 视为失效，走完整快照。
//  - AES-GCM additionalData = 绑定元数据 + revision 的规范化 JSON：外层
//    revision/会话/密钥版本被一并认证，陈旧密文配新版本号必然认证失败。
//    解密后再比对存储元数据与当前绑定；任一不符 → 清除坏条目回退完整快照。
//  - 命中路径只解密一次：启动先读元数据（不解密）→ 服务端 ifRevision
//    matched:true 确认 → 一次解密取快照。中途条目被清/损坏 → 调用方自动
//    重新完整 GET（不抛错）；401 才触发锁定与清缓存。
//  - 写入只发生在服务端确认 revision 之后；revision 比较与写入在同一个
//    IndexedDB readwrite 事务内完成（多标签迟到写入不会把新版本回退成旧
//    版本）；事务提交前再核会话/账号/开关，已变则中止丢弃。
//  - 多标签协调：BroadcastChannel（缺席时回落 localStorage storage 事件）
//    广播 关开关/注销；收到广播的标签立即弃用内存密钥并按用户清除落盘
//    条目，绝不再用旧缓存。
//  - 旧明文 localStorage 镜像治理：云端成功读取（服务端 revision 确认）
//    后清除整本镜像键；`:unsynced` 未同步草稿与 `:recovery` 恢复副本
//    绝不删除（它们可能是用户唯一数据）。本地/localdev 镜像原样保留。
//
// §7 零相对依赖：不 import 兄弟模块；环境经参数注入（测试传合成替身，
// 生产传浏览器原生 indexedDB/crypto/BroadcastChannel）。
// =========================================================

export const CACHE_PROTOCOL_VERSION = 1;
export const CACHE_SETTINGS_PREFIX = 'qzcoffer-ledger-cache:';
export const LEGACY_CACHE_SETTINGS_KEY = 'qzcoffer-ledger-cache';
export const CACHE_DB_NAME = 'qzcoffer-ledger-cache';
export const CACHE_STORE_NAME = 'entries';
const CACHE_CHANNEL = 'qzcoffer-ledger-cache';
const CACHE_EVENT_KEY = 'qzcoffer-ledger-cache-event';
const LEDGER_BASE_KEY = 'qingzhang-ledger-v1';
const IV_BYTES = 12;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- 设备开关（按用户命名空间；默认关闭；不随账本上云） ----------
// readUserId() 提供当前登录用户；无用户时开关恒为关（读写都不落键）。
export function createCachePreference({ localStorage: ls, readUserId, broadcast } = {}) {
  const storage = ls || (globalThis.localStorage ?? null);
  // 旧全局开关安全废弃：它不携带用户归属，绝不能当作任何用户的开启依据。
  try { storage?.removeItem(LEGACY_CACHE_SETTINGS_KEY); } catch { /* 清除失败不影响读取 */ }
  const userIdOf = readUserId || (() => null);
  const keyOf = userId => `${CACHE_SETTINGS_PREFIX}${userId}`;
  const readStored = userId => {
    if (!userId) return false;
    try { return storage?.getItem(keyOf(userId)) === '1'; } catch { return false; }
  };
  const listeners = new Set();
  const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch { /* 监听器异常不影响开关 */ } } };
  return {
    isEnabled() { return readStored(userIdOf()); },
    // 写开关：on→'1'；off→移除该用户键并广播（其他标签立即停用并清缓存）。
    setEnabled(value) {
      const userId = userIdOf();
      if (!userId) return false;
      const next = Boolean(value);
      try {
        if (next) storage?.setItem(keyOf(userId), '1');
        else storage?.removeItem(keyOf(userId));
      } catch { /* 存储失败保持原状 */ }
      emit();
      if (!next) broadcast?.({ type: 'disabled', userId });
      return next;
    },
    // storage 事件同步入口（per-user 键变化只影响对应用户，读时即新鲜）。
    syncFromStorage() { emit(); return this.isEnabled(); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// ---------- 多标签广播（BroadcastChannel 优先，storage 事件兜底） ----------
export function createCacheChannel({ BroadcastChannelImpl, localStorage: ls, addEventListener, removeEventListener } = {}) {
  const listeners = new Set();
  const deliver = message => {
    if (!message || typeof message.type !== 'string') return;
    for (const fn of [...listeners]) { try { fn(message); } catch { /* 单个监听器异常不阻断广播 */ } }
  };
  const BC = BroadcastChannelImpl !== undefined ? BroadcastChannelImpl : (globalThis.BroadcastChannel ?? null);
  let channel = null;
  let storageHandler = null;
  if (BC) {
    try {
      channel = new BC(CACHE_CHANNEL);
      channel.onmessage = event => deliver(event.data);
    } catch { channel = null; }
  }
  if (!channel && addEventListener && ls) {
    // storage 事件兜底：消息带单调 id，重复事件去重。
    let lastId = '';
    storageHandler = event => {
      if (event.key !== CACHE_EVENT_KEY || !event.newValue) return;
      try {
        const message = JSON.parse(event.newValue);
        if (!message?.id || message.id === lastId) return;
        lastId = message.id;
        deliver(message);
      } catch { /* 坏消息忽略 */ }
    };
    addEventListener('storage', storageHandler);
  }
  return {
    post(message) {
      if (!message || typeof message.type !== 'string') return;
      if (channel) { try { channel.postMessage(message); return; } catch { /* 通道失效走 storage 兜底 */ } }
      try { ls?.setItem(CACHE_EVENT_KEY, JSON.stringify({ ...message, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` })); } catch { /* 广播失败不影响本标签 */ }
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    close() {
      try { channel?.close(); } catch { /* 已关闭 */ }
      if (storageHandler && removeEventListener) removeEventListener('storage', storageHandler);
      listeners.clear();
    },
  };
}

// ---------- 云端个人账本资格门 ----------
// flags = store.getSyncFlags() 形状：{ syncMode, localDevMode, authRequired,
// authActive, currentUserId }。localdev 与 local、组织/共享上下文一律不合格。
export function isEligible(flags) {
  return Boolean(flags && flags.syncMode === 'cloud' && !flags.localDevMode
    && flags.authRequired && flags.authActive && flags.currentUserId);
}

// ---------- IndexedDB 适配（原生 API 包成 Promise；测试传合成替身） ----------
function wrapRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || Error('IndexedDB request failed'));
  });
}
function openDatabase(indexedDBImpl) {
  return new Promise((resolve, reject) => {
    let request;
    try { request = indexedDBImpl.open(CACHE_DB_NAME, 1); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || Error('IndexedDB open failed'));
    request.onblocked = () => reject(Error('IndexedDB open blocked'));
  });
}
function createIdbAdapter(indexedDBImpl) {
  let dbPromise = null;
  const db = () => (dbPromise ||= openDatabase(indexedDBImpl));
  return {
    async get(id) {
      const database = await db();
      return wrapRequest(database.transaction(CACHE_STORE_NAME, 'readonly').objectStore(CACHE_STORE_NAME).get(id));
    },
    async put(record) {
      const database = await db();
      await wrapRequest(database.transaction(CACHE_STORE_NAME, 'readwrite').objectStore(CACHE_STORE_NAME).put(record));
    },
    // 原子条件写：同一 readwrite 事务内 读旧条目 → 比较 revision → 只在
    // 更新时写入。beforeCommit 在事务提交前调用，返回 false → abort（迟到
    // 写入/会话已变时丢弃，绝不落盘）。
    async putIfNewer(record, beforeCommit) {
      const database = await db();
      return new Promise((resolve, reject) => {
        let transaction;
        try { transaction = database.transaction(CACHE_STORE_NAME, 'readwrite'); } catch (error) { reject(error); return; }
        const store = transaction.objectStore(CACHE_STORE_NAME);
        let written = false;
        let aborted = false;
        const getRequest = store.get(record.id);
        getRequest.onsuccess = () => {
          const existing = getRequest.result;
          if (existing && existing.userId === record.userId && existing.sessionId === record.sessionId
            && existing.keyVersion === record.keyVersion && existing.protocolVersion === record.protocolVersion
            && Number.isSafeInteger(existing.revision) && existing.revision >= record.revision) return;
          if (beforeCommit && beforeCommit() === false) { aborted = true; try { transaction.abort(); } catch { /* 已结束 */ } return; }
          store.put(record);
          written = true;
        };
        transaction.oncomplete = () => resolve(written);
        transaction.onabort = () => { if (aborted) resolve(false); else reject(transaction.error || Error('IndexedDB transaction aborted')); };
        transaction.onerror = () => { /* onabort/oncomplete 统一收尾 */ };
      });
    },
    async delete(id) {
      const database = await db();
      await wrapRequest(database.transaction(CACHE_STORE_NAME, 'readwrite').objectStore(CACHE_STORE_NAME).delete(id));
    },
    async clear() {
      const database = await db();
      await wrapRequest(database.transaction(CACHE_STORE_NAME, 'readwrite').objectStore(CACHE_STORE_NAME).clear());
    },
    close() { try { dbPromise?.then(database => database.close()).catch(() => {}); } catch { /* 未打开 */ } dbPromise = null; },
  };
}

// ---------- base64url（仅服务端下发的密钥材料用；密文走原生二进制） ----------
function base64urlToBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(text + '='.repeat((4 - text.length % 4) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const entryId = userId => `personal:${userId}`;
const bindingMatches = (record, binding) => Boolean(record && binding
  && record.protocolVersion === CACHE_PROTOCOL_VERSION
  && record.scope === 'personal' && binding.scope === 'personal'
  && record.userId === binding.userId
  && record.sessionId === binding.sessionId
  && record.keyVersion === binding.keyVersion
  && Number.isSafeInteger(record.revision) && record.revision >= 0);
// AAD：绑定元数据 + revision 的规范化 JSON（字段序固定）。加密与解密使用
// 同一构造，外层任何字段被篡改都会导致 GCM 认证失败。
function additionalDataOf({ userId, sessionId, keyVersion, revision }) {
  return enc.encode(JSON.stringify({
    userId, scope: 'personal', sessionId, keyVersion,
    protocolVersion: CACHE_PROTOCOL_VERSION, revision,
  }));
}

// ---------- 缓存实例 ----------
// env：{ indexedDB, cryptoImpl, fetchImpl, authHeaders, readFlags, readUserId,
//        preference, channel, localStorage, now }。缺省取浏览器原生实现；
// indexedDB 缺席 → 模块整体禁用（getStatus().supported=false），不抛错。
export function createLedgerCache(env = {}) {
  const indexedDBImpl = env.indexedDB !== undefined ? env.indexedDB : (globalThis.indexedDB ?? null);
  const cryptoImpl = env.cryptoImpl || globalThis.crypto || null;
  const doFetch = env.fetchImpl || ((...args) => fetch(...args));
  const authHeaders = env.authHeaders || (async () => ({}));
  const readFlags = env.readFlags || (() => ({}));
  const readUserId = env.readUserId || (() => readFlags().currentUserId || null);
  const channel = env.channel || null;
  const ls = env.localStorage || globalThis.localStorage || null;
  const now = env.now || (() => Date.now());
  const preference = env.preference || createCachePreference({ localStorage: ls, readUserId, broadcast: message => channel?.post(message) });
  const adapter = env.adapter || (indexedDBImpl && cryptoImpl?.subtle ? createIdbAdapter(indexedDBImpl) : null);

  // 内存密钥态：{ userId, scope:'personal', sessionId, keyVersion, key }。
  let memory = null;
  let keyFetch = null;       // 在途 GET /api/ledger/cache-key（并发去重）
  let epoch = 0;             // 失效计数：注销/切换/关开关递增
  let lastKeyFailure = '';   // unavailable | unauthorized | network | invalid（诊断用）
  let writeQueue = Promise.resolve();

  const supported = Boolean(adapter && cryptoImpl?.subtle && cryptoImpl.getRandomValues);
  const eligibleNow = () => supported && preference.isEnabled() && isEligible(readFlags());

  function invalidateMemory() { memory = null; epoch += 1; }

  // 广播消费：其他标签关开关/注销 → 本标签立即弃用旧缓存。
  const unsubscribeChannel = channel?.subscribe(message => {
    if (message.type === 'disabled') {
      invalidateMemory();
      if (adapter && message.userId) writeQueue = writeQueue.then(() => adapter.delete(entryId(message.userId))).catch(() => {});
      return;
    }
    if (message.type === 'signout') {
      invalidateMemory();
      if (adapter) {
        writeQueue = writeQueue.then(async () => {
          if (message.userId) await adapter.delete(entryId(message.userId)).catch(() => {});
          else await adapter.clear().catch(() => {});
        }).catch(() => {});
      }
    }
  });

  // 本标签开关变化：关闭 → 立即清除该用户设备缓存；开启 → 旧内存绑定作废。
  const unsubscribePreference = preference.subscribe(() => {
    invalidateMemory();
    if (!preference.isEnabled() && adapter) {
      const userId = readUserId();
      if (userId) writeQueue = writeQueue.then(() => adapter.delete(entryId(userId))).catch(() => {});
    }
  });

  async function fetchKeyMaterial(userId) {
    const response = await doFetch('/api/ledger/cache-key', { cache: 'no-store', headers: await authHeaders() });
    if (response.status === 401) { lastKeyFailure = 'unauthorized'; return null; }
    if (!response.ok) { lastKeyFailure = 'network'; return null; }
    const data = await response.json();
    if (!data || data.available !== true) { lastKeyFailure = 'unavailable'; return null; }
    if (!Number.isSafeInteger(data.keyVersion) || data.keyVersion < 1 || typeof data.key !== 'string' || typeof data.sessionId !== 'string' || !data.sessionId) {
      lastKeyFailure = 'invalid'; return null;
    }
    let raw;
    try { raw = base64urlToBytes(data.key); } catch { lastKeyFailure = 'invalid'; return null; }
    if (raw.length !== 32) { lastKeyFailure = 'invalid'; return null; }
    const key = await cryptoImpl.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    lastKeyFailure = '';
    return { userId, scope: 'personal', sessionId: data.sessionId, keyVersion: data.keyVersion, key };
  }

  // 在线取钥（并发去重；任何失败 → null，安全降级不抛错）。
  function ensureKey() {
    if (!eligibleNow()) return Promise.resolve(null);
    const userId = readUserId();
    if (!userId) return Promise.resolve(null);
    if (memory && memory.userId === userId) return Promise.resolve(memory);
    if (keyFetch) return keyFetch;
    const startedEpoch = epoch;
    keyFetch = (async () => {
      try {
        const material = await fetchKeyMaterial(userId);
        // 迟到防护：等待期间注销/切换/关开关 → 丢弃。
        if (!material || epoch !== startedEpoch || !eligibleNow() || readUserId() !== userId) return null;
        memory = material;
        return memory;
      } catch {
        lastKeyFailure = 'network';
        return null;
      } finally {
        keyFetch = null;
      }
    })();
    return keyFetch;
  }

  const currentBinding = () => memory ? { userId: memory.userId, scope: 'personal', sessionId: memory.sessionId, keyVersion: memory.keyVersion, protocolVersion: CACHE_PROTOCOL_VERSION } : null;

  // 启动读取：只读元数据（不解密）。返回 {revision, binding} 或 null；
  // 调用方据此发 ifRevision 条件请求，命中后才调用 decryptConfirmed。
  async function loadForBootstrap() {
    try {
      if (!eligibleNow()) return null;
      const material = await ensureKey();
      if (!material) return null;
      const binding = currentBinding();
      const record = await adapter.get(entryId(material.userId));
      if (!record) return null;
      if (!bindingMatches(record, binding)) {
        // 身份/会话/密钥版本/协议版本不符：失效。只清除当前用户自己的
        // 条目（他人条目由注销广播/切换清理治理，绝不读他人数据）。
        if (record.userId === material.userId) await adapter.delete(record.id).catch(() => {});
        return null;
      }
      return { revision: record.revision, binding };
    } catch { return null; }
  }

  // 条件请求 matched:true 确认后调用：一次解密取快照。条目被清/损坏
  // （GCM 认证失败、JSON 坏、revision 不符）→ 清除坏条目并返回 null，
  // 调用方自动重新完整 GET；本函数不抛错。
  async function decryptConfirmed(expectedRevision) {
    try {
      if (!eligibleNow() || !memory || !Number.isSafeInteger(expectedRevision)) return null;
      const binding = currentBinding();
      const record = await adapter.get(entryId(memory.userId));
      if (!record) return null;
      if (!bindingMatches(record, binding) || record.revision !== expectedRevision) {
        if (record.userId === binding.userId) await adapter.delete(record.id).catch(() => {});
        return null;
      }
      const iv = record.iv instanceof Uint8Array ? record.iv : new Uint8Array(record.iv);
      const ciphertext = record.ciphertext instanceof Uint8Array ? record.ciphertext : new Uint8Array(record.ciphertext);
      const plaintext = await cryptoImpl.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: additionalDataOf(record) }, memory.key, ciphertext);
      const snapshot = JSON.parse(dec.decode(plaintext));
      if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.transactions)) throw Error('bad snapshot');
      return { snapshot, revision: record.revision, binding };
    } catch {
      // GCM 认证失败 / JSON 损坏 / 密钥轮换后的旧密文：静默清除当前用户条目。
      try { if (memory) await adapter.delete(entryId(memory.userId)); } catch { /* 清除失败不阻断 */ }
      return null;
    }
  }

  // 保存成功后写入：只写服务端确认的 revision。先在线取钥（刷新后内存
  // 无钥时写入路径同样可用），加密在事务外完成，revision 比较与写入在
  // 同一 readwrite 事务内原子执行；事务提交前复核会话/账号/开关，已变则
  // 中止丢弃。写入按队列串行。
  function writeConfirmed({ snapshot, revision }) {
    if (!eligibleNow() || !Number.isSafeInteger(revision) || revision < 0) return Promise.resolve(false);
    const startedEpoch = epoch;
    const payload = JSON.stringify(snapshot);
    writeQueue = writeQueue.then(async () => {
      const material = await ensureKey();
      if (!material || epoch !== startedEpoch || !eligibleNow() || readUserId() !== material.userId || memory !== material) return false;
      const userId = material.userId;
      const record = {
        id: entryId(userId), userId, scope: 'personal',
        sessionId: material.sessionId, keyVersion: material.keyVersion,
        protocolVersion: CACHE_PROTOCOL_VERSION, revision,
      };
      const iv = cryptoImpl.getRandomValues(new Uint8Array(IV_BYTES));
      const ciphertext = await cryptoImpl.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: additionalDataOf(record) }, material.key, enc.encode(payload));
      record.iv = iv;
      record.ciphertext = new Uint8Array(ciphertext);
      record.storedAt = now();
      return adapter.putIfNewer(record, () => epoch === startedEpoch && eligibleNow() && readUserId() === userId && memory === material);
    }).catch(() => false);
    return writeQueue;
  }

  // 云端成功读取（服务端 revision 确认）后把权威快照落入加密缓存，
  // 下次启动即可条件读取。失败静默。
  function cacheServerSnapshot({ snapshot, revision }) {
    return writeConfirmed({ snapshot, revision });
  }

  // 注销/会话撤销：清本用户条目 + 广播其他标签。
  function handleSignOut(userId) {
    const target = userId || memory?.userId || readUserId() || null;
    invalidateMemory();
    const done = adapter
      ? (writeQueue = writeQueue.then(() => target ? adapter.delete(entryId(target)) : adapter.clear()).catch(() => {}))
      : Promise.resolve();
    channel?.post({ type: 'signout', userId: target });
    return done;
  }

  // 切换账号：清除全部条目（任何旧账号的缓存都不得留给新账号）。
  function clearAll() {
    invalidateMemory();
    const done = adapter ? (writeQueue = writeQueue.then(() => adapter.clear()).catch(() => {})) : Promise.resolve();
    channel?.post({ type: 'signout', userId: null });
    return done;
  }

  // 401/会话失效：锁定并清缓存（本标签 + 广播）。
  function handleAuthFailure() {
    return handleSignOut(readUserId() || memory?.userId || null);
  }

  // 旧明文镜像治理（仅 cloud）：服务端确认读取后清除整本镜像键。
  // `:unsynced`（未同步草稿）与 `:recovery`（恢复副本）绝不删除；
  // 本地模式/localdev 不调用本函数（其镜像仍是合法本地数据）。
  function purgePlaintextMirror(userId) {
    if (!ls || !userId) return;
    try { ls.removeItem(`${LEDGER_BASE_KEY}:user:${userId}`); } catch { /* 清除失败不阻断 */ }
  }

  function getStatus() {
    return {
      supported, enabled: preference.isEnabled(), eligible: eligibleNow(),
      hasMemoryKey: Boolean(memory), lastKeyFailure,
      binding: currentBinding(),
    };
  }

  return {
    getStatus,
    ensureKey,
    loadForBootstrap,
    decryptConfirmed,
    writeConfirmed,
    cacheServerSnapshot,
    handleSignOut,
    handleAuthFailure,
    clearAll,
    purgePlaintextMirror,
    flush: () => writeQueue,
    dispose() {
      unsubscribeChannel?.();
      unsubscribePreference?.();
      invalidateMemory();
      adapter?.close?.();
    },
  };
}