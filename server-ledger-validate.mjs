// server-ledger-validate.mjs — 账本文档的服务端结构校验。
// POST /api/ledger 与 POST /api/local-ledger 在写入存储（localdev 文件适配器 /
// 生产 Supabase ledger_documents）之前必须通过本校验：坏数据在服务端被拒绝，
// 而不是写坏账本。localdev 与生产 cloud 共用同一份校验。
// 范围（有意收窄）：只做结构/类型/长度/数组上限校验，不做业务校验——
// 不查日期语义、id 唯一性、账户/分类引用关系。未知额外字段一律忽略（向前兼容）。
// 唯一超出纯类型检查的例外：预算记录按 month|categoryId|currency 组合去重
// （该组合即 dist/budgets.js 的存储键，重复会破坏其键唯一性前提，见 validateBudget）；
// 预算提醒快照与 Scout 记录按 id 去重（同属幂等前提，见 validateBudgetAlerts/
// validateBudgetScout）。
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

// 分类图标的唯一规范化权威是客户端核心 dist/hz-ui/coffer-local-core.js
// （221 素材白名单 / 字素切分 / PNG 结构解码只此一份）。side-effect 载入
// 该经典脚本：Node 下挂到 globalThis.QingZhangCofferLocal，服务端不复制规则。
import './dist/hz-ui/coffer-local-core.js';

// 错误收集上限：服务端只展示前 5 条，这里同时防止坏账本撑爆内存。
const MAX_ERRORS = 100;
// 数组上限，防止对账本文件膨胀攻击（超过 maxLedgerBytes 的请求在更早的字节
// 检查就被拒绝；这里约束每个数组自身的规模）。
const MAX_TRANSACTIONS = 200000;
const MAX_ACCOUNTS = 10000;
const MAX_CATEGORIES = 10000;
const MAX_LEDGER_TAGS = 10000;
// 预算数组上限，与账户/分类同级（合法预算数 ≤ 月份×分类×币种组合数，量级远小于此）。
const MAX_BUDGETS = 10000;
const MAX_AMOUNT = 1e12;
// 预算整数分上限：与账本金额上限（绝对值 < 1e12 元）同口径换算成分
// （dist/budgets.js 的 MAX_AMOUNT_CENTS）。0 分是合法额度。
const MAX_BUDGET_AMOUNT_CENTS = 1e14;
// 单元格原样装入的自由文本字段统一 ≤2000（与表单 note maxlength=2000 一致）。
const MAX_TEXT = 2000;
// 应用自生成的 id/代号字段（非用户输入、非单元格）；真实数据最长 78（账户 id）。
const MAX_CODE = 120;
const MAX_TIME = 120;
const MAX_MERCHANT = 200; // 客户端两处均已限制 100（表单 maxlength 与导入 slice）。
const MAX_NOTE = 2000;    // 与表单 note maxlength=2000 一致。
// 预算分类 id 上限：categoryId 是支出分类标签（可导入，同 categories[].label
// 语义），不是应用生成的 id——200 与 label 校验同级；''（未分类）合法。
const MAX_BUDGET_CATEGORY_ID = 200;
const MAX_TAGS_ITEMS = 1000;
const MAX_TAG_LENGTH = 2000;

