// Disk-only envelope. HTTP clients and backup files continue to use the payload.
export const LEDGER_DOCUMENT_FORMAT = 'bookeepings-ledger-document';

export function decodeLedgerDocument(document, legacyRevision = 0) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error('账本文件损坏：无效的文档。');
  if (document.format === LEDGER_DOCUMENT_FORMAT) {
    if (document.version !== 1 || !Number.isSafeInteger(document.revision) || document.revision < 1 || !document.payload || typeof document.payload !== 'object' || Array.isArray(document.payload)) {
      throw Error('账本文件损坏：无效的文档版本或 revision。');
    }
    return { payload: document.payload, revision: document.revision };
  }
  if (!Array.isArray(document.transactions)) throw Error('账本文件损坏：无法识别的文档格式。');
  return { payload: document, revision: legacyRevision };
}

export function encodeLedgerDocument(payload, revision) {
  return { format: LEDGER_DOCUMENT_FORMAT, version: 1, payload, revision };
}
