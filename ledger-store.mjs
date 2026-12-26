// LedgerStore: the single server-side abstraction for reading and writing a
// user's complete ledger document. Two adapters:
//   - createFileLedgerStore: local development, data/users/<id>/ledger.json
//   - createSupabaseLedgerStore: production, ledger_documents table (JSONB)
// Both expose the same contract:
//   read(userId) → { payload, revision } | null
//   readRevision(userId) → revision integer | null — revision-only read for the
//     conditional GET (?ifRevision=N). Supabase selects revision alone so the
//     payload never leaves the database. The file adapter reuses readCurrent
//     (same corruption/sidecar/legacy compatibility rules, no second parse
//     chain): local disk reads have no network transfer cost, so reading the
//     payload locally is an accepted trade-off — it is simply never returned.
//     Corruption/IO failures throw exactly like read (loud 500, never "empty").
//   create(userId, payload) → revision (fails if a document already exists)
//   save(userId, payload, expectedRevision) → new revision (409-style error on mismatch)

import { supabaseServiceHeaders } from './server-auth.mjs';
import * as fs from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { decodeLedgerDocument, encodeLedgerDocument, LEDGER_DOCUMENT_FORMAT } from './server/storage/ledger-document.mjs';

// Share the queue across adapter instances for the same local file. The local
// adapter supports one server process per data directory (not a shared volume).
const fileWrites = new Map();

export class LedgerConflictError extends Error {
  constructor(message, currentRevision) {
    super(message);
    this.status = 409;
    this.currentRevision = currentRevision;
  }
}

export function createFileLedgerStore({ directory, fileSystem = fs }) {
  const { readFile, open, mkdir, rename, unlink } = fileSystem;
  const fileFor = userId => resolve(directory, 'users', userId, 'ledger.json');
  const revisionFor = userId => resolve(directory, 'users', userId, 'revision.txt');
  const exclusive = (userId, operation) => {
    const key = fileFor(userId);
    const previous = fileWrites.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(operation);
    const settled = run.then(
      () => { if (fileWrites.get(key) === settled) fileWrites.delete(key); },
      () => { if (fileWrites.get(key) === settled) fileWrites.delete(key); },
    );
    fileWrites.set(key, settled);
    return run;
  };

  const readCurrent = async userId => {
    let raw;
    try { raw = await readFile(fileFor(userId), 'utf8'); }
    catch (error) {
      if (error?.code === 'ENOENT') {
        try { await fileSystem.stat(revisionFor(userId)); }
        catch (sidecarError) {
          if (sidecarError.code === 'ENOENT') return null;
          throw sidecarError;
        }
        throw Error('账本文件缺失，仅找到孤立的版本文件。请先恢复备份。');
      }
      throw error; // 权限/IO 错误必须暴露，而不是当作“没有账本”。
    }
    // A corrupt file is a hard error: returning null here would make the API
    // answer "no ledger yet", inviting an overwrite of the user's data.
    let payload;
    try { payload = JSON.parse(raw); }
    catch (error) { throw new Error(`账本文件损坏（${fileFor(userId)}）：${error.message}。请先恢复备份；服务不会把它当作空账本。`); }
    if (payload?.format === LEDGER_DOCUMENT_FORMAT || (payload && Object.hasOwn(payload, '_storage'))) return decodeLedgerDocument(payload);
    let revision = 0;
    try {
      const revisionText = (await readFile(revisionFor(userId), 'utf8')).trim();
      revision = Number(revisionText);
      if (!/^\d+$/.test(revisionText) || !Number.isSafeInteger(revision) || revision < 0) throw Error('账本 revision 文件损坏。');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return decodeLedgerDocument(payload, revision || 1);
  };

  const write = async (userId, payload, revision) => {
    const userDirectory = resolve(directory, 'users', userId);
    await mkdir(userDirectory, { recursive: true, mode: 0o700 });
    const temporary = `${fileFor(userId)}.tmp-${process.pid}-${crypto.randomUUID()}`;
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(JSON.stringify(encodeLedgerDocument(payload, revision)));
      await handle.sync();
      await handle.close();
      handle = null;
      // Windows can briefly deny replacement while another reader holds the
      // destination. Retry the rename; never delete the acknowledged file.
      for (let attempt = 0; ; attempt++) {
        try { await rename(temporary, fileFor(userId)); break; }
        catch (error) {
          if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5) throw error;
          await delay(10 * (attempt + 1));
        }
      }
    } catch (error) {
      await handle?.close().catch(() => {});
      await unlink(temporary).catch(() => {});
      throw error;
    }
  };

  return {
    adapter: 'file',
    read: userId => exclusive(userId, () => readCurrent(userId)),
    // Reuse readCurrent so corruption detection, orphan-sidecar handling and
    // legacy revision compatibility stay in one place. Reading the payload
    // from local disk is fine (no network cost); only the revision is exposed.
    readRevision: userId => exclusive(userId, async () => (await readCurrent(userId))?.revision ?? null),
    create: (userId, payload) => exclusive(userId, async () => {
      if (await readCurrent(userId)) throw new LedgerConflictError('云端已有该用户的账本。');
      await write(userId, payload, 1);
      return 1;
    }),
    save: (userId, payload, expectedRevision, intent) => exclusive(userId, async () => {
      const current = await readCurrent(userId);
      if (!current) throw new LedgerConflictError('账本不存在，请先创建。', 0);
      if (current.revision !== expectedRevision) throw new LedgerConflictError('账本已在其他设备上更新，请刷新核对后再保存。', current.revision);
      const completed = current.payload.categoryMigration;
      if (completed?.version===2) {
        if (intent==='replace' && !payload.categoryMigration) payload={...payload,categoryMigration:completed};
        const retired=new Set(completed.retired);
        const referenced=(flow,label)=>retired.has(flow+'|'+label);
        const untyped=label=>referenced('expense',label)||referenced('income',label);
        if (JSON.stringify(payload.categoryMigration?.retired)!==JSON.stringify(completed.retired) || payload.categoryMigration?.version!==2
          || payload.categories.some(c=>referenced(c.flow,c.label)) || payload.transactions.some(t=>referenced(t.flow,t.category))
          || (payload.templates||[]).some(t=>referenced(t.entry.flow,t.entry.category))
          || (payload.budgets||[]).some(b=>referenced('expense',b.categoryId))
          || Object.entries(payload.fallbackByFlow||{}).some(([flow,label])=>referenced(flow,label))
          || [...Object.values(payload.rules||{}),...Object.values(payload.exactRules||{})].some(untyped)
          || (payload.queries||[]).some(q=>retired.has(q.filters?.category) || q.filters?.clauses?.some(c=>c.field==='category' && c.op==='eq' && untyped(c.value)))) {
          throw new LedgerConflictError('账本已启用新分类，请重新核对旧分类。',expectedRevision);
        }
      } else if (payload.categoryMigration?.version===2 && intent!=='complete-categories') {
        throw new LedgerConflictError('请在分类设置中确认映射。',expectedRevision);
      }
      await write(userId, payload, expectedRevision + 1);
      return expectedRevision + 1;
    }),
  };
}