const FLOWS = ['income', 'expense', 'transfer', 'balance'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-\d{2}$/; // 预算月份：4 位年 + 2 位月，01-12 另做数值检查。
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

// 分类图标（可选 category.icon）：缺席/null/空串沿用既有约定（老账本与
// 自动图标）；任何非空值必须经 normalizeCategoryIcon 规范化且结果非空，
// 即只接受核心素材表内的 lucide:<slug>、custom:<单个可见字素>，或结构
// 合法且 ≤64px 的 data:image/png;base64 缩略图。其他 scheme、伪 base64、
// 多字素与未登记 slug 一律拒绝，防止账本存进无法渲染/超大的载荷。
const MAX_CATEGORY_ICON = 32768;
const normalizeCategoryIcon = globalThis.QingZhangCofferLocal?.normalizeCategoryIcon;
const validateCategoryIcon = (errors, path, icon) => {
  if (isAbsent(icon) || icon === '') return;
  const fail = message => push(errors, path, message);
  if (typeof icon !== 'string') return fail('icon 必须是字符串。');
  if (icon.length > MAX_CATEGORY_ICON) return fail(`icon 不能超过 ${MAX_CATEGORY_ICON} 字符。`);
  const normalized = typeof normalizeCategoryIcon === 'function' ? normalizeCategoryIcon(icon) : '';
  if (!normalized) fail('icon 必须是受支持的 lucide 素材、单个可见字符或合法 PNG 缩略图。');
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
  validateCategoryIcon(errors, `${at}.icon`, category.icon);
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

// 个人规则启停标记（账本顶层 disabledRules，dist/hz-ui/coffer-local-core.js
// setRuleDisabled/isRuleDisabled）：{ merchant: { [match]: true }, keyword: { … } }。
// 老账本缺席/null = 全部启用，放行（与 budgets 同一兼容模式）。只做结构校验：
//   - disabledRules 必须是对象；桶只允许 merchant/keyword 两个键；
//   - 每个桶必须是对象，值只允许布尔 true（停用标记；启用 = 移除键，false
//     不是本模块产出的形态，整单拒绝防写坏账本）；
//   - match 键是 normalizeRuleMatch 后的商户/关键词（≤MAX_TEXT，与规则字典
//     键同口径；不查规则是否存在——引用一致性由客户端 pruneDisabledRules 保证）。
const MAX_DISABLED_RULE_MARKS = 10000;
const validateDisabledRules = (errors, disabledRules) => {
  if (!isPlainObject(disabledRules)) {
    push(errors, 'disabledRules', 'disabledRules 必须是对象。');
    return;
  }
  for (const kind of Object.keys(disabledRules)) {
    const at = `disabledRules.${kind}`;
    if (!['merchant', 'keyword'].includes(kind)) {
      push(errors, at, 'disabledRules 只允许 merchant 与 keyword 两类规则桶。');
      continue;
    }
    const bucket = disabledRules[kind];
    if (isAbsent(bucket)) continue;
    if (!isPlainObject(bucket)) {
      push(errors, at, `${kind} 停用标记必须是对象。`);
      continue;
    }
    const keys = Object.keys(bucket);
    if (keys.length > MAX_DISABLED_RULE_MARKS) push(errors, at, `${kind} 停用标记不能超过 ${MAX_DISABLED_RULE_MARKS} 项。`);
    for (const key of keys) {
      if (key.length > MAX_TEXT) push(errors, `${at}.${key}`, `停用标记的规则键不能超过 ${MAX_TEXT} 字符。`);
      if (bucket[key] !== true) push(errors, `${at}.${key}`, '停用标记的值必须是布尔 true（启用请移除该键）。');
    }
  }
};

// 分类器置信度阈值（账本顶层 classifierSettings，dist/classifier.js create）：
// { threshold: 0.5..0.95 }。老账本缺席/null = 默认 .82，放行。threshold 缺席/null
// 同样放行（读取侧回落默认）；存在时必须是 [0.5, 0.95] 内的有限数字，越界/
// 非数字整单拒绝（与滑杆 min=50 max=95 端到端一致）。
const validateClassifierSettings = (errors, classifierSettings) => {
  if (!isPlainObject(classifierSettings)) {
    push(errors, 'classifierSettings', 'classifierSettings 必须是对象。');
    return;
  }
  const threshold = classifierSettings.threshold;
  if (isAbsent(threshold)) return;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0.5 || threshold > 0.95) {
    push(errors, 'classifierSettings.threshold', 'threshold 必须是 0.5 到 0.95 之间的数字。');
  }
};

// 预算记录：{ month, categoryId, currency, amountCents }，位于账本顶层 budgets 数组
// （随 qingzhang-backup v2 一起保存；老账本没有该字段 → 视为无预算，放行）。
// 与 dist/budgets.js 的合法记录形态对齐，但只做结构校验、不规范化：
// 预算模块读取时会 trim/大写化并跳过损坏记录（宽容），服务端写入口把坏形态
// 整单拒绝（防写坏账本），两侧以「结构合法性」为公共边界。
//   - month：严格 YYYY-MM（且月份 01-12）；categoryId：字符串 ≤MAX_BUDGET_CATEGORY_ID
//     字符，空字符串 '' 合法（显式表示「未分类」，与统计层 budget-stats.js
//     的未分类分桶和预算页下拉哨兵端到端一致；字段缺失/null/非字符串拒绝）；
//     上限取标签语义（分类是可导入标签，同 categories[].label 的 200）而不是
//     生成 id 的 MAX_CODE——预算键读取时会 trim，服务端不规范化；
//     currency：三位大写字母（预算模块会大写化，服务端只做结构校验）；
//     amountCents：非负整数且 < 1e14（0 分合法）。
//   - 同一 (month, categoryId, currency) 组合不得重复：这是唯一超出纯类型检查
//     的一条（该组合即预算存储键，重复会破坏键唯一性）；键拼接方式与
//     dist/budgets.js keyOf 一致（`${month}|${categoryId}|${currency}`），重复时
//     path 指向后出现的那条。categoryId 是不透明字符串：不校验分类是否存在
//     （引用检查在页面层）。
const validateBudget = (errors, budget, index, seenKeys) => {
  const at = `budgets[${index}]`;
  if (!isPlainObject(budget)) {
    push(errors, at, '预算必须是对象。');
    return;
  }
  // 三个键字段先各自做结构校验；全部合法才参与键唯一性检查（坏记录已有
  // 各自的类型错误，不让其字符串化后的伪键干扰重复判定）。
  let keyValid = true;
  const month = budget.month;
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) {
    push(errors, `${at}.month`, 'month 必须是 YYYY-MM 格式的字符串。');
    keyValid = false;
  } else {
    const monthNumber = Number(month.slice(5));
    if (monthNumber < 1 || monthNumber > 12) {
      push(errors, `${at}.month`, 'month 的月份必须是 01 到 12。');
      keyValid = false;
    }
  }
  const categoryId = budget.categoryId;
  if (typeof categoryId !== 'string' || categoryId.length > MAX_BUDGET_CATEGORY_ID) {
    push(errors, `${at}.categoryId`, `categoryId 必须是字符串（空字符串表示未分类）且不超过 ${MAX_BUDGET_CATEGORY_ID} 字符。`);
    keyValid = false;
  }
  const currency = budget.currency;
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
    push(errors, `${at}.currency`, 'currency 必须是三位大写字母（如 CNY）。');
    keyValid = false;
  }
  if (!Number.isInteger(budget.amountCents) || budget.amountCents < 0 || budget.amountCents >= MAX_BUDGET_AMOUNT_CENTS) {
    push(errors, `${at}.amountCents`, 'amountCents 必须是非负整数且小于 1e14。');
  }
  if (keyValid) {
    const key = `${month}|${categoryId}|${currency}`;
    if (seenKeys.has(key)) {
      push(errors, at, '预算的 month、categoryId、currency 组合不得重复。');
    } else {
      seenKeys.add(key);
    }
  }
};

