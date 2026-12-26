import taxonomy from '../../dist/shared/classifier-runtime.cjs';
import config from '../../dist/classifier-rules.json' with { type: 'json' };
import { validateLedgerDocument } from '../../server-ledger-validate.mjs';

export function currentLedger(document) {
  const result = taxonomy.currentLedger(document, config);
  const validation = validateLedgerDocument(result);
  if (!validation.ok) throw Object.assign(Error('账本分类转换后未通过校验'),{status:422, errors:validation.errors});
  return result;
}

// Scope the projection to the authenticated application. Reading never advances a revision.
export function currentLedgerStore(store) {
  return {
    async read(owner) {
      const document = await store.read(owner);
      return document && {...document, payload:currentLedger(document.payload)};
    },
    // Metadata-only revision passthrough for the conditional GET: taxonomy
    // projection never changes the revision, so no payload read/convert here.
    // Older/custom stores without readRevision fall back to read (correct
    // revision, just without the payload-free fast path).
    readRevision: owner => store.readRevision
      ? store.readRevision(owner)
      : store.read(owner).then(document => document ? document.revision : null),
    create: (owner,payload) => store.create(owner,currentLedger(payload)),
    save: (owner,payload,revision,intent) => store.save(owner,currentLedger(payload),revision,intent),
  };
}
