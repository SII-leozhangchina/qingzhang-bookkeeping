(function(root) {
  'use strict';
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const categoryKey = category => `${category.flow}|${category.label}`;
  const opening = account => ({
    statementAccountIds:account.statementAccountIds,
    openingBalance:account.openingBalance,
    openingDate:account.openingDate,
    bankOpening:account.bankOpening,
  });
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  // Group bookkeeping is import metadata, not a user edit. It must not leave an
  // otherwise unused, newly-created payment-method account behind after undo.
  const equalAccount = (a,b) => equal(Object.fromEntries(Object.entries(a||{}).filter(([key])=>!['paymentMethodGroup','requireManualChoice'].includes(key))),Object.fromEntries(Object.entries(b||{}).filter(([key])=>!['paymentMethodGroup','requireManualChoice'].includes(key))));

  function record(before, after, {id, label, importedAt}) {
    const oldTransactions = new Set((before.transactions || []).map(t => t.id));
    const oldAccounts = new Map((before.accounts || []).map(a => [a.id,a]));
    const oldCategories = new Set((before.categories || []).map(categoryKey));
    const oldTags = new Set(before.tags || []);
    const transactionIds = (after.transactions || []).filter(t => !oldTransactions.has(t.id)).map(t => t.id);
    const createdAccounts = (after.accounts || []).filter(a => !oldAccounts.has(a.id)).map(copy);
    const openingChanges = (after.accounts || []).filter(a => oldAccounts.has(a.id) && !equal(opening(a),opening(oldAccounts.get(a.id))))
      .map(a => ({id:a.id,before:copy(opening(oldAccounts.get(a.id))),after:copy(opening(a))}));
    const createdCategories = (after.categories || []).filter(c => !oldCategories.has(categoryKey(c))).map(copy);
    const addedTags = (after.tags || []).filter(tag => !oldTags.has(tag));
    const oldLinks = new Map((before.statementLinks || []).map(link => [link.id,link]));
    const statementLinks = (after.statementLinks || []).filter(link => !oldLinks.has(link.id)).map(copy);
    return {id,label,importedAt,transactionIds,createdAccounts,openingChanges,createdCategories,addedTags,statementLinks};
  }

  function undo(ledger, id, undoneAt = new Date().toISOString()) {
    const next = copy(ledger), batch = (next.importBatches || []).find(b => b.id === id && !b.undoneAt);
    if (!batch) throw Error('这批导入不存在或已经撤回。');
    const ids = new Set(batch.transactionIds || []), beforeCount = next.transactions.length;
    const linkSnapshots = new Map((batch.statementLinks || []).map(link => [link.id,copy(link)]));
    const removedLinkIds = [];
    const removedIds = new Set(next.transactions.filter(t => ids.has(t.id) && (!t.importBatchId || t.importBatchId === id)).map(t => t.id));
    next.statementLinks = (next.statementLinks || []).filter(link => {
      if (link.crossSource && removedIds.has(link.transactionId)) {
        removedLinkIds.push(link.id);
        return false;
      }
      if (!linkSnapshots.has(link.id)) return true;
      if (JSON.stringify(link) !== JSON.stringify(linkSnapshots.get(link.id))) return true;
      removedLinkIds.push(link.id);
      return false;
    });
    next.transactions = next.transactions.filter(t => !removedIds.has(t.id));
    const removedTransactions = beforeCount - next.transactions.length;
    const usesAccount = account => next.transactions.some(t =>
      t.accountId === account.id || t.targetAccountId === account.id ||
      ((!t.accountId && t.account === account.name && t.currency === account.currency) ||
       (!t.targetAccountId && t.targetAccount === account.name && (t.targetCurrency || t.currency) === account.currency))) ||
      (next.templates || []).some(template => template.entry?.accountId === account.id || template.entry?.targetAccountId === account.id);
    let removedAccounts = 0, retainedAccounts = 0, revertedOpenings = 0;
    for (const original of batch.createdAccounts || []) {
      const index = next.accounts.findIndex(a => a.id === original.id);
      if (index < 0) continue;
      const current = next.accounts[index];
      if (!usesAccount(current) && equalAccount(current,original)) {next.accounts.splice(index,1);removedAccounts++;continue;}
      retainedAccounts++;
      if (equal(opening(current),opening(original))) {
        current.openingBalance = 0;
        delete current.openingDate;
        delete current.bankOpening;
        revertedOpenings++;
      }
    }
    for (const change of batch.openingChanges || []) {
      const current = next.accounts.find(a => a.id === change.id);
      if (!current || !equal(opening(current),change.after)) continue;
      for (const key of ['openingBalance','openingDate','bankOpening','statementAccountIds']) {
        if (change.before[key] === undefined) delete current[key];
        else current[key] = change.before[key];
      }
      revertedOpenings++;
    }
    batch.undoneAt = undoneAt;
    const revoked = next.importBatches.filter(item => item.undoneAt);
    // A former batch may have left an account/category in place for a later batch.
    // Remove it once the last dependent transaction has also been withdrawn.
    for (const prior of revoked.filter(item => item.id !== id)) {
      for (const original of prior.createdAccounts || []) {
        const index = next.accounts.findIndex(a => a.id === original.id);
        if (index < 0 || usesAccount(next.accounts[index])) continue;
        const cleared = copy(original);
        cleared.openingBalance = 0;
        delete cleared.openingDate;
        delete cleared.bankOpening;
        if (equal(next.accounts[index],original) || equal(next.accounts[index],cleared)) {
          next.accounts.splice(index,1);removedAccounts++;
        }
      }
    }
    let removedCategories = 0;
    for (const original of revoked.flatMap(item => item.createdCategories || [])) {
      const index = next.categories.findIndex(c => categoryKey(c) === categoryKey(original));
      if (index < 0 || !equal(next.categories[index],original)) continue;
      const used = next.transactions.some(t => t.flow === original.flow && t.category === original.label) ||
        (next.templates || []).some(template => template.entry?.flow === original.flow && template.entry?.category === original.label) ||
        Object.values(next.rules || {}).includes(original.label) || Object.values(next.fallbackByFlow || {}).includes(original.label);
      if (!used) {next.categories.splice(index,1);removedCategories++;}
    }
    const stillUsedTag = tag => next.transactions.some(t => (t.tags || []).includes(tag)) ||
      (next.templates || []).some(template => (template.entry?.tags || []).includes(tag));
    const revokedTags = new Set(revoked.flatMap(item => item.addedTags || []));
    next.tags = (next.tags || []).filter(tag => !revokedTags.has(tag) || stillUsedTag(tag));
    batch.undoResult = {removedTransactions,removedAccounts,retainedAccounts,revertedOpenings,removedCategories,removedLinks:removedLinkIds.length};
    return {state:next,...batch.undoResult};
  }

  root.QingZhangImportBatches = {record,undo};
})(typeof window === 'undefined' ? globalThis : window);