// 预算提醒（dist/budget-alerts.js）状态：账本顶层 budgetAlerts 对象
//   { enabled: Boolean, reads: { [alertId]: ISO 串 }, alerts: [快照] }，
// 随 qingzhang-backup v2 一起保存；老账本没有该字段 → 视为未开通，放行
//（与 budgets 的老账本兼容同一模式）。与 dist/budget-alerts.js 的合法形态
// 对齐，只做结构校验、不规范化：
//   - enabled：存在时必须是布尔；
//   - reads：存在时必须是对象（map 形状，键为提醒 id 字符串、值为 ISO
//     8601 时间串，长度 ≤ MAX_TIME），键本身不再深解（提醒 id 是客户端
//     生成的 JSON 编码串，形状由生成方保证，服务端只防写坏账本）；
//   - alerts：存在时必须是 ≤MAX_BUDGET_ALERTS 项的数组，每项
//     { id, month, categoryId, currency, budgetCents, spentCents }：
//     id 非空字符串 ≤MAX_CODE；month/categoryId/currency 与预算记录同
//     规则（YYYY-MM、'' 合法的标签语义 ≤200、三位大写）；budgetCents/
//     spentCents 非负整数且 < 1e14（禁止浮点，预算口径整数分）；
//   - 同一 id 不得重复出现（同预算键唯一性：id 是快照身份，重复破坏
//     markRead 的幂等前提）；键不查 month/categoryId/currency 组合
//    （id 编码了组合，id 唯一即组合唯一）。
const MAX_BUDGET_ALERTS = 10000;
const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// 预算 Scout（dist/budget-scout.js）记录：账本顶层 budgetScout 对象
//   { dismissed: [{ id, dismissedAt }], accepted: [{ id, acceptedAt, adjustCents }] }
// 随 qingzhang-backup v2 一起保存；老账本没有该字段 → 空（无已忽略/已接受
// 记录），放行（与 budgets/budgetAlerts 的老账本兼容同一模式）。只做结构
// 校验、不规范化（与 validateBudget/validateBudgetAlerts 同一公共边界）：
//   - dismissed/accepted：存在时必须是 ≤MAX_BUDGET_SCOUT_ITEMS 项的数组，
//     每项 { id, dismissedAt/acceptedAt, adjustCents(仅 accepted) }；
//   - id：非空字符串 ≤MAX_CODE（建议 id 是客户端生成的 JSON 编码串，
//     形状由生成方保证，服务端只防写坏账本）；
//   - dismissedAt/acceptedAt：ISO 8601 时间串（≤MAX_TIME）；
//   - adjustCents（accepted 项）：非负整数且 < 1e14（预算口径整数分）；
//   - 同一 id 在同一数组内不得重复（重复破坏 dismiss/accept 的幂等前提）；
//     dismissed 与 accepted 之间允许同 id 出现（客户端 buildSuggestions 双向
//     排除，语义无害），不视为错误。
const MAX_BUDGET_SCOUT_ITEMS = 10000;
const validateBudgetScoutEntry = (errors, entry, index, at, timeField, withAdjustCents, seenIds) => {
  if (!isPlainObject(entry)) {
    push(errors, at, '记录必须是对象。');
    return;
  }
  const id = entry.id;
  let idValid = true;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_CODE) {
    push(errors, `${at}.id`, `id 必须是非空字符串且不超过 ${MAX_CODE} 字符。`);
    idValid = false;
  }
  const atTime = entry[timeField];
  if (typeof atTime !== 'string' || !ISO_TIME_PATTERN.test(atTime) || atTime.length > MAX_TIME) {
    push(errors, `${at}.${timeField}`, `${timeField} 必须是 ISO 8601 格式的字符串。`);
  }
  if (withAdjustCents) {
    if (!Number.isInteger(entry.adjustCents) || entry.adjustCents < 0 || entry.adjustCents >= MAX_BUDGET_AMOUNT_CENTS) {
      push(errors, `${at}.adjustCents`, 'adjustCents 必须是非负整数且小于 1e14。');
    }
  }
  if (idValid) {
    if (seenIds.has(id)) {
      push(errors, at, '记录的 id 不得重复。');
    } else {
      seenIds.add(id);
    }
  }
};
const validateBudgetScout = (errors, budgetScout) => {
  if (!isPlainObject(budgetScout)) {
    push(errors, 'budgetScout', 'budgetScout 必须是对象。');
    return;
  }
  const dismissed = budgetScout.dismissed;
  if (!isAbsent(dismissed)) {
    if (!Array.isArray(dismissed)) {
      push(errors, 'budgetScout.dismissed', 'dismissed 必须是数组。');
    } else {
      if (dismissed.length > MAX_BUDGET_SCOUT_ITEMS) push(errors, 'budgetScout.dismissed', `dismissed 不能超过 ${MAX_BUDGET_SCOUT_ITEMS} 项。`);
      const seenIds = new Set();
      for (let i = 0; i < dismissed.length && errors.length < MAX_ERRORS; i++) {
        validateBudgetScoutEntry(errors, dismissed[i], i, `budgetScout.dismissed[${i}]`, 'dismissedAt', false, seenIds);
      }
    }
  }
  const accepted = budgetScout.accepted;
  if (!isAbsent(accepted)) {
    if (!Array.isArray(accepted)) {
      push(errors, 'budgetScout.accepted', 'accepted 必须是数组。');
    } else {
      if (accepted.length > MAX_BUDGET_SCOUT_ITEMS) push(errors, 'budgetScout.accepted', `accepted 不能超过 ${MAX_BUDGET_SCOUT_ITEMS} 项。`);
      const seenIds = new Set();
      for (let i = 0; i < accepted.length && errors.length < MAX_ERRORS; i++) {
        validateBudgetScoutEntry(errors, accepted[i], i, `budgetScout.accepted[${i}]`, 'acceptedAt', true, seenIds);
      }
    }
  }
};

