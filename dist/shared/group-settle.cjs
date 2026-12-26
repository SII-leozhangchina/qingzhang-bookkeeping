(function (root) {
  'use strict';

  // dist/shared/group-settle.cjs — Together 分账（Group）纯函数模块。
  // 只做分摊份额、净额与结算建议的整数分运算，不做 DOM、不做网络（与
  // coffer-local-core.js 同款 IIFE 挂载：浏览器挂 window，Node 测试挂 globalThis）。
  // 金额一律整数分（cents）参与运算，禁止浮点累加（参考 ledger-core 的 cents 模式）。
  // 分摊三模式：
  //   even   —— split={members:[userId...]}（可排除部分成员），除不尽按分取整，
  //             余数分给前 (amount mod n) 个成员（顺序按 memberIds）。
  //   shares —— split={shares:{userId:正整数份额}}。
  //   exact  —— split={amounts:{userId:金额}}（元，带 2 位小数），加总必须等于 amount。

  const toCents = value => {
    const text = String(value ?? '').trim();
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null; // 最多 2 位小数，非法输入返回 null
    const negative = text.startsWith('-');
    const [whole, decimal = ''] = text.replace('-', '').split('.');
    const cents = Number(whole) * 100 + Number((decimal + '00').slice(0, 2));
    return negative ? -cents : cents;
  };
  const fromCents = cents => (Number(cents) || 0) / 100;

  // 按分摊模式计算每人份额（返回 {userId: 分}）。amount 为整数分。
  function sharesOf({ mode, split }, amount, memberIds) {
    const total = Math.round(Number(amount) || 0);
    const members = Array.isArray(memberIds) ? memberIds.map(String) : [];
    if (!['even', 'shares', 'exact'].includes(mode)) return {};
    if (total <= 0 || !members.length) return {};
    if (mode === 'even') {
      const chosen = Array.isArray(split?.members) && split.members.length
        ? [...new Set(split.members.map(String))].filter(id => members.includes(id))
        : members; // 未指定 members 时默认全员
      if (!chosen.length) return {};
      // 顺序按 memberIds（余数给前 amount mod n 个成员，顺序可预期）。
      const ordered = members.filter(id => chosen.includes(id));
      const n = ordered.length;
      const base = Math.floor(total / n);
      const remainder = total - base * n;
      const result = {};
      ordered.forEach((id, index) => { result[id] = base + (index < remainder ? 1 : 0); });
      return result;
    }
    if (mode === 'shares') {
      const entries = Object.entries(split?.shares || {})
        .map(([id, value]) => [String(id), Math.round(Number(value) || 0)])
        .filter(([id, value]) => members.includes(id) && Number.isInteger(value) && value > 0);
      const totalShares = entries.reduce((sum, [, value]) => sum + value, 0);
      if (!totalShares) return {};
      const result = {};
      let distributed = 0;
      entries.forEach(([id, value], index) => {
        if (index === entries.length - 1) result[id] = total - distributed; // 尾差收口，保证加总恒等于 amount
        else { const share = Math.floor(total * value / totalShares); result[id] = share; distributed += share; }
      });
      return result;
    }
    // exact：金额（元）逐人转分，非成员/非法值不计入。
    const result = {};
    for (const [id, value] of Object.entries(split?.amounts || {})) {
      const key = String(id);
      if (!members.includes(key)) continue;
      const cents = toCents(value);
      if (cents === null || cents <= 0) continue;
      result[key] = cents;
    }
    return result;
  }

  // 净额（分，正=应收）：expenses 逐笔 paid_by +amount、每个分摊成员 -份额；
  // settlements 逐笔 from +amount（还掉欠款）、to -amount（应收减少）。全部整数分运算。
  function netBalances(members, expenses, settlements) {
    const result = {};
    for (const id of (Array.isArray(members) ? members : []).map(String)) result[id] = 0;
    for (const expense of (Array.isArray(expenses) ? expenses : [])) {
      const payer = String(expense?.paid_by || '');
      const amount = Math.round(Number(expense?.amount) || 0);
      if (payer in result) result[payer] += amount;
      for (const [id, share] of Object.entries(expense?.shares || {})) {
        const key = String(id);
        if (key in result) result[key] -= Math.round(Number(share) || 0);
      }
    }
    for (const settlement of (Array.isArray(settlements) ? settlements : [])) {
      const from = String(settlement?.from || ''), to = String(settlement?.to || '');
      const amount = Math.round(Number(settlement?.amount) || 0);
      // from 是还钱的一方：还掉 amount 的欠款 → 净额向 0 回升（负值增加）；
      // to 是收款的一方：应收减少。与 settlementPath 的 {from:欠款人, to:应收人} 语义闭环。
      if (from in result) result[from] += amount;
      if (to in result) result[to] -= amount;
    }
    return result;
  }

  // 结算建议：净额正负配对贪心，最少笔数的 [{from, to, amount}]（分）。
  // 每笔金额 > 0；全部结清后每人净额为 0（按分精确）。
  function settlementPath(net) {
    const debtors = [], creditors = [];
    for (const [id, value] of Object.entries(net || {})) {
      const cents = Math.round(Number(value) || 0);
      if (cents < 0) debtors.push({ id, cents: -cents });
      else if (cents > 0) creditors.push({ id, cents });
    }
    debtors.sort((a, b) => b.cents - a.cents);
    creditors.sort((a, b) => b.cents - a.cents);
    const transfers = [];
    let i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
      const pay = Math.min(debtors[i].cents, creditors[j].cents);
      if (pay > 0) transfers.push({ from: debtors[i].id, to: creditors[j].id, amount: pay });
      debtors[i].cents -= pay;
      creditors[j].cents -= pay;
      if (debtors[i].cents === 0) i++;
      if (creditors[j].cents === 0) j++;
    }
    return transfers;
  }

  // 分摊合法性校验：返回错误消息或空串。amount 为整数分。
  function validateSplit({ mode, split }, amount, memberIds) {
    const total = Math.round(Number(amount) || 0);
    const members = Array.isArray(memberIds) ? memberIds.map(String) : [];
    if (!['even', 'shares', 'exact'].includes(mode)) return '请选择分摊模式：均摊、按份额或按金额。';
    if (total <= 0) return '请先输入大于零的金额。';
    if (!members.length) return '组里还没有可分摊的成员。';
    if (mode === 'even') {
      const chosen = Array.isArray(split?.members) && split.members.length
        ? [...new Set(split.members.map(String))] : members;
      const unknown = chosen.filter(id => !members.includes(id));
      if (unknown.length) return '分摊成员里有不属于这个组的人。';
      if (!chosen.filter(id => members.includes(id)).length) return '至少要保留一名分摊成员。';
      return '';
    }
    if (mode === 'shares') {
      const entries = Object.entries(split?.shares || {});
      if (!entries.length) return '请为每位成员填写正整数份额。';
      for (const [id, value] of entries) {
        if (!members.includes(String(id))) return `分摊成员 ${id} 不属于这个组。`;
        if (!Number.isInteger(Number(value)) || Number(value) <= 0) return '份额必须是正整数。';
      }
      return '';
    }
    // exact：逐人金额（元）转分后加总必须等于 amount（差 1 分也拒绝）。
    let sum = 0;
    for (const [id, value] of Object.entries(split?.amounts || {})) {
      if (!members.includes(String(id))) return `分摊成员 ${id} 不属于这个组。`;
      const cents = toCents(value);
      if (cents === null || cents <= 0) return '每人金额需为最多两位小数且大于零。';
      sum += cents;
    }
    if (!sum) return '请为每位成员填写分摊金额。';
    if (sum !== total) return `各人金额加总 ${fromCents(sum)} 与支出 ${fromCents(total)} 不一致（差 ${Math.abs(total - sum) === 1 ? '1 分' : fromCents(Math.abs(total - sum)) + ' 元'}），请修正。`;
    return '';
  }

  const rules = { sharesOf, netBalances, settlementPath, validateSplit, toCents, fromCents };
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = rules;
  else root.QingZhangGroupSettle = rules;
})(typeof window === 'undefined' ? globalThis : window);
