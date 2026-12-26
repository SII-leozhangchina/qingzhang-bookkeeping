// Disk-only envelope. HTTP clients and backup files continue to use the payload.
export const LEDGER_DOCUMENT_FORMAT = 'bookeepings-ledger-document';

function withoutStorage(payload) {
  if (!Object.hasOwn(payload, '_storage')) return payload;
  const { _storage, ...ledger } = payload;
  return ledger;
}

export function decodeLedgerDocument(document, legacyRevision = 0) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error('账本文件损坏：无效的文档。');
  if (document.format === LEDGER_DOCUMENT_FORMAT) {
    if (document.version !== 1 || !Number.isSafeInteger(document.revision) || document.revision < 1 || !document.payload || typeof document.payload !== 'object' || Array.isArray(document.payload)) {
      throw Error('账本文件损坏：无效的文档版本或 revision。');
    }
    return { payload: withoutStorage(document.payload), revision: document.revision };
  }
  if (!Array.isArray(document.transactions)) throw Error('账本文件损坏：无法识别的文档格式。');
  if (Object.hasOwn(document, '_storage')) {
    const storage = document._storage;
    if (storage?.version !== 1 || !Number.isSafeInteger(storage.revision) || storage.revision < 1) {
      throw Error('账本版本标记损坏，请先恢复备份。');
    }
    return { payload: withoutStorage(document), revision: storage.revision };
  }
  return { payload: document, revision: legacyRevision };
}

export function encodeLedgerDocument(payload, revision) {
  return { format: LEDGER_DOCUMENT_FORMAT, version: 1, payload: withoutStorage(payload), revision };
}