// Scout 虚拟额度（dist/scout.js，与真实账户/交易/分类预算完全独立）：
// 账本顶层 scout 对象 { currency:'CNY', quotaCents:null|整数分, entries:[…] }，
// 随 qingzhang-backup v2 一起保存；老账本没有该字段 → 视为额度未设置 +
// 空用量，放行（与 budgets/budgetAlerts 的老账本兼容同一模式）。只做结构
// 校验、不规范化（与 validateBudget/validateBudgetAlerts 同一公共边界）：
//   - currency：必须恰为 'CNY'（Scout 是人民币虚拟额度，无换汇）；
//   - quotaCents：null（额度未设置，合法）或非负安全整数且 <1e14
//    （0 分是合法额度；禁止浮点）；
//   - entries：≤MAX_SCOUT_ENTRIES 项的数组，每项 { id, date, amountCents,
//     note?, createdAt, updatedAt? }：
//       id：非空字符串 ≤MAX_CODE（客户端生成的 JSON 编码串，形状由生成
//       方保证，服务端只防写坏账本）；同一 id 不得重复（重复破坏
//       correctEntry 的定位与去重前提），path 指向后出现的那条；
//       date：YYYY-MM-DD 且必须是真实日历日期（2026-02-30 拒绝；UTC
//       口径往返核对，与 dist/scout.js normalizeDate 同判定）；
//       amountCents：正安全整数且 <1e14（0 分不是合法用量）；
//       note：可选字符串 ≤MAX_NOTE（与自由文本上限一致）；
//       createdAt：ISO 8601 时间串（≤MAX_TIME）；updatedAt 可选同规则。
const MAX_SCOUT_ENTRIES = 10000;
const isRealDate = value => {
  if (!DATE_PATTERN.test(value)) return false;
  const probe = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(probe.getTime()) && probe.toISOString().slice(0, 10) === value;
};
const validateScoutEntry = (errors, entry, index, seenIds) => {
  const at = `scout.entries[${index}]`;
  if (!isPlainObject(entry)) {
    push(errors, at, 'Scout 用量记录必须是对象。');
    return;
  }
  const id = entry.id;
  let idValid = true;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_CODE) {
    push(errors, `${at}.id`, `id 必须是非空字符串且不超过 ${MAX_CODE} 字符。`);
    idValid = false;
  }
  if (typeof entry.date !== 'string' || !DATE_PATTERN.test(entry.date)) {
    push(errors, `${at}.date`, 'date 必须是 YYYY-MM-DD 格式的字符串。');
  } else if (!isRealDate(entry.date)) {
    push(errors, `${at}.date`, 'date 必须是真实存在的日历日期。');
  }
  if (!Number.isSafeInteger(entry.amountCents) || entry.amountCents <= 0 || entry.amountCents >= MAX_BUDGET_AMOUNT_CENTS) {
    push(errors, `${at}.amountCents`, 'amountCents 必须是正整数且小于 1e14。');
  }
  optionalString(errors, `${at}.note`, entry.note, MAX_NOTE, `note 必须是字符串且不超过 ${MAX_NOTE} 字符。`);
  if (typeof entry.createdAt !== 'string' || !ISO_TIME_PATTERN.test(entry.createdAt) || entry.createdAt.length > MAX_TIME) {
    push(errors, `${at}.createdAt`, 'createdAt 必须是 ISO 8601 格式的字符串。');
  }
  if (!isAbsent(entry.updatedAt) && (typeof entry.updatedAt !== 'string' || !ISO_TIME_PATTERN.test(entry.updatedAt) || entry.updatedAt.length > MAX_TIME)) {
    push(errors, `${at}.updatedAt`, 'updatedAt 必须是 ISO 8601 格式的字符串。');
  }
  if (idValid) {
    if (seenIds.has(id)) {
      push(errors, at, 'Scout 用量记录的 id 不得重复。');
    } else {
      seenIds.add(id);
    }
  }
};
const validateScout = (errors, scout) => {
  if (!isPlainObject(scout)) {
    push(errors, 'scout', 'scout 必须是对象。');
    return;
  }
  if (scout.currency !== 'CNY') {
    push(errors, 'scout.currency', 'currency 必须是 CNY（Scout 是人民币虚拟额度）。');
  }
  const quota = scout.quotaCents;
  if (!isAbsent(quota) && (!Number.isSafeInteger(quota) || quota < 0 || quota >= MAX_BUDGET_AMOUNT_CENTS)) {
    push(errors, 'scout.quotaCents', 'quotaCents 必须是 null 或非负整数且小于 1e14。');
  }
  const entries = scout.entries;
  if (isAbsent(entries)) return; // entries 缺席视为空（老数据只写了额度）。
  if (!Array.isArray(entries)) {
    push(errors, 'scout.entries', 'entries 必须是数组。');
    return;
  }
  if (entries.length > MAX_SCOUT_ENTRIES) push(errors, 'scout.entries', `entries 不能超过 ${MAX_SCOUT_ENTRIES} 项。`);
  const seenIds = new Set();
  for (let i = 0; i < entries.length && errors.length < MAX_ERRORS; i++) {
    validateScoutEntry(errors, entries[i], i, seenIds);
  }
};

