// =========================================================
// budgets.js — 预算额度存储的纯逻辑核心（DOM/网络无关）。
//
// 键 = 月份(YYYY-MM) + 分类 id(categoryId) + 币种(三位大写)，金额一律
// 整数分(amountCents)存储与比较（禁止浮点金额）；0 分是合法额度。
// 记录形状：{month, categoryId, currency, amountCents}。
//
// 存储位置：账本 payload 顶层 `budgets` 数组（随 qingzhang-backup v2
// 一起保存）。老账本没有该字段 → readBudgets 视为空预算，绝不报错、
// 不强制迁移；保存链路与 revision 乐观锁不在本模块（见
// hz-ui/app/ledger-actions.js 的 setBudget/updateBudget/clearBudget：
// mutate 在 pending 副本上调本模块纯函数，经 commit(expectedRevision)
// 确认成功才提交权威）。
//
// 分类 id 是不透明字符串：本模块只规范化（trim、字符串、≤MAX_CATEGORY_ID
// 字符，与标签语义的长度上限一致），不解释其结构，也不校验分类是否存在——
// 引用检查由页面层在提交前完成（分类可能被改名/合并，存储层不猜测）。
// 空字符串 '' 是合法值，显式表示「未分类」——与统计层 budget-stats.js
// 的未分类分桶（t.category||''）及预算页下拉的未分类哨兵项端到端一致；
// 字段缺失（undefined）、null、非字符串依然拒绝。
// =========================================================
(function(root) {
  'use strict';
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  // 分类 id 上限：分类是账本可导入标签（交易 category 单元格原样装入，
  // 服务端 MAX_TEXT=2000；分类 label 校验 200）。预算键取标签语义的 200，
  // 与 server-ledger-validate.mjs 的预算 categoryId 上限保持一致。
  const MAX_CATEGORY_ID = 200;
  // 整数分上限：与账本金额上限（绝对值 < 1e12 元）同口径换算成分。
  const MAX_AMOUNT_CENTS = 1e14;
  const MONTH_PATTERN = /^\d{4}-\d{2}$/;
  const CURRENCY_PATTERN = /^[A-Z]{3}$/;

  function normalizeMonth(value) {
    const month = String(value ?? '').trim();
    if (!MONTH_PATTERN.test(month)) throw Error('预算月份必须是 YYYY-MM 格式。');
    const number = Number(month.slice(5));
    if (number < 1 || number > 12) throw Error('预算月份必须是 YYYY-MM 格式。');
    return month;
  }
  function normalizeCategoryId(value) {
    if (typeof value !== 'string') throw Error('预算分类 id 必须是字符串（空字符串表示未分类）。');
    const id = value.trim();
    if (id.length > MAX_CATEGORY_ID) throw Error(`预算分类 id 必须不超过 ${MAX_CATEGORY_ID} 字符。`);
    return id; // '' = 未分类（与统计层/页面哨兵一致），合法键。
  }
  function normalizeCurrency(value) {
    const currency = String(value ?? '').trim().toUpperCase();
    if (!CURRENCY_PATTERN.test(currency)) throw Error('预算币种必须是三位字母（如 CNY）。');
    return currency;
  }
  // 键规范化：月份严格 YYYY-MM；分类 id trim（'' = 未分类合法）；币种 trim + 大写。
  function normalizeKey(key) {
    return { month: normalizeMonth(key?.month), categoryId: normalizeCategoryId(key?.categoryId), currency: normalizeCurrency(key?.currency) };
  }
  function keyOf(key) {
    const k = normalizeKey(key);
    return `${k.month}|${k.categoryId}|${k.currency}`;
  }
  function assertAmountCents(value) {
    if (!Number.isInteger(value) || value < 0 || value >= MAX_AMOUNT_CENTS) throw Error('预算金额必须是非负整数分（amountCents），且小于 1e14。');
    return value;
  }

  // 反序列化（老账本兼容）：payload.budgets 缺席/null/非数组 → 空预算；
  // 数组内损坏记录跳过不抛错（读取绝不因预算数据失败）。合法记录规范化
  // 键并按 keyOf 去重（后写覆盖先写），输出顺序稳定（month/categoryId/currency）。
  function readBudgets(ledger) {
    const raw = ledger && Array.isArray(ledger.budgets) ? ledger.budgets : [];
    const byKey = new Map();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      if (!Number.isInteger(item.amountCents) || item.amountCents < 0 || item.amountCents >= MAX_AMOUNT_CENTS) continue;
      let key;
      try { key = normalizeKey(item); } catch { continue; }
      byKey.set(keyOf(key), { ...key, amountCents: item.amountCents });
    }
    return [...byKey.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  }
  // 序列化：写回账本用的规范数组（深拷贝，调用方改返回值不影响输入）。
  function serializeBudgets(ledger) { return copy(readBudgets(ledger)); }

  function getBudget(ledger, key) {
    const target = keyOf(key);
    return readBudgets(ledger).find(record => keyOf(record) === target) || null;
  }
  function listBudgets(ledger, filter = {}) {
    const month = filter.month === undefined ? null : normalizeMonth(filter.month);
    const categoryId = filter.categoryId === undefined ? null : normalizeCategoryId(filter.categoryId);
    const currency = filter.currency === undefined ? null : normalizeCurrency(filter.currency);
    return readBudgets(ledger).filter(record =>
      (month === null || record.month === month) &&
      (categoryId === null || record.categoryId === categoryId) &&
      (currency === null || record.currency === currency));
  }

  // set/update/clear 都是纯函数：输入账本不被改动，返回
  // {state, record, changed}——state 是浅拷贝账本 + 全新 budgets 数组，
  // 其余字段保持原引用（与 import-batches 的「不动输入」约定一致）。
  // changed=false 表示本次操作是幂等重放（值相同/清除不存在的键），
  // state.budgets 仍保证存在（老账本由此自然升级出空数组）。
  function withRecords(ledger, records) {
    return { ...ledger, budgets: records.sort((a, b) => keyOf(a).localeCompare(keyOf(b))) };
  }
  function setBudget(ledger, key, amountCents) {
    const k = normalizeKey(key);
    const amount = assertAmountCents(amountCents);
    const records = readBudgets(ledger);
    const index = records.findIndex(record => keyOf(record) === keyOf(k));
    const record = { ...k, amountCents: amount };
    const changed = index < 0 || records[index].amountCents !== amount;
    if (index < 0) records.push(record); else records[index] = record;
    return { state: withRecords(ledger, records), record: copy(record), changed };
  }
  // update 只修改已存在的额度；键不存在时抛错（不静默创建——设置走 set）。
  function updateBudget(ledger, key, amountCents) {
    const k = normalizeKey(key);
    const amount = assertAmountCents(amountCents);
    const records = readBudgets(ledger);
    const index = records.findIndex(record => keyOf(record) === keyOf(k));
    if (index < 0) throw Error('该预算不存在，请先设置预算。');
    const record = { ...k, amountCents: amount };
    const changed = records[index].amountCents !== amount;
    records[index] = record;
    return { state: withRecords(ledger, records), record: copy(record), changed };
  }
  function clearBudget(ledger, key) {
    const k = normalizeKey(key);
    const records = readBudgets(ledger);
    const index = records.findIndex(record => keyOf(record) === keyOf(k));
    const removed = index < 0 ? null : records.splice(index, 1)[0];
    return { state: withRecords(ledger, records), record: removed ? copy(removed) : null, changed: index >= 0 };
  }

  root.QingZhangBudgets = { normalizeKey, keyOf, readBudgets, serializeBudgets, getBudget, listBudgets, setBudget, updateBudget, clearBudget };
})(typeof window === 'undefined' ? globalThis : window);