export function createSupabaseLedgerStore({ supabaseUrl, serviceKey, table = 'ledger_documents', fetchImpl = globalThis.fetch }) {
  const headers = () => ({ ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json', 'Prefer': 'return=representation' });
  const call = async (query, init) => {
    const response = await fetchImpl(`${supabaseUrl}/rest/v1/${table}?${query}`, { ...init, headers: { ...headers(), ...(init?.headers || {}) } });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) return { status: response.status, error: data };
    return { status: response.status, data };
  };

  const read = async userId => {
    const result = await call(`user_id=eq.${userId}&select=payload,revision`, { method: 'GET' });
    if (result.error || !Array.isArray(result.data)) throw new Error(`Supabase 读取失败：${result.status}`);
    const row = result.data[0];
    return row ? { payload: row.payload, revision: row.revision } : null;
  };

  // Metadata-only read: select revision alone — the payload column is never
  // fetched, transferred or parsed (this is the whole point of the conditional
  // GET on the cloud adapter). Failed reads throw like read (loud 500).
  const readRevision = async userId => {
    const result = await call(`user_id=eq.${userId}&select=revision`, { method: 'GET' });
    if (result.error || !Array.isArray(result.data)) throw new Error(`Supabase 读取失败：${result.status}`);
    const row = result.data[0];
    return row ? row.revision : null;
  };

  return {
    adapter: 'supabase',
    read,
    readRevision,
    create: async (userId, payload) => {
      // INSERT fails on primary-key conflict when the document already exists.
      const result = await call('on_conflict=user_id&select=revision', {
        method: 'POST',
        headers: { Prefer: 'return=representation, resolution=ignore-duplicates' },
        body: JSON.stringify({ user_id: userId, payload, revision: 1 }),
      });
      // ignore-duplicates returns [] when a conflict happened.
      if (Array.isArray(result.data) && result.data.length === 0) throw new LedgerConflictError('云端已有该用户的账本。');
      if (result.error) throw new Error(`Supabase 写入失败：${result.error.message}`);
      return result.data?.[0]?.revision ?? 1;
    },
    save: async (userId, payload, expectedRevision, intent) => {
      // Atomic optimistic lock: the WHERE clause matches only when the revision
      // is still the one the client saw. No separate read-then-write race.
      const result = await call(`user_id=eq.${userId}&revision=eq.${expectedRevision}&select=revision`, {
        method: 'PATCH',
        ...(['replace','complete-categories'].includes(intent) ? { headers: { 'X-QZ-Ledger-Intent': intent } } : {}),
        body: JSON.stringify({ payload, revision: expectedRevision + 1, updated_at: new Date().toISOString() }),
      });
      if (!result.error && Array.isArray(result.data) && result.data.length === 0) {
        const current = await read(userId);
        throw new LedgerConflictError('账本已在其他设备上更新，请刷新核对后再保存。', current?.revision);
      }
      if (result.error?.code === 'PT409' && result.error.details === 'QZ_RETIRED_CATEGORY') {
        throw new LedgerConflictError(result.error.message, expectedRevision);
      }
      if (result.error?.code === 'PT409' && result.error.message === 'QZ_LEDGER_EXTENSION_OMITTED') {
        throw new LedgerConflictError('此次保存缺少已有的新版账本数据。账本已保留，请在新版核对备份后确认整账替换。', expectedRevision);
      }
      if (result.error) throw new Error(`Supabase 保存失败：${result.error.message}`);
      return result.data?.[0]?.revision;
    },
  };
}