const validateBudgetAlertSnapshot = (errors, snapshot, index, seenIds) => {
  const at = `budgetAlerts.alerts[${index}]`;
  if (!isPlainObject(snapshot)) {
    push(errors, at, '提醒快照必须是对象。');
    return;
  }
  const id = snapshot.id;
  let idValid = true;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_CODE) {
    push(errors, `${at}.id`, `id 必须是非空字符串且不超过 ${MAX_CODE} 字符。`);
    idValid = false;
  }
  const month = snapshot.month;
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month) || Number(month.slice(5)) < 1 || Number(month.slice(5)) > 12) {
    push(errors, `${at}.month`, 'month 必须是 YYYY-MM 格式的字符串。');
  }
  const categoryId = snapshot.categoryId;
  if (typeof categoryId !== 'string' || categoryId.length > MAX_BUDGET_CATEGORY_ID) {
    push(errors, `${at}.categoryId`, `categoryId 必须是字符串（空字符串表示未分类）且不超过 ${MAX_BUDGET_CATEGORY_ID} 字符。`);
  }
  const currency = snapshot.currency;
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
    push(errors, `${at}.currency`, 'currency 必须是三位大写字母（如 CNY）。');
  }
  for (const field of ['budgetCents', 'spentCents']) {
    if (!Number.isInteger(snapshot[field]) || snapshot[field] < 0 || snapshot[field] >= MAX_BUDGET_AMOUNT_CENTS) {
      push(errors, `${at}.${field}`, `${field} 必须是非负整数且小于 1e14。`);
    }
  }
  if (idValid) {
    if (seenIds.has(id)) {
      push(errors, at, '提醒快照的 id 不得重复。');
    } else {
      seenIds.add(id);
    }
  }
};
const validateBudgetAlerts = (errors, budgetAlerts) => {
  if (!isPlainObject(budgetAlerts)) {
    push(errors, 'budgetAlerts', 'budgetAlerts 必须是对象。');
    return;
  }
  if (!isAbsent(budgetAlerts.enabled) && typeof budgetAlerts.enabled !== 'boolean') {
    push(errors, 'budgetAlerts.enabled', 'enabled 必须是布尔值。');
  }
  const reads = budgetAlerts.reads;
  if (!isAbsent(reads)) {
    if (!isPlainObject(reads)) {
      push(errors, 'budgetAlerts.reads', 'reads 必须是对象。');
    } else {
      const readIds = Object.keys(reads);
      if (readIds.length > MAX_BUDGET_ALERTS) {
        push(errors, 'budgetAlerts.reads', `reads 不能超过 ${MAX_BUDGET_ALERTS} 项。`);
      }
      for (const key of readIds) {
        const value = reads[key];
        const at = `budgetAlerts.reads.${key}`;
        if (typeof value !== 'string' || !ISO_TIME_PATTERN.test(value) || value.length > MAX_TIME) {
          push(errors, at, '已读时间必须是 ISO 8601 格式的字符串。');
        }
      }
    }
  }
  const alerts = budgetAlerts.alerts;
  if (!isAbsent(alerts)) {
    if (!Array.isArray(alerts)) {
      push(errors, 'budgetAlerts.alerts', 'alerts 必须是数组。');
    } else {
      if (alerts.length > MAX_BUDGET_ALERTS) push(errors, 'budgetAlerts.alerts', `alerts 不能超过 ${MAX_BUDGET_ALERTS} 项。`);
      const seenIds = new Set();
      for (let i = 0; i < alerts.length && errors.length < MAX_ERRORS; i++) {
        validateBudgetAlertSnapshot(errors, alerts[i], i, seenIds);
      }
    }
  }
};

