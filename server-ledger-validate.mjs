// server-ledger-validate.mjs — 账本文档的服务端结构校验。
// POST /api/ledger 与 POST /api/local-ledger 在写入存储（localdev 文件适配器 /
// 生产 Supabase ledger_documents）之前必须通过本校验：坏数据在服务端被拒绝，
// 而不是写坏账本。localdev 与生产 cloud 共用同一份校验。
// 范围（有意收窄）：只做结构/类型/长度/数组上限校验，不做业务校验——
// 不查日期语义、id 唯一性、账户/分类引用关系。未知额外字段一律忽略（向前兼容）。
// validateLedgerDocument(document) → { ok:true }
//                  或 { ok:false, errors:[{ path, message }] }，message 为中文。
//
// 长度上限必须 ≥ 客户端实际产出能力，否则合法新输入/导入会被整单 400（防误拒
// 优先级最高）。依据对两个前端的实测约束（dist/hz-ui/hz-ui-app.js 与 dist/app.js）：
//   - 记账表单：merchant maxlength=100、tags maxlength=200（可拆出 ≤100 项、
//     单项 ≤200）、note maxlength=2000；导入仅对 merchant slice(0,100)，其余
//     「交易地点/备注/标签/账户/一级分类/来源/目标币种/原始交易号」等单元格
//     原样装入（hz-ui-app.js:3482-3502、app.js:996）；批量加标签输入框无
//     maxlength（hz-ui-app.js:3153）；导入还会用「账户」单元格直接新建账户。
//   - 因此：单元格原样装入的自由文本字段统一 ≤2000（与表单 note 上限一致）；
//     应用自生成的 id/代号字段 ≤120（真实账本 id 最长 74，64 曾误拒，经确认
//     放宽到 120）；tags ≤1000 项、单项 ≤2000（表单能力 ≤100×≤200 的 10 倍，
//     覆盖导入单元格与批量输入；残余：单格 >1000 项或单项 >2000 字符仍拒，
//     彻底修复需客户端对无 maxlength 的输入加约束）。

// 错误收集上限：服务端只展示前 5 条，这里同时防止坏账本撑爆内存。
const MAX_ERRORS = 100;
// 数组上限，防止对账本文件膨胀攻击（超过 maxLedgerBytes 的请求在更早的字节
// 检查就被拒绝；这里约束每个数组自身的规模）。
const MAX_TRANSACTIONS = 200000;
const MAX_ACCOUNTS = 10000;
const MAX_CATEGORIES = 10000;
const MAX_LEDGER_TAGS = 10000;
const MAX_AMOUNT = 1e12;

// 单元格原样装入的自由文本字段统一 ≤2000（与表单 note maxlength=2000 一致）。
const MAX_TEXT = 2000;
// 应用自生成的 id/代号字段（非用户输入、非单元格）；真实数据最长 78（账户 id）。
const MAX_CODE = 120;
const MAX_TIME = 120;
const MAX_MERCHANT = 200; // 客户端两处均已限制 100（表单 maxlength 与导入 slice）。
const MAX_NOTE = 2000;    // 与表单 note maxlength=2000 一致。
const MAX_TAGS_ITEMS = 1000;
const MAX_TAG_LENGTH = 2000;

