(function(root) {
  'use strict';

  // Read-only projection of a stored ledger. Never write the returned target back
  // to transactions or personal rules: the original ledger remains the audit source.
  // Single-tier taxonomy: the concrete category label is the only identity.
  // effectiveParent is kept as a compatibility alias of effectiveCategory for
  // legacy display callers — it never denotes a first-tier group any more.
  const BUSINESS_LABELS = new Set(['银行转账', '借入', '垫付支出', '信用卡还款', '借出', '报销', '存款取款', '还款', '其他转账', '收债']);
  const DEFERRED_REASONS = {
    '租金贷款': '旧分类混合房租与贷款，需要按资金性质核对。',
    '会员订阅': '旧分类混合学习与娱乐订阅，需要按具体用途核对。',
    '聚会支出': '旧分类混合共同活动与餐饮，需要按具体用途核对。',
    '基金定投': '基金交易需要核对资金性质，暂不归入普通收支。',
    '基金赎回': '基金交易需要核对资金性质，暂不归入普通收支。',
  };
  const keyOf = (flow, label) => `${flow}|${label}`;
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
  const flows = new Set(['expense', 'income', 'transfer']);

  function resolve({ label, flow }, config = {}, storedCategories = []) {
    flow = flow || '';
    label = String(label || '');
    const sourceKey = keyOf(flow, label);
    if (flow === 'balance') return { sourceKey, sourceCategory: label, sourceFlow: flow, sourceParent: '', effectiveCategory: label, effectiveParent: label, effectiveFlow: flow, status: 'business', mechanism: 'balance', reason: '余额调整不是普通收支分类。' };
    if (!flows.has(flow) || !label) return { sourceKey, sourceCategory: label, sourceFlow: flow, sourceParent: '', effectiveCategory: label, effectiveParent: label, effectiveFlow: flow, status: 'unmapped', mechanism: 'validation', reason: '缺少有效的收支类型或分类名称。' };
    const stored = (Array.isArray(storedCategories) ? storedCategories : []).find(c => c.flow === flow && c.label === label);
    const base = { sourceKey, sourceCategory: label, sourceFlow: flow, sourceParent: stored?.parent || '', effectiveFlow: flow, hidden: stored?.hidden === true };
    const current = (config.categories || []).find(c => c.flow === flow && c.label === label);
    // 退款 is a normal selectable single-tier income category. Its funding
    // direction and reconciliation semantics live on the transactions
    // (refundStatus/reviewType), not in a hidden business bucket.
    const refund = flow === 'income' && label === '退款';
    if (current || refund) return { ...base, effectiveCategory: label, effectiveParent: label, status: refund && !current ? 'business' : 'identity', mechanism: refund && !current ? 'refund' : 'current-taxonomy', reason: refund ? '退款是独立单层分类：资金方向为收入，不计为普通收入。' : '当前分类，原样保留。' };
    if (stored?.custom===true && ['expense','income'].includes(flow)) return {...base,effectiveCategory:label,effectiveParent:label,status:'custom',mechanism:'stored-custom-category',reason:'用户创建的分类。'};
    if (flow === 'transfer' || BUSINESS_LABELS.has(label)) return { ...base, effectiveCategory: label, effectiveParent: label, status: 'business', mechanism: 'business-category', reason: '保留原转账/业务分类。' };
    if (own(stored, 'legacyCategoryMap')) {
      const personal = stored.legacyCategoryMap;
      if (personal === null) return { ...base, effectiveCategory: label, effectiveParent: label, status: 'deferred', mechanism: 'stored-legacyCategoryMap', reason: '该账本明确要求暂不映射此旧分类。' };
      const target = typeof personal === 'string' && (config.categories || []).find(c => c.flow === flow && c.label === personal && c.hidden !== true && !(Array.isArray(storedCategories) && storedCategories.some(storedCategory => storedCategory !== stored && storedCategory.flow === flow && storedCategory.label === personal && storedCategory.hidden === true)));
      if (target) return { ...base, effectiveCategory: target.label, effectiveParent: target.label, status: personal === label ? 'identity' : 'mapped', mechanism: 'stored-legacyCategoryMap', reason: '沿用账本保存的分类映射，原分类仍保留。' };
      return { ...base, effectiveCategory: label, effectiveParent: label, status: 'unmapped', mechanism: 'invalid-stored-target', reason: '账本保存的分类映射目标无效，需要核对。' };
    }
    const mapped = own(config.legacyCategoryMap, label) ? config.legacyCategoryMap[label] : undefined;
    if (mapped === null) return { ...base, effectiveCategory: label, effectiveParent: label, status: 'deferred', mechanism: 'legacy-deferred', reason: DEFERRED_REASONS[label] || '旧分类没有可靠的新分类映射，需要人工核对。' };
    if (mapped) {
      const target = (config.categories || []).find(c => c.flow === flow && c.label === mapped);
      if (!target) return { ...base, effectiveCategory: label, effectiveParent: label, status: 'unmapped', mechanism: 'invalid-target', reason: `映射目标 ${mapped} 不存在或收支类型不一致。` };
      return { ...base, effectiveCategory: mapped, effectiveParent: mapped, status: mapped === label ? 'identity' : 'mapped', mechanism: 'legacyCategoryMap', reason: '旧分类仅映射展示，不修改原始交易。' };
    }
    if (stored) return { ...base, effectiveCategory: label, effectiveParent: label, status: 'custom', mechanism: 'stored-custom-category', reason: '账本自定义分类，原样保留，不猜测归类。' };
    return { ...base, effectiveCategory: label, effectiveParent: label, status: 'unmapped', mechanism: 'missing-category', reason: '交易引用的分类未登记且没有可靠映射，需要核对。' };
  }

  function needsBusinessReview(t) {
    const role = t.role || t.statementLine?.role;
    return Boolean((t.flow === 'expense' && t.amount > 0) || (t.flow === 'income' && t.amount < 0)
      || ['refund','repayment','installmentPrincipal','creditAdjustment'].includes(role)
      || t.holdingProduct || t.refundStatus || ['refund','fund'].includes(t.reviewType));
  }

  function audit(ledger, config = {}, { baseline = [] } = {}) {
    const categories = Array.isArray(ledger?.categories) ? ledger.categories : [];
    const transactions = Array.isArray(ledger?.transactions) ? ledger.transactions : [];
    const keys = new Map();
    const add = (flow, label, presentInBackup) => {
      const key = keyOf(flow, label);
      const old = keys.get(key);
      keys.set(key, { flow, label, presentInBackup: Boolean(old?.presentInBackup || presentInBackup) });
    };
    for (const c of [...baseline, ...categories]) if (c && flows.has(c.flow) && c.label) add(c.flow, c.label, categories.some(stored => stored.flow === c.flow && stored.label === c.label));
    for (const t of transactions) add(t.flow, t.category, true);
    const counts = new Map(), reviewCounts = new Map();
    for (const t of transactions) {
      const key = keyOf(t.flow, t.category);
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!t.confirmed) reviewCounts.set(key, (reviewCounts.get(key) || 0) + 1);
    }
    const rows = [...keys.values()].map(entry => {
      const mapping = resolve(entry, config, categories);
      const stored = categories.find(c => c.flow === entry.flow && c.label === entry.label);
      const exactRuleCount = Object.values(ledger?.exactRules || {}).filter(value => value === entry.label).length;
      const keywordRuleCount = Object.values(ledger?.rules || {}).filter(value => value === entry.label).length;
      const personalOverride = mapping.status === 'deferred' && exactRuleCount + keywordRuleCount > 0;
      return {
        ...mapping,
        reason: personalOverride ? `${mapping.reason} 该分类有已保存的个人规则，分类器按“个人规则优先”处理。` : mapping.reason,
        presentInBackup: entry.presentInBackup,
        stored: Boolean(stored),
        hidden: stored?.hidden === true,
        transactionCount: counts.get(entry.flow + '|' + entry.label) || 0,
        pendingTransactionCount: reviewCounts.get(entry.flow + '|' + entry.label) || 0,
        exactRuleCount,
        keywordRuleCount,
        personalRuleTargets: exactRuleCount + keywordRuleCount > 0,
        personalRuleOverride: personalOverride,
      };
    }).sort((a, b) => a.sourceFlow.localeCompare(b.sourceFlow) || a.sourceCategory.localeCompare(b.sourceCategory, 'zh-CN'));
    const byStatus = {};
    for (const row of rows.filter(row => row.presentInBackup)) byStatus[row.status] = (byStatus[row.status] || 0) + 1;
    const unmapped = rows.filter(row => row.status === 'unmapped' && (row.presentInBackup || row.transactionCount > 0));
    const baselineRows = rows.filter(row => baseline.some(c => keyOf(c.flow, c.label) === row.sourceKey));
    const byBaselineStatus = { mapped:0, identity:0, business:0, deferred:0 };
    for (const row of baselineRows) {
      const target = own(config.legacyCategoryMap, row.sourceCategory) ? config.legacyCategoryMap[row.sourceCategory] : undefined;
      const status = target && target !== row.sourceCategory ? 'mapped' : target ? 'identity' : row.status;
      byBaselineStatus[status] = (byBaselineStatus[status] || 0) + 1;
    }
    return {
      schemaVersion: 1,
      mappingPolicy: 'preserve-original-ledger; project-effective-category-for-display',
      taxonomy: { expense: (config.categories || []).filter(c => c.flow === 'expense').length, income: (config.categories || []).filter(c => c.flow === 'income').length },
      totals: {
        transactions: transactions.length,
        accounts: Array.isArray(ledger?.accounts) ? ledger.accounts.length : 0,
        storedCategories: categories.length,
        baselineCategories: baselineRows.length,
        baselineByStatus: byBaselineStatus,
        mappingRows: rows.filter(row => row.presentInBackup || row.transactionCount > 0).length,
        byStatus,
        unmapped: unmapped.length,
        deferredTransactions: rows.filter(row => row.status === 'deferred').reduce((n, row) => n + row.transactionCount, 0),
        originalPendingTransactions: transactions.filter(t => !t.confirmed).length,
      },
      integrity: {
        allSourceLabelsAccountedFor: unmapped.length === 0,
        allTargetsFlowCompatible: rows.every(row => row.status === 'unmapped' || row.sourceFlow === row.effectiveFlow),
        ledgerWasNotMutated: true,
      },
      categories: rows,
      unmapped: unmapped.map(({ sourceKey, sourceCategory, sourceFlow, reason, transactionCount }) => ({ sourceKey, sourceCategory, sourceFlow, reason, transactionCount })),
    };
  }

  const api = { resolve, audit, needsBusinessReview, BUSINESS_LABELS, DEFERRED_REASONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QingZhangCategoryMigration = api;
})(typeof window === 'undefined' ? globalThis : window);
