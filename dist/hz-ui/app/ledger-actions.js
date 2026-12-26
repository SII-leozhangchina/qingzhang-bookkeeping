// Ledger mutations depend on the store and acknowledged commit contract, not
// the compatibility closure or DOM. Drafts never become authoritative early.
export function createLedgerActions({ store, commit, askConfirm, toast, t, language, keyOf, getConfig, readUserId, previewImportUndo }) {
  const referenced = (state, account) => state.transactions.some(txn =>
    txn.accountId === account.id || txn.targetAccountId === account.id ||
    (!txn.accountId && txn.account === account.name && txn.currency === account.currency) ||
    (!txn.targetAccountId && txn.targetAccount === account.name && (txn.targetCurrency || txn.currency) === account.currency));

  function toggleAccountHidden(id) {
    return commit({
      mutate: pending => {
        const account = pending.accounts.find(item => item.id === id);
        if (!account) throw Error('未找到该账户，请刷新后重试。');
        account.hidden = !account.hidden;
      },
      message: ({ state }) => t(state.accounts.find(a => a.id === id)?.hidden ? 'acct.archived2' : 'acct.restored'),
    });
  }

  function deleteAccount(id) {
    const state = store.getState(), account = state.accounts.find(item => item.id === id);
    if (!account) return;
    if (referenced(state, account)) { toast(t('acct.inuse')); return; }
    return askConfirm(t('acct.delete'), language() === 'en' ? `Delete “${account.name}”?` : `确认删除「${account.name}」？`, () => commit({
      mutate: pending => {
        const current = pending.accounts.find(a => a.id === id);
        if (current && referenced(pending, current)) throw Error(t('acct.inuse'));
        pending.accounts = pending.accounts.filter(item => item.id !== id);
      },
      message: () => t('acct.deleted'),
    }));
  }

  function editableCategory(categories, key) {
    const direct = categories.find(category => keyOf(category) === key);
    if (direct) return direct;
    const standard = (getConfig().categories || []).find(category => keyOf(category) === key);
    if (!standard) return null;
    const entry = { ...standard };
    categories.push(entry);
    return entry;
  }

  function toggleCategoryHidden(key) {
    return commit({
      mutate: pending => {
        const category = editableCategory(pending.categories, key);
        if (!category || !['expense','income'].includes(category.flow)) throw Error(t('cat.save.missing'));
        category.hidden = !category.hidden;
      },
      message: ({ state }) => t(state.categories.find(c => keyOf(c) === key)?.hidden ? 'cat.hidecat' : 'cat.showcat'),
    });
  }

  // ---------- 分类页：规则启停 / 置信度阈值 / 分类保存 / 规则删除 ----------
  // 与分类隐藏/恢复同一条提交通道：commit() → ledger-committer → POST
  // /api/ledger + expectedRevision，成功才提交权威；409/断网/校验失败保持
  // before（绝不回写覆盖其他通道的并发成功）。纯函数权威在
  // dist/hz-ui/coffer-local-core.js（setRuleDisabled/setClassifierThreshold/
  // updateSortingRule/deleteSortingRule），此处只做提交编排，不重写算法。
  function cofferCore() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    const api = core && core.QingZhangCofferLocal;
    if (!api) throw Error('分类模块未加载，请刷新后重试。');
    return api;
  }
  // 启停开关：disabled=true 写停用标记（该规则不再参与新导入/预测），false
  // 移除标记恢复。标记按 (kind, match) 键，分类改名不影响。
  function setRuleDisabled(kind, match, disabled) {
    const core = cofferCore();
    return commit({
      mutate: pending => {
        const result = core.setRuleDisabled(pending, { kind, match, disabled });
        pending.disabledRules = result.disabledRules;
      },
      message: () => t(disabled ? 'cat.rule.disabled' : 'cat.rule.enabled'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error(t('cat.save.failed'));
    });
  }
  // 置信度阈值（滑杆 change 事件一次提交，不是每次 input）：percent 50..95，
  // 账本 classifierSettings.threshold = percent/100；旧账本缺席 = .82。
  function setClassifierThreshold(percent) {
    const core = cofferCore();
    return commit({
      mutate: pending => {
        const result = core.setClassifierThreshold(pending, percent);
        pending.classifierSettings = result.classifierSettings;
      },
      message: () => t('cat.confidence.saved'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error(t('cat.save.failed'));
    });
  }
  // 分类新增/改名（页面 cofferCategoryForm 提交）：业务变换与旧闭包
  // saveCofferCategory 同款（改名同步交易/个人规则/模板/fallbackByFlow），
  // 但提交走 store 权威 + committer（闭包 state 不再参与，避免双份不同步）。
  // 单层分类契约：分类即具体分类名 + 资金方向 flow（支出/收入）；新写入
  // 不含 parent/层级字段，也不因旧数据带 parent 而合并/继承（读取端一律
  // 忽略旧父级）。draft.parent 若来自旧界面残留，一律丢弃不落库。
  function saveCategory(draft) {
    const d = { ...draft };
    d.label = String(d.label || '').trim();
    const key = String(d.key || '');
    const L = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null)?.QingZhangLedger;
    const keyOfCategory = category => (L && typeof L.keyOf === 'function') ? L.keyOf(category) : `${category.flow}|${category.label}`;
    // 提交前校验（失败 reject → 页面内联错误，草稿保留；不发 POST）。
    if (!d.label) return Promise.reject(Error(t('cat.savecat')));
    if (!['expense', 'income'].includes(d.flow)) return Promise.reject(Error(t('cat.flowtype.invalid')));
    const stateNow = store.getState();
    if (['转账','余额调整'].includes(d.label) || [...stateNow.categories,...(getConfig().categories || [])].some(c => keyOfCategory(c) !== key && c.label === d.label)) return Promise.reject(Error(t('cat.duplicate')));
    const keywords = String(d.keywords || '').split(/[,，]/).map(x => x.trim()).filter(Boolean);
    // 分类图标（draft.icon，可选）三态：草稿未带 icon 属性（或为
    // undefined/null——页面以 {...c} 透传时缺失字段会得到 undefined）→
    // 既有分类的 icon 原样保留（编辑/改名不丢图标）；显式字符串携带 →
    // 经核心 normalizeCategoryIcon 规范化，非空写 category.icon，空串/
    // auto/非法（核心返回 ''）删除字段恢复自动图标。规范化唯一权威在
    // coffer-local-core.js，这里不复制任何格式/长度/PNG 校验。
    const hasIconDraft = d !== null && typeof d === 'object' && Object.hasOwn(d, 'icon') && d.icon !== undefined && d.icon !== null;
    let icon = '';
    if (hasIconDraft) {
      let core = null;
      try { core = cofferCore(); } catch (error) { return Promise.reject(error); }
      if (typeof core.normalizeCategoryIcon !== 'function') return Promise.reject(Error('分类模块未加载，请刷新后重试。'));
      try { icon = core.normalizeCategoryIcon(d.icon); } catch { icon = ''; }
      if (typeof icon !== 'string') icon = '';
    }
    return commit({
      mutate: pending => {
        const config = getConfig();
        const c = key ? editableCategory(pending.categories, key) : null;
        if (key && (!c || !['expense', 'income'].includes(c.flow))) throw Error(t('cat.save.missing'));
        if (pending.categories.some(item => keyOfCategory(item) !== key && item.label === d.label)) throw Error(t('cat.duplicate'));
        if (c) {
          const old = c.label, oldFlow = c.flow;
          // 改名目的地键冲突（改名目标与既有分类 flow|label 撞键，含收入侧
          // 同名）：整单拒绝，绝不静默合并/覆盖（含预算联动）。
          if (oldFlow === 'expense' && pending.categories.some(item => item !== c && keyOfCategory(item) === `expense|${d.label}`)) throw Error(t('cat.duplicate'));
          pending.transactions.filter(txn => txn.category === old && txn.flow === oldFlow).forEach(txn => { txn.category = d.label; delete txn.parent; });
          Object.keys(pending.rules || {}).forEach(k => { if (pending.rules[k] === old) pending.rules[k] = d.label; });
          Object.keys(pending.exactRules || {}).forEach(k => { if (pending.exactRules[k] === old) pending.exactRules[k] = d.label; });
          (pending.templates || []).forEach(tpl => { if (tpl.entry.category === old && tpl.entry.flow === oldFlow) tpl.entry.category = d.label; });
          for (const [flow, fallback] of Object.entries({ ...(config.fallbackByFlow || {}), ...(pending.fallbackByFlow || {}) })) if (fallback === old) pending.fallbackByFlow = { ...(pending.fallbackByFlow || {}), [flow]: d.label };
          // 预算联动（评审修复）：budgets.categoryId 即分类标签（budget-stats
          // 按 t.category 原样分桶），支出分类改名必须在同一次 revision 提交里
          // 同步预算行，否则额度挂在旧标签上、对比/合计断链。预算行没有派生
          // 合计存储（spentCents 由 budget-stats 从交易现算，上面已同步交易）。
          if (oldFlow === 'expense' && old !== d.label) {
            const records = Array.isArray(pending.budgets) ? pending.budgets : [];
            const renamed = records.map(row => (row && typeof row === 'object' && row.categoryId === old) ? { ...row, categoryId: d.label } : row);
            // 同 (month,currency) 撞键（改名目标已有预算行）：整单拒绝，绝不
            // 静默合并/覆盖额度——用户草稿保留，改名不发生。
            const seenKeys = new Set();
            for (const row of renamed) {
              if (!row || typeof row !== 'object') continue;
              const budgetKey = `${row.month}|${row.categoryId}|${row.currency}`;
              if (seenKeys.has(budgetKey)) throw Error(t('cat.rename.budgetconflict'));
              seenKeys.add(budgetKey);
            }
            if (records.length) pending.budgets = renamed;
            // 提醒去重一致性（评审修复）：alert id 内嵌 categoryId
            // （budget-alerts.js alertId）。选择「一致迁移」而非改 id 构造——
            // 同一 mutate 内把快照与 reads 的旧 id 整体换成新 id（readAt 原样
            // 保留），已发提醒改名后仍按新 id 命中 reads，不会重复提醒；
            // commitLedgerAction 随后的 syncBudgetAlertsOnWrite 也按新标签
            // 生成同一 id，天然合并。迁移后同 id 不可能重复（预算撞键已在
            // 上面拒绝）。模块缺席/数据坏形时跳过，不阻断真实保存。
            const alertsHost = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
            const alertsCore = (alertsHost && alertsHost.QingZhangBudgetAlerts) || null;
            const alertState = pending.budgetAlerts;
            if (alertsCore && typeof alertsCore.alertId === 'function' && alertState && typeof alertState === 'object' && !Array.isArray(alertState)) {
              const ledgerId = typeof pending.ledgerId === 'string' && pending.ledgerId ? pending.ledgerId : 'default';
              const remapId = id => {
                if (typeof id !== 'string' || !id.startsWith('alert:[')) return id;
                let parts = null;
                try { parts = JSON.parse(id.slice('alert:'.length)); } catch { return id; }
                if (!Array.isArray(parts) || parts.length !== 4 || parts[2] !== old) return id;
                return alertsCore.alertId(parts[0], parts[1], d.label, parts[3]);
              };
              const snapshots = Array.isArray(alertState.alerts) ? alertState.alerts : null;
              const readsSource = alertState.reads && typeof alertState.reads === 'object' && !Array.isArray(alertState.reads) ? alertState.reads : null;
              const nextAlerts = snapshots ? snapshots.map(snapshot => {
                if (!snapshot || typeof snapshot !== 'object' || snapshot.categoryId !== old) return snapshot;
                return { ...snapshot, id: alertsCore.alertId(ledgerId, snapshot.month, d.label, snapshot.currency), categoryId: d.label };
              }) : alertState.alerts;
              const nextReads = readsSource ? Object.fromEntries(Object.entries(readsSource).map(([id, readAt]) => [remapId(id), readAt])) : alertState.reads;
              pending.budgetAlerts = { ...alertState, alerts: nextAlerts, reads: nextReads };
            }
          }
          if (old !== d.label) c.custom = true;
          Object.assign(c, { label: d.label, color: d.color, keywords, description: d.description });
          // 图标三态落库：显式 draft 才动 c.icon；未带属性保留既有值。
          if (hasIconDraft) { if (icon) c.icon = icon; else delete c.icon; }
          // 单层化：改名/保存时清掉旧父级字段（新数据不含层级）。
          delete c.parent;
        } else {
          const row = { custom:true, label: d.label, flow: d.flow, color: d.color, keywords, description: d.description, hidden: false };
          if (hasIconDraft && icon) row.icon = icon;
          pending.categories.push(row);
        }
      },
      message: () => t(key ? 'cat.saved' : 'cat.added'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error(t('cat.save.failed'));
    });
  }
  // 规则删除（确认弹窗后调用）：纯核心 deleteSortingRule（含停用标记清理）。
  function deleteRule(kind, match) {
    const core = cofferCore();
    return commit({
      mutate: pending => {
        const result = core.deleteSortingRule(pending, { kind, match });
        pending.exactRules = result.exactRules; pending.rules = result.rules;
        if (result.disabledRules !== undefined) pending.disabledRules = result.disabledRules;
      },
      message: () => t('cat.rule.deleted'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error(t('cat.save.failed'));
    });
  }

  function batchConfirm(ids) {
    const selected = new Set(ids || []);
    return commit({
      mutate: pending => {
        pending.transactions.filter(txn => selected.has(txn.id)).forEach(txn => {
          txn.confirmed = true; txn.confidence = 1; txn.reason = '批量确认';
          delete txn.inboxPending; delete txn.needsReview; delete txn.reviewType;
          if (txn.refundStatus === 'unmatched') txn.refundStatus = 'acknowledged';
        });
      },
      message: () => t('review.confirmed'),
    });
  }

  // 导入批次撤销（localdev「我的账本」导入历史）：
  //  - previewImportUndo(batchIds)：纯计算预览（在当前权威 state 的深拷贝上
  //    调 QingZhangImportBatches.undoMany），并记录 用户标识 + revision +
  //    批次 ID + undoneAt 作为预览标记；不发请求、不改账本。
  //  - undoImportBatches(batchIds)：确认路径。单批与多批共用同一条提交
  //    通道：预览标记核对（用户/revision/批次/undoneAt 任一不符 → 关闭
  //    过期预览并提示重新预览，绝不带着旧预览提交），再经 commit() 一次
  //    POST /api/ledger（expectedRevision），mutate 内一次 undoMany 整组
  //    撤销（按数组位置倒序链式）并整体替换 pending 字段。禁止对批次
  //    forEach 逐个提交（每轮 commit 都是一次 POST）；禁止旧闭包
  //    undoImport → saveAndRender 同步路径。
  function importBatchesApi() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    return (core && core.QingZhangImportBatches) || null;
  }
  function previewImportUndoImpl(batchIds) {
    const ids = [...new Set((batchIds || []))];
    if (!ids.length) throw Error('请选择要撤回的导入批次。');
    const state = store.getState();
    const core = importBatchesApi();
    if (!core || typeof core.undoMany !== 'function') throw Error(t('msg.undofailed'));
    const undoneAt = new Date().toISOString();
    // undoMany 是纯计算（内部先深拷贝），不改 store 权威。
    const preview = core.undoMany(state, ids, undoneAt);
    const token = { userId: readUserId ? readUserId() : null, revision: Number(store.getRevision()) || 0, batchIds: ids, undoneAt };
    return { ...preview, token };
  }
  function clearPreview() {
    if (typeof previewImportUndo === 'function') previewImportUndo(null);
  }
  function previewImportUndoFor(batchIds) {
    const preview = previewImportUndoImpl(batchIds);
    if (typeof previewImportUndo === 'function') previewImportUndo(preview);
    return preview;
  }
  function undoImportBatches(batchIds) {
    // 确认路径不再重新生成预览（重生成会让 undoneAt/时间戳必然对不上，
    // 真实确认弹窗停留哪怕 1ms 都被判过期）。改为核销点击时存下的预览
    // 标记：用户标识 / revision / 批次 ID 集合任一不符 → 关闭过期预览并
    // 提示重新预览，绝不带着旧预览提交。批次是否存在/已撤销由 mutate 内
    // undoMany 的全量预检兜底（整组 throw，不跳过失效批次）。
    const ids = [...new Set((batchIds || []))];
    const rejectPreCommit = message => { const error = Error(message); error.preCommit = true; clearPreview(); return Promise.reject(error); };
    if (!ids.length) return rejectPreCommit('请选择要撤回的导入批次。');
    const stored = typeof previewImportUndo === 'function' ? previewImportUndo() : null;
    const token = stored && stored.token;
    const currentUserId = readUserId ? readUserId() : null;
    const same = token &&
      token.userId === currentUserId &&
      token.revision === (Number(store.getRevision()) || 0) &&
      ids.length === token.batchIds.length &&
      ids.every(id => token.batchIds.includes(id));
    if (!same) return rejectPreCommit(t('mm.imports.stale'));
    const removedTransactions = Number(stored.removedTransactions) || 0;
    const selectedBatches = token.batchIds.length;
    const confirmToken = { ...token, batchIds: [...token.batchIds] };
    return commit({
      mutate: pending => {
        // 提交前（POST 发出前一刻）再做一次段内核对：等待确认弹窗期间
        // 账本/用户已变 → 整组停止。undoMany 全量预检会兜底（批次已撤
        // 销/不存在时 throw，整组不保存）。
        const currentRevision = Number(store.getRevision()) || 0;
        const currentUser = readUserId ? readUserId() : null;
        if (currentRevision !== confirmToken.revision || currentUser !== confirmToken.userId) throw Error(t('mm.imports.stale'));
        const core = importBatchesApi();
        if (!core || typeof core.undoMany !== 'function') throw Error(t('msg.undofailed'));
        const result = core.undoMany(pending, confirmToken.batchIds, confirmToken.undoneAt);
        // 整体替换 pending 的账本字段（一次 POST 内完成整组撤销）。
        for (const key of ['transactions','accounts','categories','tags','templates','rules','exactRules','fallbackByFlow','importBatches','statementLinks','queries']) {
          if (result.state[key] !== undefined || pending[key] !== undefined) pending[key] = result.state[key];
        }
      },
      message: () => t('mm.imports.done', { n: selectedBatches, m: removedTransactions }),
    }).then(result => {
      // 无论成败都作废本次预览：成功 obviously 过期；失败（409/网络/校验）
      // 后批次状态未知，也必须重新预览。
      clearPreview();
      if (result.ok) return result;
      // 失败统一走 reject：页面只用一个 catch 分流（409/待核对/其余）。
      // commit 路径内的错误已由 commitLedgerAction 的 onRejected toast，
      // preCommit 标记帮助页面区分尚未提示过的错误。
      const error = result.error || Error(t('msg.undofailed'));
      error.preCommit = false;
      throw error;
    });
  }
  // ---------- 预算额度（月份/分类/币种，整数分） ----------
  // 纯逻辑核心在 dist/budgets.js（键规范化/校验/set/update/clear，老账本
  // 无 budgets 字段视为空预算）。持久化与账户归档等具名动作同一条提交
  // 通道：commit() → ledger-committer → POST /api/ledger + expectedRevision，
  // 服务端确认 revision+1 才提交权威；409 冲突（error.code ===
  // 'REVISION_CONFLICT'）/断网/校验失败一律保持 before，绝不静默覆盖。
  // 金额校验/键规范化在 mutate 内（pending 副本上）执行：失败即整单
  // 拒绝，权威与草稿不受影响。分类存在性由页面层在提交前核对。
  function budgetsApi() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    return (core && core.QingZhangBudgets) || null;
  }
  function requireBudgetsApi() {
    const core = budgetsApi();
    if (!core) throw Error('预算模块未加载，请刷新后重试。');
    return core;
  }
  function listBudgets(filter) { return requireBudgetsApi().listBudgets(store.getState(), filter || {}); }
  // 预算对比 + 命中交易引用（只读，不产生任何提交）：从当前权威 state 的
  // 预算 + 页面传入 transactions 计算 budgetComparisonWithRefs，并按
  // options.month（YYYY-MM，非法/缺席时不过滤，返回全部月份）筛选行。
  // 账户页与预算页共用的同一 budget-stats 口径（Accounts Scout 并入
  // Budgets 后的共享数据源）：行形状同 budgetComparison，另带 transactions
  //（命中该行的去重后交易对象，date/id 升序）；绝不触碰 ledger.scout 信封
  //（该段是不透明数据，只保留在盘上，UI 一律不写）。
  function budgetStatsApi() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    return (core && core.QingZhangBudgetStats) || null;
  }
  function requireBudgetStatsApi() {
    const core = budgetStatsApi();
    if (!core) throw Error('统计模块未加载，请刷新后重试。');
    return core;
  }
  function listBudgetComparisonWithRefs(transactions, options = {}) {
    const month = options.month === undefined ? null : String(options.month);
    const rows = requireBudgetStatsApi().budgetComparisonWithRefs(
      Array.isArray(transactions) ? transactions : [], requireBudgetsApi().readBudgets(store.getState()));
    return month === null ? rows : rows.filter(row => row.month === month);
  }
  function getBudget(key) { return requireBudgetsApi().getBudget(store.getState(), key); }
  function commitBudget(action, key, amountCents, message) {
    const core = requireBudgetsApi();
    let record = null;
    return commit({
      mutate: pending => {
        const result = action === 'clear' ? core.clearBudget(pending, key) : core[action](pending, key, amountCents);
        pending.budgets = result.state.budgets;
        record = result.record;
      },
      // message 可为字符串或 () => 文案（预算成功文案经 t() 延迟求值，
      // 切语言后在途提交完成也按当前语言提示）；toast 时才求值。
      message: typeof message === 'function' ? message : () => message,
    }).then(result => {
      if (result.ok) return { ...result, record };
      // 失败统一 reject（错误已由 commitLedgerAction 的 onRejected 提示；
      // REVISION_CONFLICT 等 code 原样保留，页面据此分流刷新/重试）。
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }
  // 成功文案经注入的 t() 走 i18n 字典（zh/en 见 mm.budgets.saved/updated/
  // cleared）；message 传函数与账户归档同款——toast 时才求值，切语言后
  // 在途提交完成也按当前语言提示。保存/冲突逻辑不变。
  function setBudget(key, amountCents) { return commitBudget('setBudget', key, amountCents, () => t('mm.budgets.saved')); }
  function updateBudget(key, amountCents) { return commitBudget('updateBudget', key, amountCents, () => t('mm.budgets.updated')); }
  function clearBudget(key) { return commitBudget('clear', key, undefined, () => t('mm.budgets.cleared')); }

  // ---------- 预算提醒（80% 阈值站内提醒） ----------
  // 纯逻辑核心在 dist/budget-alerts.js（阈值判定/快照合并/已读与开关，老账本
  // 无 budgetAlerts 字段视为未开通）。与预算额度同一条提交通道：commit() →
  // ledger-committer → POST /api/ledger + expectedRevision；本模块不自行写、
  // 不绕过 inFlight 序列化——409/断网/校验失败一律保持 before。
  // markBudgetAlertRead 需要时间戳：now 由页面调用时给出（默认 Date.now()，
  // 不在纯核心里取——纯函数显式收 now 参数，见 dist/budget-alerts.js 头注）。
  function budgetAlertsApi() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    return (core && core.QingZhangBudgetAlerts) || null;
  }
  function requireBudgetAlertsApi() {
    const core = budgetAlertsApi();
    if (!core) throw Error('提醒模块未加载，请刷新后重试。');
    return core;
  }
  function listAlerts(transactions, now) {
    return requireBudgetAlertsApi().listAlerts(store.getState(), transactions, now);
  }
  function alertsUnreadCount(transactions, now) {
    return requireBudgetAlertsApi().unreadCount(store.getState(), transactions, now);
  }
  function alertsEnabled() { return requireBudgetAlertsApi().isEnabled(store.getState()); }
  // 开关：开启时立即以当前权威交易生成命中快照（在 mutate 内的 pending 副本
  // 上计算，仍是纯派生）；关闭保留已读与历史（不重复提醒已读项）。
  function setBudgetAlertsEnabled(enabled, options = {}) {
    const core = requireBudgetAlertsApi();
    return commit({
      mutate: pending => {
        const result = core.setEnabled(pending, enabled, pending.transactions, options.now instanceof Date ? options.now : new Date());
        pending.budgetAlerts = result.state.budgetAlerts;
      },
      // 文案经 t() 延迟求值（zh/en 见 budgets.alerts.enabled.saved/disabled.saved）。
      message: () => t(enabled ? 'budgets.alerts.enabled.saved' : 'budgets.alerts.disabled.saved'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }
  // 标记已读：幂等（重复标记 changed=false，不产生第二次 POST 副作用语义——
  // 由调用方决定是否跳过；本动作即使 changed=false 也走同一提交通道，保持
  // 「读状态写入 = 一次权威提交」的单一形状）。
  function markBudgetAlertRead(id, options = {}) {
    const core = requireBudgetAlertsApi();
    return commit({
      mutate: pending => {
        const result = core.markRead(pending, id, options.now instanceof Date ? options.now : new Date());
        pending.budgetAlerts = result.state.budgetAlerts;
      },
      message: () => t('budgets.alerts.read.saved'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }
  function markBudgetAlertsAllRead(options = {}) {
    const core = requireBudgetAlertsApi();
    return commit({
      mutate: pending => {
        const result = core.markAllRead(pending, options.now instanceof Date ? options.now : new Date());
        pending.budgetAlerts = result.state.budgetAlerts;
      },
      message: () => t('budgets.alerts.read.all.saved'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }

  // ---------- 预算 Scout（跨预算额度调整建议） ----------
  // 纯逻辑核心在 dist/budget-scout.js（历史口径复用 budget-stats
  // budgetComparison，建议生成/接受/忽略全部纯函数，老账本无 budgetScout
  // 字段视为空）。与预算额度同一条提交通道：commit() → ledger-committer →
  // POST /api/ledger + expectedRevision，单次 mutate 单次 POST（原子：
  // 接受即两条预算 + accepted 记录一起写，无部分写）；409/断网/校验失败
  // 一律保持 before。now 由页面调用时给出（默认 Date.now()，核心不藏
  // Date.now——纯函数显式收 now，见 dist/budget-scout.js 头注）。
  function budgetScoutApi() {
    const core = (typeof globalThis !== 'undefined' ? (globalThis.window || globalThis) : null);
    return (core && core.QingZhangBudgetScout) || null;
  }
  function requireBudgetScoutApi() {
    const core = budgetScoutApi();
    if (!core) throw Error('建议模块未加载，请刷新后重试。');
    return core;
  }
  // 建议列表：从当前权威 state 计算（只读，不产生任何提交）。
  function listBudgetScoutSuggestions(transactions, options = {}) {
    const now = options.now instanceof Date ? options.now : new Date();
    return requireBudgetScoutApi().buildSuggestions(store.getState(), transactions, now);
  }
  function isBudgetScoutDismissed(id) { return requireBudgetScoutApi().isDismissed(store.getState(), id); }
  // 接受：mutate 内在 pending 副本上调纯 acceptSuggestion——内置复核
  // （从 (pending, transactions, now) 重算并核对 id/adjustCents，建议过期
  // 即整单 throw，POST 都不会发出）；两条预算 + accepted 记录在返回的
  // 单一 state 里，一次 commit 落库。失败（409/复核/网络）保持 before。
  function acceptBudgetScout(suggestion, transactions, options = {}) {
    const core = requireBudgetScoutApi();
    const now = options.now instanceof Date ? options.now : new Date();
    return commit({
      mutate: pending => {
        const result = core.acceptSuggestion(pending, suggestion, transactions, now);
        pending.budgets = result.state.budgets;
        pending.budgetScout = result.state.budgetScout;
      },
      // 文案经 t() 延迟求值（zh/en 见 budgets.scout.accepted）。
      message: () => t('budgets.scout.accepted'),
    }).then(result => {
      if (result.ok) return result;
      // 失败统一 reject：错误已由 commitLedgerAction 的 onRejected 提示
      // （409 REVISION_CONFLICT 走既有存储警告条），复核过期文案原样透出。
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }
  // 忽略（保持现状）：只追加 dismissed 列表，绝不动预算（纯核心保证）；
  // 幂等重放 changed=false 也走同一提交（读状态写入 = 一次权威提交的
  // 单一形状，与 markBudgetAlertRead 同款）。
  function dismissBudgetScout(id, options = {}) {
    const core = requireBudgetScoutApi();
    const now = options.now instanceof Date ? options.now : new Date();
    return commit({
      mutate: pending => {
        const result = core.dismissSuggestion(pending, id, now);
        pending.budgetScout = result.state.budgetScout;
      },
      message: () => t('budgets.scout.dismissed'),
    }).then(result => {
      if (result.ok) return result;
      throw result.error || Error('保存失败，请稍候重试。');
    });
  }

  // ---------- Scout 信封（ledger.scout，不透明历史数据） ----------
  // 手动 Scout 写入桥（汇总读取 + 额度/用量/更正三个写动作）已随
  // Accounts Scout 并入 Budgets 移除：UI 不再写 ledger.scout。段本身保留
  // ——纯核心 dist/scout.js（QingZhangScout）与服务端/读取侧
  //（report-stats、server-ledger-validate）继续把盘上既有 scout 数据当
  // 不透明载荷宽容读取，历史数据原样保留，绝不迁移/清洗。

  return { toggleAccountHidden, deleteAccount, toggleCategoryHidden, setRuleDisabled, setClassifierThreshold, saveCategory, deleteRule, batchConfirm, previewImportUndo: previewImportUndoFor, undoImportBatches, listBudgets, listBudgetComparisonWithRefs, getBudget, setBudget, updateBudget, clearBudget, listAlerts, alertsUnreadCount, alertsEnabled, setBudgetAlertsEnabled, markBudgetAlertRead, markBudgetAlertsAllRead, listBudgetScoutSuggestions, isBudgetScoutDismissed, acceptBudgetScout, dismissBudgetScout };
}