const FLOWS = ['income', 'expense', 'transfer', 'balance'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

// 交易上由导入单元格/账户名等原样装入的自由文本字段。
const TRANSACTION_TEXT_FIELDS = [
  'category', 'account', 'targetAccount', 'source', 'parent',
  'location', 'targetCurrency', 'externalId',
];
// 交易上由应用自生成的 id/代号字段（uid、导入批次、支付方式分组、时区等）。
const TRANSACTION_CODE_FIELDS = [
  'accountId', 'targetAccountId', 'importBatchId',
  'paymentMethodGroupKey', 'timezone', 'holdingProduct', 'reason',
];

const push = (errors, path, message) => {
  if (errors.length < MAX_ERRORS) errors.push({ path, message });
};

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

// 可选字段：undefined 与 null 都视为“未填写”（JSON 序列化不会产生 undefined，
// 应用数据里 null 表示无值），避免把空值误判为类型错误。
const isAbsent = value => value === undefined || value === null;

// 存在时必须是字符串且 ≤ maxLength；不存在（undefined/null）放行。
const optionalString = (errors, path, value, maxLength, message) => {
  if (isAbsent(value)) return;
  if (typeof value !== 'string' || value.length > maxLength) push(errors, path, message);
};

// 存在时必须是布尔值；不存在（undefined/null）放行。
const optionalBoolean = (errors, path, value, message) => {
  if (isAbsent(value)) return;
  if (typeof value !== 'boolean') push(errors, path, message);
};

// 存在时必须是有限数字（可选附加绝对值上限）；不存在放行。
const optionalNumber = (errors, path, value, message, absoluteMax) => {
  if (isAbsent(value)) return;
  const badType = typeof value !== 'number' || !Number.isFinite(value);
  if (badType || (absoluteMax !== undefined && Math.abs(value) >= absoluteMax)) push(errors, path, message);
};

const validateTransaction = (errors, transaction, index) => {
  const at = `transactions[${index}]`;
  if (!isPlainObject(transaction)) {
    push(errors, at, '交易必须是对象。');
    return;
  }
  if (typeof transaction.id !== 'string' || transaction.id.length === 0 || transaction.id.length > MAX_CODE) {
    push(errors, `${at}.id`, `id 必须是非空字符串且不超过 ${MAX_CODE} 字符。`);
  }
  if (isAbsent(transaction.date) || typeof transaction.date !== 'string' || !DATE_PATTERN.test(transaction.date)) {
    push(errors, `${at}.date`, 'date 必须是 YYYY-MM-DD 格式的字符串。');
  }
  optionalString(errors, `${at}.time`, transaction.time, MAX_TIME, `time 必须是字符串且不超过 ${MAX_TIME} 字符。`);
  if (typeof transaction.amount !== 'number' || !Number.isFinite(transaction.amount) || Math.abs(transaction.amount) >= MAX_AMOUNT) {
    push(errors, `${at}.amount`, 'amount 必须是有限数字且绝对值小于 1e12。');
  }
  if (!FLOWS.includes(transaction.flow)) {
    push(errors, `${at}.flow`, 'flow 必须是 income、expense、transfer 或 balance。');
  }
  if (typeof transaction.currency !== 'string' || !CURRENCY_PATTERN.test(transaction.currency)) {
    push(errors, `${at}.currency`, 'currency 必须是三位大写字母（如 CNY）。');
  }
  optionalString(errors, `${at}.merchant`, transaction.merchant, MAX_MERCHANT, `merchant 必须是字符串且不超过 ${MAX_MERCHANT} 字符。`);
  optionalString(errors, `${at}.note`, transaction.note, MAX_NOTE, `note 必须是字符串且不超过 ${MAX_NOTE} 字符。`);
  for (const field of TRANSACTION_TEXT_FIELDS) {
    optionalString(errors, `${at}.${field}`, transaction[field], MAX_TEXT, `必须是字符串且不超过 ${MAX_TEXT} 字符。`);
  }
  for (const field of TRANSACTION_CODE_FIELDS) {
    optionalString(errors, `${at}.${field}`, transaction[field], MAX_CODE, `必须是字符串且不超过 ${MAX_CODE} 字符。`);
  }
  const tags = transaction.tags;
  if (!isAbsent(tags)) {
    if (!Array.isArray(tags) || tags.length > MAX_TAGS_ITEMS) {
      push(errors, `${at}.tags`, `tags 必须是不超过 ${MAX_TAGS_ITEMS} 项的字符串数组。`);
    } else {
      for (let i = 0; i < tags.length; i++) {
        if (typeof tags[i] !== 'string' || tags[i].length > MAX_TAG_LENGTH) push(errors, `${at}.tags[${i}]`, `tags 每项必须是字符串且不超过 ${MAX_TAG_LENGTH} 字符。`);
      }
    }
  }
  const confidence = transaction.confidence;
  if (!isAbsent(confidence) && (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    push(errors, `${at}.confidence`, 'confidence 必须是 0 到 1 之间的数字。');
  }
  optionalBoolean(errors, `${at}.confirmed`, transaction.confirmed, 'confirmed 必须是布尔值。');
};

const validateAccount = (errors, account, index) => {
  const at = `accounts[${index}]`;
  if (!isPlainObject(account)) {
    push(errors, at, '账户必须是对象。');
    return;
  }
  if (typeof account.id !== 'string' || account.id.length === 0 || account.id.length > MAX_CODE) {
    push(errors, `${at}.id`, `id 必须是非空字符串且不超过 ${MAX_CODE} 字符。`);
  }
  // 表单账户名称 maxlength=60，但导入会用「账户」单元格原样新建账户（无上限），
  // 因此名称上限取自由文本同级（≤2000）而不是表单的 60。
  optionalString(errors, `${at}.name`, account.name, MAX_TEXT, `name 必须是字符串且不超过 ${MAX_TEXT} 字符。`);
  optionalString(errors, `${at}.currency`, account.currency, 3, 'currency 必须是三位大写字母（如 CNY）。');
  optionalString(errors, `${at}.kind`, account.kind, 32, 'kind 必须是字符串且不超过 32 字符。');
  optionalNumber(errors, `${at}.openingBalance`, account.openingBalance, 'openingBalance 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
  optionalBoolean(errors, `${at}.hidden`, account.hidden, 'hidden 必须是布尔值。');
};

const validateCategory = (errors, category, index) => {
  const at = `categories[${index}]`;
  if (!isPlainObject(category)) {
    push(errors, at, '分类必须是对象。');
    return;
  }
  // 分类只由表单编辑器（label/parent maxlength=40）与内置迁移配置产生，200 已是
  // 表单能力的 5 倍；description 为隐藏字段透传（无 maxlength），与自由文本同级。
  optionalString(errors, `${at}.label`, category.label, 200, 'label 必须是字符串且不超过 200 字符。');
  optionalString(errors, `${at}.flow`, category.flow, 32, 'flow 必须是字符串且不超过 32 字符。');
  optionalString(errors, `${at}.color`, category.color, 32, 'color 必须是字符串且不超过 32 字符。');
  optionalString(errors, `${at}.parent`, category.parent, 200, 'parent 必须是字符串且不超过 200 字符。');
  optionalString(errors, `${at}.description`, category.description, MAX_TEXT, `description 必须是字符串且不超过 ${MAX_TEXT} 字符。`);
  optionalNumber(errors, `${at}.order`, category.order, 'order 必须是数字。');
  optionalBoolean(errors, `${at}.hidden`, category.hidden, 'hidden 必须是布尔值。');
  const keywords = category.keywords;
  if (!isAbsent(keywords) && (!Array.isArray(keywords) || keywords.some(item => typeof item !== 'string'))) {
    push(errors, `${at}.keywords`, 'keywords 必须是字符串数组。');
  }
};

// rules/exactRules：字符串键 → 字符串值的映射对象。
const validateRuleMap = (errors, value, name) => {
  if (isAbsent(value)) return;
  if (!isPlainObject(value)) {
    push(errors, name, `${name} 必须是对象。`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (typeof value[key] !== 'string') push(errors, `${name}.${key}`, '规则值必须是字符串。');
  }
};

const MAX_QZ_LIST = 2000;
const MAX_QZ_MAP_KEYS = 2000;
const QZ_LANGUAGES = ['auto', 'en', 'zh'];
const QZ_THEMES = ['system', 'light', 'dark', 'contrast'];
const QZ_TEXT_SIZES = ['default', 'large', 'xl'];
const QZ_HOME_VIEWS = ['full', 'simple'];
const QZ_DIGESTS = ['off', 'weekly', 'monthly'];
const QZ_WALLET_STATUSES = ['none', 'active', 'unavailable'];
const QZ_IDENTITY_STATUSES = ['none', 'pending', 'verified'];

const optionalEnum = (errors, path, value, allowed, message) => {
  if (isAbsent(value)) return;
  if (!allowed.includes(value)) push(errors, path, message);
};

const optionalObject = (errors, path, value, message) => {
  if (isAbsent(value)) return false;
  if (!isPlainObject(value)) {
    push(errors, path, message);
    return false;
  }
  return true;
};

const optionalObjectList = (errors, path, value, maxLength = MAX_QZ_LIST) => {
  if (isAbsent(value)) return null;
  if (!Array.isArray(value) || value.length > maxLength) {
    push(errors, path, `必须是不超过 ${maxLength} 项的对象数组。`);
    return null;
  }
  for (let i = 0; i < value.length && errors.length < MAX_ERRORS; i++) {
    if (!isPlainObject(value[i])) push(errors, `${path}[${i}]`, '数组项必须是对象。');
  }
  return value;
};

// Reconciliation history and subscription decisions are private book records.
// Validate their actual fields without changing the shape of older backups.
const validDay = d => typeof d === 'string' && DATE_PATTERN.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
const validMoment = v => typeof v === 'string' && v.length <= MAX_TIME && Number.isFinite(Date.parse(v));
function validateBookRecords(errors, qz, section, key) {
  const prefix = 'qz.' + section;
  if (!optionalObject(errors, prefix, qz[section], '账本记录格式错误。')) return;
  const path = prefix + '.' + key;
  const list = optionalObjectList(errors, path, qz[section][key], section === 'subscriptions' ? MAX_QZ_LIST : 20000);
  if (!list) return;
  const ids = new Set();
  for (const [i,r] of list.entries()) {
    if (errors.length >= MAX_ERRORS) break;
    if (!isPlainObject(r)) continue;
    const at = path + '[' + i + ']';
    const string = (v, max = MAX_CODE) => typeof v === 'string' && v.length <= max;
    if (!r.id || !string(r.id) || ids.has(r.id) || !validDay(r.date) ||
        !string(r.accountId) || !string(r.currency,3) || !CURRENCY_PATTERN.test(r.currency)) {
      push(errors, at, '编号、账户、币种或日期无效。');
    }
    ids.add(r.id);
    if (section === 'reconciliation') {
      if (!['adjust','verify'].includes(r.type) || !r.accountId || r.month !== String(r.date).slice(0,7) ||
          !validMoment(r.at) || (r.undoneAt && !validMoment(r.undoneAt)) || !string(r.fingerprint) ||
          !Number.isFinite(r.actual) || Math.abs(r.actual) >= MAX_AMOUNT || !Number.isFinite(r.before) ||
          !string(r.note,200) || !string(r.entryId) || Boolean(r.entryId) !== (r.type === 'adjust')) {
        push(errors, at, '余额核对记录无效。');
      }
    } else if (!['ignored','cancelled'].includes(r.status) || !validDay(r.anchorDate) ||
        !r.anchorId || !string(r.anchorId,MAX_TEXT) || !string(r.name,MAX_TEXT) || !string(r.merchant,MAX_TEXT) ||
        !['weekly','monthly','quarterly','yearly'].includes(r.cadence) ||
        !Number.isFinite(r.amount) || r.amount <= 0 || r.amount >= MAX_AMOUNT ||
        (r.templateId && !string(r.templateId,MAX_TEXT)) || (r.previousEndDate && !validDay(r.previousEndDate)) ||
        (!isAbsent(r.pausedByCancellation) && typeof r.pausedByCancellation !== 'boolean')) {
      push(errors, at, '订阅处理记录无效。');
    }
  }
}

const validateQz = (errors, qz) => {
  if (isAbsent(qz)) return;
  if (!isPlainObject(qz)) {
    push(errors, 'qz', 'qz 必须是对象。');
    return;
  }
  validateBookRecords(errors, qz, 'reconciliation', 'history');
  validateBookRecords(errors, qz, 'subscriptions', 'items');
  if (!isAbsent(qz.version) && (!Number.isInteger(qz.version) || qz.version < 1 || qz.version > 1000)) {
    push(errors, 'qz.version', 'qz.version 必须是 1 到 1000 之间的正整数。');
  }
  if (optionalObject(errors, 'qz.profile', qz.profile, 'qz.profile 必须是对象。')) {
    const p = qz.profile;
    optionalString(errors, 'qz.profile.displayName', p.displayName, 200, 'displayName 必须是字符串且不超过 200 字符。');
    optionalString(errors, 'qz.profile.preferredName', p.preferredName, 200, 'preferredName 必须是字符串且不超过 200 字符。');
    optionalString(errors, 'qz.profile.country', p.country, 64, 'country 必须是字符串且不超过 64 字符。');
    optionalString(errors, 'qz.profile.city', p.city, 200, 'city 必须是字符串且不超过 200 字符。');
    optionalString(errors, 'qz.profile.plan', p.plan, 64, 'plan 必须是字符串且不超过 64 字符。');
    if (!isAbsent(p.homeCurrency) && (typeof p.homeCurrency !== 'string' || (p.homeCurrency !== '' && !CURRENCY_PATTERN.test(p.homeCurrency)))) {
      push(errors, 'qz.profile.homeCurrency', 'homeCurrency 必须是空字符串或三位大写字母（如 CNY）。');
    }
  }
  if (optionalObject(errors, 'qz.prefs', qz.prefs, 'qz.prefs 必须是对象。')) {
    const p = qz.prefs;
    optionalEnum(errors, 'qz.prefs.language', p.language, QZ_LANGUAGES, 'language 必须是 auto、en 或 zh。');
    optionalEnum(errors, 'qz.prefs.theme', p.theme, QZ_THEMES, 'theme 必须是 system、light、dark 或 contrast。');
    optionalEnum(errors, 'qz.prefs.textSize', p.textSize, QZ_TEXT_SIZES, 'textSize 必须是 default、large 或 xl。');
    optionalEnum(errors, 'qz.prefs.homeView', p.homeView, QZ_HOME_VIEWS, 'homeView 必须是 full 或 simple。');
    optionalBoolean(errors, 'qz.prefs.reduceMotion', p.reduceMotion, 'reduceMotion 必须是布尔值。');
    optionalBoolean(errors, 'qz.prefs.hideAmounts', p.hideAmounts, 'hideAmounts 必须是布尔值。');
    optionalBoolean(errors, 'qz.prefs.calmMode', p.calmMode, 'calmMode 必须是布尔值。');
    if (!isAbsent(p.weekStart) && (!Number.isInteger(p.weekStart) || p.weekStart < 0 || p.weekStart > 6)) {
      push(errors, 'qz.prefs.weekStart', 'weekStart 必须是 0 到 6 之间的整数。');
    }
  }
  if (optionalObject(errors, 'qz.notifications', qz.notifications, 'qz.notifications 必须是对象。')) {
    const n = qz.notifications;
    optionalObject(errors, 'qz.notifications.channels', n.channels, 'channels 必须是对象。');
    optionalObject(errors, 'qz.notifications.events', n.events, 'events 必须是对象。');
    optionalObject(errors, 'qz.notifications.quietHours', n.quietHours, 'quietHours 必须是对象。');
    optionalEnum(errors, 'qz.notifications.digest', n.digest, QZ_DIGESTS, 'digest 必须是 off、weekly 或 monthly。');
  }
  if (optionalObject(errors, 'qz.budgets', qz.budgets, 'qz.budgets 必须是对象。')) {
    const b = qz.budgets;
    optionalNumber(errors, 'qz.budgets.monthlyPlan', b.monthlyPlan, 'monthlyPlan 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
    optionalBoolean(errors, 'qz.budgets.rollover', b.rollover, 'rollover 必须是布尔值。');
    optionalObject(errors, 'qz.budgets.alerts', b.alerts, 'alerts 必须是对象。');
    if (optionalObject(errors, 'qz.budgets.categories', b.categories, 'categories 必须是对象。')) {
      const keys = Object.keys(b.categories);
      if (keys.length > MAX_QZ_MAP_KEYS) {
        push(errors, 'qz.budgets.categories', `categories 不能超过 ${MAX_QZ_MAP_KEYS} 项。`);
      } else {
        for (const key of keys) {
          const val = b.categories[key];
          if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) >= MAX_AMOUNT) {
            push(errors, 'qz.budgets.categories', '分类预算金额必须是有限数字且绝对值小于 1e12。');
            break;
          }
        }
      }
    }
  }
  if (optionalObject(errors, 'qz.wallet', qz.wallet, 'qz.wallet 必须是对象。')) {
    const w = qz.wallet;
    optionalEnum(errors, 'qz.wallet.status', w.status, QZ_WALLET_STATUSES, 'wallet.status 必须是 none、active 或 unavailable。');
    if (optionalObject(errors, 'qz.wallet.identity', w.identity, 'wallet.identity 必须是对象。')) {
      optionalEnum(errors, 'qz.wallet.identity.status', w.identity.status, QZ_IDENTITY_STATUSES, 'identity.status 必须是 none、pending 或 verified。');
      optionalString(errors, 'qz.wallet.identity.verifiedAt', w.identity.verifiedAt, MAX_TIME, `verifiedAt 必须是字符串且不超过 ${MAX_TIME} 字符。`);
      optionalString(errors, 'qz.wallet.identity.country', w.identity.country, 64, 'country 必须是字符串且不超过 64 字符。');
      optionalString(errors, 'qz.wallet.identity.method', w.identity.method, 64, 'method 必须是字符串且不超过 64 字符。');
    }
    const holdings = optionalObjectList(errors, 'qz.wallet.holdings', w.holdings);
    if (holdings) {
      for (let i = 0; i < holdings.length && errors.length < MAX_ERRORS; i++) {
        if (isPlainObject(holdings[i])) optionalNumber(errors, `qz.wallet.holdings[${i}].amount`, holdings[i].amount, 'amount 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      }
    }
    optionalObjectList(errors, 'qz.wallet.addresses', w.addresses);
    optionalObjectList(errors, 'qz.wallet.payments', w.payments);
    if (optionalObject(errors, 'qz.wallet.safety', w.safety, 'wallet.safety 必须是对象。')) {
      optionalNumber(errors, 'qz.wallet.safety.dailyLimit', w.safety.dailyLimit, 'dailyLimit 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      optionalBoolean(errors, 'qz.wallet.safety.holdNewAddresses', w.safety.holdNewAddresses, 'holdNewAddresses 必须是布尔值。');
      optionalBoolean(errors, 'qz.wallet.safety.passkeyEveryPayment', w.safety.passkeyEveryPayment, 'passkeyEveryPayment 必须是布尔值。');
    }
    optionalObject(errors, 'qz.wallet.rates', w.rates, 'wallet.rates 必须是对象。');
  }
  if (optionalObject(errors, 'qz.agent', qz.agent, 'qz.agent 必须是对象。')) {
    const a = qz.agent;
    optionalString(errors, 'qz.agent.name', a.name, 200, 'agent.name 必须是字符串且不超过 200 字符。');
    optionalBoolean(errors, 'qz.agent.enabled', a.enabled, 'agent.enabled 必须是布尔值。');
    if (optionalObject(errors, 'qz.agent.limits', a.limits, 'agent.limits 必须是对象。')) {
      optionalNumber(errors, 'qz.agent.limits.perPayment', a.limits.perPayment, 'perPayment 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      optionalNumber(errors, 'qz.agent.limits.perDay', a.limits.perDay, 'perDay 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      optionalNumber(errors, 'qz.agent.limits.perMonth', a.limits.perMonth, 'perMonth 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      optionalString(errors, 'qz.agent.limits.currency', a.limits.currency, 16, 'currency 必须是字符串且不超过 16 字符。');
    }
    optionalObject(errors, 'qz.agent.askFirst', a.askFirst, 'agent.askFirst 必须是对象。');
    optionalObject(errors, 'qz.agent.mayDo', a.mayDo, 'agent.mayDo 必须是对象。');
    optionalObjectList(errors, 'qz.agent.payees', a.payees);
    optionalObjectList(errors, 'qz.agent.activity', a.activity);
    optionalObjectList(errors, 'qz.agent.approvals', a.approvals);
    optionalObjectList(errors, 'qz.agent.chat', a.chat);
    if (optionalObject(errors, 'qz.agent.wallet', a.wallet, 'agent.wallet 必须是对象。')) {
      optionalNumber(errors, 'qz.agent.wallet.balance', a.wallet.balance, 'balance 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
      optionalString(errors, 'qz.agent.wallet.token', a.wallet.token, 32, 'token 必须是字符串且不超过 32 字符。');
      optionalString(errors, 'qz.agent.wallet.network', a.wallet.network, 64, 'network 必须是字符串且不超过 64 字符。');
      optionalObjectList(errors, 'qz.agent.wallet.history', a.wallet.history);
    }
  }
  if (optionalObject(errors, 'qz.family', qz.family, 'qz.family 必须是对象。')) {
    const juniors = optionalObjectList(errors, 'qz.family.juniors', qz.family.juniors);
    if (juniors) {
      for (let i = 0; i < juniors.length && errors.length < MAX_ERRORS; i++) {
        const child = juniors[i];
        if (!isPlainObject(child)) continue;
        optionalNumber(errors, `qz.family.juniors[${i}].balance`, child.balance, 'balance 必须是有限数字且绝对值小于 1e12。', MAX_AMOUNT);
        optionalObjectList(errors, `qz.family.juniors[${i}].goals`, child.goals);
        optionalObjectList(errors, `qz.family.juniors[${i}].requests`, child.requests);
        optionalObjectList(errors, `qz.family.juniors[${i}].history`, child.history);
      }
    }
  }
  if (optionalObject(errors, 'qz.privacy', qz.privacy, 'qz.privacy 必须是对象。')) {
    optionalObject(errors, 'qz.privacy.defaults', qz.privacy.defaults, 'privacy.defaults 必须是对象。');
    optionalObjectList(errors, 'qz.privacy.links', qz.privacy.links);
    optionalObjectList(errors, 'qz.privacy.requests', qz.privacy.requests);
    optionalObjectList(errors, 'qz.privacy.log', qz.privacy.log);
  }
  if (optionalObject(errors, 'qz.security', qz.security, 'qz.security 必须是对象。')) {
    optionalObjectList(errors, 'qz.security.passkeys', qz.security.passkeys);
    optionalObjectList(errors, 'qz.security.sessions', qz.security.sessions);
    optionalObjectList(errors, 'qz.security.recoveryContacts', qz.security.recoveryContacts);
    optionalBoolean(errors, 'qz.security.twoStep', qz.security.twoStep, 'twoStep 必须是布尔值。');
    optionalBoolean(errors, 'qz.security.loginAlerts', qz.security.loginAlerts, 'loginAlerts 必须是布尔值。');
  }
  if (optionalObject(errors, 'qz.billing', qz.billing, 'qz.billing 必须是对象。')) {
    optionalString(errors, 'qz.billing.plan', qz.billing.plan, 64, 'billing.plan 必须是字符串且不超过 64 字符。');
    optionalString(errors, 'qz.billing.cycle', qz.billing.cycle, 64, 'billing.cycle 必须是字符串且不超过 64 字符。');
    optionalObject(errors, 'qz.billing.method', qz.billing.method, 'billing.method 必须是对象。');
    optionalObjectList(errors, 'qz.billing.invoices', qz.billing.invoices);
  }
  if (optionalObject(errors, 'qz.onboarding', qz.onboarding, 'qz.onboarding 必须是对象。')) {
    const o = qz.onboarding;
    optionalBoolean(errors, 'qz.onboarding.done', o.done, 'onboarding.done 必须是布尔值。');
    optionalNumber(errors, 'qz.onboarding.step', o.step, 'onboarding.step 必须是有限数字。', 1000);
    if (!isAbsent(o.reasons)) {
      if (!Array.isArray(o.reasons) || o.reasons.length > 100 || o.reasons.some(item => typeof item !== 'string' || item.length > MAX_CODE)) {
        push(errors, 'qz.onboarding.reasons', 'onboarding.reasons 必须是字符串数组。');
      }
    }
    optionalObject(errors, 'qz.onboarding.region', o.region, 'onboarding.region 必须是对象。');
    optionalObject(errors, 'qz.onboarding.look', o.look, 'onboarding.look 必须是对象。');
    optionalObject(errors, 'qz.onboarding.privacy', o.privacy, 'onboarding.privacy 必须是对象。');
    optionalObject(errors, 'qz.onboarding.agent', o.agent, 'onboarding.agent 必须是对象。');
    optionalString(errors, 'qz.onboarding.finishedAt', o.finishedAt, MAX_TIME, `finishedAt 必须是字符串且不超过 ${MAX_TIME} 字符。`);
  }
  if (optionalObject(errors, 'qz.inbox', qz.inbox, 'qz.inbox 必须是对象。')) {
    for (const key of ['read', 'dismissed']) {
      if (optionalObject(errors, `qz.inbox.${key}`, qz.inbox[key], `inbox.${key} 必须是对象。`) && Object.keys(qz.inbox[key]).length > MAX_QZ_MAP_KEYS) {
        push(errors, `qz.inbox.${key}`, `inbox.${key} 不能超过 ${MAX_QZ_MAP_KEYS} 项。`);
      }
    }
  }
  if (optionalObject(errors, 'qz.fx', qz.fx, 'qz.fx 必须是对象。')) {
    optionalString(errors, 'qz.fx.base', qz.fx.base, 16, 'fx.base 必须是字符串且不超过 16 字符。');
    optionalString(errors, 'qz.fx.updatedAt', qz.fx.updatedAt, MAX_TIME, `fx.updatedAt 必须是字符串且不超过 ${MAX_TIME} 字符。`);
    if (optionalObject(errors, 'qz.fx.rates', qz.fx.rates, 'fx.rates 必须是对象。')) {
      const codes = Object.keys(qz.fx.rates);
      if (codes.length > 500) {
        push(errors, 'qz.fx.rates', 'fx.rates 不能超过 500 项。');
      } else {
        for (const code of codes) {
          const rate = qz.fx.rates[code];
          if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate >= MAX_AMOUNT) {
            push(errors, 'qz.fx.rates', '汇率必须是大于 0 且小于 1e12 的有限数字。');
            break;
          }
        }
      }
    }
  }
  optionalObjectList(errors, 'qz.connections', qz.connections);
  if (optionalObject(errors, 'qz.recent', qz.recent, 'qz.recent 必须是对象。')) {
    const searches = qz.recent.searches;
    if (!isAbsent(searches)) {
      if (!Array.isArray(searches) || searches.length > 200 || searches.some(item => typeof item !== 'string' || item.length > 500)) {
        push(errors, 'qz.recent.searches', 'recent.searches 必须是不超过 200 项的字符串数组。');
      }
    }
  }
};

export function validateLedgerDocument(document) {
  const errors = [];
  if (!isPlainObject(document)) {
    return { ok: false, errors: [{ path: 'document', message: '账本必须是 JSON 对象。' }] };
  }
  if (document.format !== 'qingzhang-backup') {
    push(errors, 'format', 'format 必须为字符串 "qingzhang-backup"。');
  }
  if (document.version !== 2) {
    push(errors, 'version', 'version 必须为数字 2。');
  }
  const transactions = document.transactions;
  if (!Array.isArray(transactions)) {
    push(errors, 'transactions', 'transactions 必须是数组。');
  } else {
    if (transactions.length > MAX_TRANSACTIONS) push(errors, 'transactions', `transactions 不能超过 ${MAX_TRANSACTIONS} 条。`);
    for (let i = 0; i < transactions.length && errors.length < MAX_ERRORS; i++) {
      validateTransaction(errors, transactions[i], i);
    }
  }
  const accounts = document.accounts;
  if (!Array.isArray(accounts)) {
    push(errors, 'accounts', 'accounts 必须是数组。');
  } else {
    if (accounts.length > MAX_ACCOUNTS) push(errors, 'accounts', `accounts 不能超过 ${MAX_ACCOUNTS} 项。`);
    for (let i = 0; i < accounts.length && errors.length < MAX_ERRORS; i++) {
      validateAccount(errors, accounts[i], i);
    }
  }
  const categories = document.categories;
  if (!Array.isArray(categories)) {
    push(errors, 'categories', 'categories 必须是数组。');
  } else {
    if (categories.length > MAX_CATEGORIES) push(errors, 'categories', `categories 不能超过 ${MAX_CATEGORIES} 项。`);
    for (let i = 0; i < categories.length && errors.length < MAX_ERRORS; i++) {
      validateCategory(errors, categories[i], i);
    }
  }
  validateRuleMap(errors, document.rules, 'rules');
  validateRuleMap(errors, document.exactRules, 'exactRules');
  if (!isAbsent(document.fallbackByFlow) && !isPlainObject(document.fallbackByFlow)) {
    push(errors, 'fallbackByFlow', 'fallbackByFlow 必须是对象。');
  }
  // 顶层宽松集合：只要求是数组（tags 另有上限），不深检内部结构。
  for (const name of ['tags', 'templates', 'queries', 'importBatches', 'statementLinks']) {
    const value = document[name];
    if (isAbsent(value)) continue;
    if (!Array.isArray(value)) push(errors, name, `${name} 必须是数组。`);
    else if (name === 'tags' && value.length > MAX_LEDGER_TAGS) push(errors, name, `tags 不能超过 ${MAX_LEDGER_TAGS} 项。`);
  }
  validateQz(errors, document.qz);
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
