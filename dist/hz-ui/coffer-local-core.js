(function (root) {
  'use strict';

  // Shared, DOM-free rules for the first Coffer localdev slice.
  const ZERO_DECIMAL = new Set(['JPY', 'IDR']);
  const digitsFor = currency => ZERO_DECIMAL.has(currency) ? 0 : 2;
  function money(n, currency = 'CNY') {
    const code = /^[A-Z]{3}$/.test(currency) ? currency : 'CNY';
    const digits = digitsFor(code);
    const value = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(Number(n) || 0);
    return `${code} ${value}`;
  }
  function amountDigits(currency) { return digitsFor(currency); }
  function keypad(raw, key, currency = 'CNY') {
    let next = String(raw ?? '');
    if (key === 'del') return next.slice(0, -1);
    if (key === '.') {
      if (digitsFor(currency) === 0) return next;
      return next.includes('.') ? next : (next || '0') + '.';
    }
    if (!/^\d$/.test(key)) return next;
    const decimal = next.split('.')[1];
    if (decimal !== undefined && decimal.length >= digitsFor(currency)) return next;
    if (next.replace('.', '').length >= 9) return next;
    return next === '0' ? key : next + key;
  }
  function displayAmount(raw) {
    const parts = String(raw || '0').split('.');
    return Number(parts[0] || '0').toLocaleString('en-US') + (parts.length > 1 ? '.' + parts[1] : '');
  }
  function validateAmount(raw, currency = 'CNY') {
    const text = String(raw ?? '');
    if (!/^\d+(?:\.\d*)?$/.test(text)) return '请输入有效金额。';
    if (digitsFor(currency) === 0 && text.includes('.')) return `${currency} 不使用小数，请输入整数金额。`;
    if ((text.split('.')[1] || '').length > digitsFor(currency)) return `${currency} 最多 ${digitsFor(currency)} 位小数。`;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0 || value > 1e12) return '请输入大于零且不超过 1 万亿的金额。';
    return '';
  }

  // Writes use the same /api/ledger + expectedRevision protocol as the old UI.
  // The localdev server routes this protocol to its file ledger adapter.
  async function saveWithRevision({ snapshot, revision, authHeaders, fetchImpl = root.fetch }) {
    const document = { ...snapshot, format: 'qingzhang-backup', version: 2 };
    const response = await fetchImpl('/api/ledger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ expectedRevision: revision, ledger: document }),
    });
    if (response.status === 401) throw Error('登录已过期，请重新登录。');
    if (response.status === 409) {
      const data = await response.json().catch(() => ({}));
      const error = Error(data.message || '账本已在其他页面更新，请刷新核对后再保存。');
      error.code = 'REVISION_CONFLICT';
      throw error;
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(data.message || `账本保存失败（${response.status}），输入仍保留。`);
    }
    const data = await response.json();
    if (!Number.isInteger(data.revision) || data.revision !== revision + 1) throw Error('服务未确认保存版本，输入仍保留。');
    return data.revision;
  }

  // Home「Money in and out」纯函数：期间预设与粒度解析（DOM 无关，测试直接跑这里）。
  // dayOfMonth1 与 threeMonthsFrom 不依赖 ledger-core，方便 vm 环境单测。
  function dayOffsetByDays(date, n) {
    const d = new Date(date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function homePeriodRange(period, todayStr, custom = {}) {
    if (period === '15d') return { from: dayOffsetByDays(todayStr, -14), to: todayStr };
    if (period === 'month') return { from: todayStr.slice(0, 7) + '-01', to: todayStr };
    if (period === '3m') {
      const d = new Date(todayStr + 'T12:00:00');
      const first = new Date(d.getFullYear(), d.getMonth() - 2, 1); // 当月 1 日前推 2 个月
      return { from: `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-01`, to: todayStr };
    }
    if (period === 'custom') return { from: custom.from || '', to: custom.to || '' };
    return { from: '', to: '' }; // all
  }
  function resolveHomeUnit(unit, from, to) {
    const span = (Date.parse(to) - Date.parse(from)) / 86400000;
    // ledger-core 对 >730 天的 day 请求内部会翻转为 month（限流），锁定档也对齐这个行为。
    if (unit === 'day') return Number.isFinite(span) && span > 730 ? 'month' : 'day';
    if (unit === 'week' || unit === 'month') return unit;
    return Number.isFinite(span) && span <= 45 ? 'day' : Number.isFinite(span) && span <= 180 ? 'week' : 'month';
  }

  // Home「Money in and out」独立坐标、时间桶选择与浮层边界（DOM 无关）。
  // 收入与支出分别取自己的最大值；零值始终映射到共同的底部零线。
  // 单序列视图（money-in/money-out/balance）用 series 参数走带符号值域：
  // balance 由 homeBalanceSeries 逐桶累加 net 得到，可为负；值域取对称 bound，
  // 0 线固定在绘制带中央，负余额不会被 clamp 到零线以下。
  const SERIES_KEYS = { 'money-in':'income', 'money-out':'expense', 'balance':'net' };
  function homeTrendGeometry(points, { independent = false, showExpense = true, series = '', width = 600, height = 160 } = {}) {
    const bins = Array.isArray(points) ? points : [];
    const amount = (point, key) => {
      const value = Number(point?.[key]);
      return Number.isFinite(value) && value > 0 ? value : 0;
    };
    const signed = (point, key) => {
      const value = Number(point?.[key]);
      return Number.isFinite(value) ? value : 0;
    };
    const values = key => bins.map(point => amount(point, key));
    const incomeMax = Math.max(1, ...values('income'));
    const expenseMax = Math.max(1, ...values('expense'));
    const sharedMax = Math.max(1, ...values('income'), ...(showExpense ? values('expense') : []));
    const count = bins.length, denominator = Math.max(1, count - 1);
    const x = index => count ? index / denominator * width : 0;
    const y = (key, index) => {
      const max = independent ? (key === 'income' ? incomeMax : expenseMax) : sharedMax;
      return height - amount(bins[index], key) / max * (height - 8) - 4;
    };
    const seriesKey = SERIES_KEYS[series] || '';
    if (seriesKey) {
      // 带符号单序列值域：顶部 4、底部 height-4，与双轴视图绘制带一致；
      // 对称 bound 保证 0 在图内且正负两侧同时可见；全零/单桶序列退化为 ±1。
      const seriesValues = bins.map(point => signed(point, seriesKey));
      const seriesMax = seriesValues.reduce((acc, v) => Math.max(acc, v), 0);
      const seriesMin = seriesValues.reduce((acc, v) => Math.min(acc, v), 0);
      const seriesBound = Math.max(1, Math.abs(seriesMax), Math.abs(seriesMin));
      const seriesY = seriesValues.map(value => height - (value + seriesBound) / (2 * seriesBound) * (height - 8) - 4);
      return { incomeMax, expenseMax, sharedMax, count, x,
        seriesKey, seriesMax, seriesMin, seriesBound,
        seriesY, zeroY: (height - 4 + 4) / 2 };
    }
    return { incomeMax, expenseMax, sharedMax, count, x,
      incomeY: bins.map((_, index) => y('income', index)),
      expenseY: bins.map((_, index) => y('expense', index)),
      zeroY: height - 4,
    };
  }
  // Balance 视图余额序列：当前范围内从第一桶起逐桶累加 net（income-expense，ledger-core summary 同口径）。
  // 切换时间范围即切换累计口径（15d/月/3m 各自从各自第一桶起算），不回溯账本更早记录。
  function homeBalanceSeries(points) {
    const bins = Array.isArray(points) ? points : [];
    let running = 0;
    return bins.map((point, index) => {
      const income = Number(point?.income), expense = Number(point?.expense);
      if (Number.isFinite(income) && Number.isFinite(expense)) running += income - expense;
      return { ...point, net:running, index };
    });
  }
  function homeTrendBucketIndex(clientX, rect, count, width = 600) {
    if (!Number.isInteger(count) || count < 1 || !Number.isFinite(rect?.width) || rect.width <= 0) return -1;
    const ratio = (Number(clientX) - Number(rect.left || 0)) / rect.width;
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return -1;
    const x = ratio * width;
    if (count === 1) return 0;
    return Math.max(0, Math.min(count - 1, Math.round(x / width * (count - 1))));
  }
  function homeTrendKeyIndex(key, index, count) {
    if (key === 'Home') return 0;
    if (key === 'End') return Math.max(0, count - 1);
    if (key === 'ArrowLeft' || key === 'ArrowRight') return Math.max(0, Math.min(count - 1, index + (key === 'ArrowLeft' ? -1 : 1)));
    return -1;
  }
  function homeTrendTooltipPosition(pointerX, containerWidth, tooltipWidth, containerHeight = 0, pointerY = 0, tooltipHeight = 0) {
    const availableWidth = Math.max(0, Number(containerWidth) || 0);
    const width = Math.max(0, Math.min(Number(tooltipWidth) || 0, availableWidth));
    const left = Math.max(0, Math.min((Number(pointerX) || 0) + 12, availableWidth - width));
    const height = Math.max(0, Number(containerHeight) || 0);
    const top = Math.max(0, Math.min((Number(pointerY) || 0) - (Number(tooltipHeight) || 0) - 12, height - (Number(tooltipHeight) || 0)));
    return { left, top };
  }
  const MINUS = '\u2212'; // 真减号（与 hz-ui-app 的展示口径一致）
  function homeTrendReadout(point, currency = 'CNY', series = '') {
    if (!point || point.date === null || point.date === undefined || point.income === null || point.income === undefined
      || point.expense === null || point.expense === undefined || !Number.isFinite(Number(point.income)) || !Number.isFinite(Number(point.expense))) return null;
    const date = String(point.date);
    // 单序列视图：net 由调用方（homeBalanceSeries）注入；缺失时视为数据不完整，返回 null 而非编造 0。
    if (series === 'money-in') return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.income, currency) };
    if (series === 'money-out') return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.expense, currency) };
    if (series === 'balance') {
      if (point.net === null || point.net === undefined || !Number.isFinite(Number(point.net))) return null;
      return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.net, currency), netSigned:point.net >= 0 ? money(point.net, currency) : MINUS + money(Math.abs(point.net), currency) };
    }
    return { date, income:money(point.income, currency), expense:money(point.expense, currency) };
  }

  // Personal sorting rules: merchant means exactRules only, keyword means rules only.
  // These helpers never mutate their input; the UI applies the returned dictionaries
  // to commitCategory's pending copy and waits for its acknowledged revision.
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
  const normalizeRuleMatch = value => String(value ?? '').replace(/^`+/, '').replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const ruleDictionary = (rules, kind) => kind === 'merchant' ? rules.exactRules : rules.rules;
  function assertRuleKind(kind) {
    if (!['merchant', 'keyword'].includes(kind)) throw Error('Choose Exact shop or Keyword.');
  }
  function updateSortingRule(snapshot, draft) {
    const kind = draft?.kind, originalKind = draft?.originalKind || '', originalKey = String(draft?.originalKey || '');
    assertRuleKind(kind);
    if (originalKey) assertRuleKind(originalKind);
    const match = normalizeRuleMatch(draft?.match), category = String(draft?.category || '');
    if (!match) throw Error('Enter a shop name or keyword first.');
    if (!category.trim()) throw Error('Choose a valid personal category.');
    const exactRules = { ...(snapshot?.exactRules || {}) }, rules = { ...(snapshot?.rules || {}) };
    const next = { exactRules, rules };
    const source = originalKey ? ruleDictionary(next, originalKind) : null;
    if (originalKey && !own(source, originalKey)) throw Error('This rule no longer exists. Refresh and try again.');
    const target = ruleDictionary(next, kind);
    const conflict = Object.keys(target).find(key => normalizeRuleMatch(key) === match && !(originalKey && kind === originalKind && key === originalKey));
    if (conflict !== undefined) throw Error(`A ${kind === 'merchant' ? 'merchant' : 'keyword'} rule already matches “${conflict}”.`);
    if (originalKey) delete source[originalKey];
    // defineProperty also handles a literal "__proto__" as data, not as a prototype setter.
    Object.defineProperty(target, match, { value:category, enumerable:true, configurable:true, writable:true });
    return { ...snapshot, exactRules, rules };
  }
  function deleteSortingRule(snapshot, { kind, match } = {}) {
    assertRuleKind(kind);
    const exactRules = { ...(snapshot?.exactRules || {}) }, rules = { ...(snapshot?.rules || {}) };
    const dictionary = ruleDictionary({ exactRules, rules }, kind), key = String(match ?? '');
    if (!own(dictionary, key)) throw Error('This rule no longer exists. Refresh and try again.');
    delete dictionary[key];
    return { ...snapshot, exactRules, rules };
  }

  function migrationApi() {
    if (!root.QingZhangCategoryMigration) throw Error('Category mapping support is unavailable. Refresh and try again.');
    return root.QingZhangCategoryMigration;
  }
  function pendingCategoryMappings(report) {
    return (report?.categories || []).filter(row => ['deferred', 'unmapped'].includes(row.status)
      && ['expense', 'income'].includes(row.sourceFlow) && row.sourceCategory && Number(row.transactionCount) > 0);
  }
  function categoryMappingTargets(config, flow, storedCategories = []) {
    if (!['expense', 'income'].includes(flow)) return [];
    const M = migrationApi(), legacyMap = config?.legacyCategoryMap || {};
    return (config?.categories || []).filter(category => category?.flow === flow && category.label
      && category.hidden !== true && !M.BUSINESS_LABELS.has(category.label)
      && !(storedCategories || []).some(stored => stored?.flow === flow && stored?.label === category.label && stored.hidden === true)
      && !(flow === 'income' && category.label === '退款') && legacyMap[category.label] !== null);
  }
  function applyCategoryMappingSelection(snapshot, { sourceKey, target } = {}, config = {}) {
    const separator = String(sourceKey || '').indexOf('|');
    const flow = separator < 0 ? '' : sourceKey.slice(0, separator);
    const label = separator < 0 ? '' : sourceKey.slice(separator + 1);
    if (!['expense', 'income'].includes(flow) || !label) throw Error('This old category cannot be mapped as an ordinary income or expense.');
    const transactionCount = (snapshot?.transactions || []).filter(t => t?.flow === flow && t?.category === label).length;
    if (!transactionCount) throw Error('This old category has no transaction references and does not need a mapping.');
    const categories = (snapshot?.categories || []).map(category => ({ ...category }));
    const resolved = migrationApi().resolve({ label, flow }, config, categories);
    if (!['deferred', 'unmapped'].includes(resolved.status)) throw Error('This old category no longer needs a mapping. Refresh and try again.');
    const destination = categoryMappingTargets(config, flow, categories).find(category => category.label === target);
    if (!destination) throw Error('Choose a visible ordinary category with the same income or expense type.');
    const matches = categories.filter(category => category.flow === flow && category.label === label);
    if (matches.length > 1) throw Error('Duplicate stored categories need manual cleanup before a mapping can be saved.');
    const selected = matches[0];
    if (selected) selected.legacyCategoryMap = destination.label;
    else {
      const original = (snapshot.transactions || []).find(t => t?.flow === flow && t?.category === label);
      // An unregistered source still needs a valid backup row. Keep its original
      // label/flow and parent provenance; only the explicit user mapping is new.
      categories.push({ label, flow, parent:resolved.sourceParent || original?.parent || destination.parent || destination.label,
        keywords:[], hidden:false, legacyCategoryMap:destination.label });
    }
    return { ...snapshot, categories };
  }

  root.QingZhangCofferLocal = { money, amountDigits, keypad, displayAmount, validateAmount, saveWithRevision, homePeriodRange, resolveHomeUnit, dayOffsetByDays,
    homeTrendGeometry, homeTrendBucketIndex, homeTrendKeyIndex, homeTrendTooltipPosition, homeTrendReadout, homeBalanceSeries,
    normalizeRuleMatch, updateSortingRule, deleteSortingRule, pendingCategoryMappings, categoryMappingTargets, applyCategoryMappingSelection };
})(typeof window === 'undefined' ? globalThis : window);