// 已保存筛选（顶层 queries）整体仍是宽松数组（历史形态向前兼容），唯一深检
// 的例外是单层化迁移产出的 categoryAny 子句（classifier-runtime currentLedger
// 与 server/category-plan.mjs 的公共契约）：
//   { field:'categoryAny', op:'in'|'notIn', values:[具体分类名…], flows:[收支类型…] }
// values 非空字符串数组 ≤1000 项、每项 ≤200 字符（分类标签语义上限）；
// flows 非空数组 ≤4 项、每项限 expense/income/transfer/balance；op 限 in/notIn。
// 坏形态整单拒绝（防写坏账本），与预算键唯一性同一「结构合法性」边界。
const MAX_CATEGORY_ANY_VALUES = 1000;
const validateCategoryAnyClause = (errors, clause, at) => {
  if (!['in', 'notIn'].includes(clause.op)) {
    push(errors, `${at}.op`, 'categoryAny 的 op 必须是 in 或 notIn。');
  }
  const values = clause.values;
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_CATEGORY_ANY_VALUES) {
    push(errors, `${at}.values`, `categoryAny 的 values 必须是 1 到 ${MAX_CATEGORY_ANY_VALUES} 项的数组。`);
  } else {
    for (let i = 0; i < values.length; i++) {
      if (typeof values[i] !== 'string' || values[i].length === 0 || values[i].length > 200) push(errors, `${at}.values[${i}]`, 'categoryAny 每项必须是非空字符串且不超过 200 字符。');
    }
  }
  const flows = clause.flows;
  if (!Array.isArray(flows) || flows.length === 0 || flows.length > FLOWS.length) {
    push(errors, `${at}.flows`, 'categoryAny 的 flows 必须是 1 到 4 项的数组。');
  } else {
    for (let i = 0; i < flows.length; i++) {
      if (!FLOWS.includes(flows[i])) push(errors, `${at}.flows[${i}]`, 'categoryAny 的 flows 每项必须是 income、expense、transfer 或 balance。');
    }
  }
};
const validateQueries = (errors, queries) => {
  for (let i = 0; i < queries.length && errors.length < MAX_ERRORS; i++) {
    const query = queries[i];
    if (!isPlainObject(query) || !isPlainObject(query.filters)) continue; // 历史宽松形态放行
    const clauses = query.filters.clauses;
    if (!Array.isArray(clauses)) continue;
    for (let j = 0; j < clauses.length && errors.length < MAX_ERRORS; j++) {
      const clause = clauses[j];
      if (isPlainObject(clause) && clause.field === 'categoryAny') {
        validateCategoryAnyClause(errors, clause, `queries[${i}].filters.clauses[${j}]`);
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
  const budgets = document.budgets;
  if (!isAbsent(budgets)) {
    // 老账本兼容：budgets 缺席（undefined/null）视为无预算，放行。
    if (!Array.isArray(budgets)) {
      push(errors, 'budgets', 'budgets 必须是数组。');
    } else {
      if (budgets.length > MAX_BUDGETS) push(errors, 'budgets', `budgets 不能超过 ${MAX_BUDGETS} 项。`);
      const seenKeys = new Set();
      for (let i = 0; i < budgets.length && errors.length < MAX_ERRORS; i++) {
        validateBudget(errors, budgets[i], i, seenKeys);
      }
    }
  }
  // 预算提醒状态（顶层 budgetAlerts）：老账本缺席/null 视为未开通，放行。
  if (!isAbsent(document.budgetAlerts)) validateBudgetAlerts(errors, document.budgetAlerts);
  // 预算 Scout 记录（顶层 budgetScout）：老账本缺席/null 视为空，放行。
  if (!isAbsent(document.budgetScout)) validateBudgetScout(errors, document.budgetScout);
  // Scout 虚拟额度（顶层 scout，dist/scout.js）：老账本缺席/null 视为
  // 额度未设置 + 空用量，放行。
  if (!isAbsent(document.scout)) validateScout(errors, document.scout);
  validateRuleMap(errors, document.rules, 'rules');
  validateRuleMap(errors, document.exactRules, 'exactRules');
  // 个人规则启停标记（顶层 disabledRules）：老账本缺席/null = 全部启用，放行。
  if (!isAbsent(document.disabledRules)) validateDisabledRules(errors, document.disabledRules);
  // 分类置信度阈值（顶层 classifierSettings）：老账本缺席/null = 默认 .82，放行。
  if (!isAbsent(document.classifierSettings)) validateClassifierSettings(errors, document.classifierSettings);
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
  // queries 唯一深检例外：单层化迁移产出的 categoryAny 子句形状（见上）。
  if (Array.isArray(document.queries)) validateQueries(errors, document.queries);
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
