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
      if (error?.code === 'ENOENT') return null;
      throw error; // 权限/IO 错误必须暴露，而不是当作“没有账本”。
    }
    // A corrupt file is a hard error: returning null here would make the API
    // answer "no ledger yet", inviting an overwrite of the user's data.
    let payload;
    try { payload = JSON.parse(raw); }
    catch (error) { throw new Error(`账本文件损坏（${fileFor(userId)}）：${error.message}。请先恢复备份；服务不会把它当作空账本。`); }
    if (payload?.format === LEDGER_DOCUMENT_FORMAT) return decodeLedgerDocument(payload);
    let revision = 0;
    try {
      const revisionText = (await readFile(revisionFor(userId), 'utf8')).trim();
      revision = Number(revisionText);
      if (!/^\d+$/.test(revisionText) || !Number.isSafeInteger(revision) || revision < 0) throw Error('账本 revision 文件损坏。');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return decodeLedgerDocument(payload, revision);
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
    create: (userId, payload) => exclusive(userId, async () => {
      if (await readCurrent(userId)) throw new LedgerConflictError('本机已有该用户的账本。');
      await write(userId, payload, 1);
      return 1;
    }),
    save: (userId, payload, expectedRevision) => exclusive(userId, async () => {
      const current = await readCurrent(userId);
      if (!current) throw new LedgerConflictError('账本不存在，请先创建。', 0);
      if (current.revision !== expectedRevision) throw new LedgerConflictError('账本已在其他设备上更新，请刷新核对后再保存。', current.revision);
      await write(userId, payload, expectedRevision + 1);
      return expectedRevision + 1;
    }),
  };
}
