// Index by original money event. Never infer a second-precision time from a
// date-only statement, or turn two ambiguous orders into a greedy match.
const text = value => String(value ?? '').normalize('NFKC').trim();
const rawField = (raw, names) => names.map(name => text(raw[name]).trim()).find(Boolean) || '';
function cardTail(value) {
  const label = text(value).normalize('NFKC');
  const marked = /(?:尾号|尾数|末四位|[*•]{2,})\s*[:：]?\s*(\d{4})(?!\d)|\((\d{4})\)/.exec(label);
  if (marked) return marked[1] || marked[2];
  return /^\d{12,19}$/.test(label.replace(/[\s-]/g, '')) ? label.replace(/[\s-]/g, '').slice(-4) : '';
}
function institution(value) {
  const bank = /中国银行|(?:工商|农业|建设|交通|招商|中信|兴业|民生|光大|平安|华夏|广发|浦发|邮政储蓄|浙商|渤海|恒丰)银行/.exec(text(value));
  if (bank) return bank[0];
  if (/测试|合成|自定义|我的|备用/.test(text(value))) return '';
  const regional = /^([\u3400-\u9fff]{2,12}银行)/.exec(text(value));
  return regional ? regional[1] : '';
}

export function postingKind(row) {
  return row.refundStatus || /退款|退货/.test(row.raw?.交易类型 || '') ? 'refund' : 'posting';
}

export function orderKey(row) {
  return JSON.stringify([row.source, row.externalId, row.currency, Math.round(row.amount * 100),
    row.time || row.date, row.flow, postingKind(row)]);
}

function evidence(row, accounts) {
  const { raw, source, flow } = row;
  if (!raw || row.role || row.qzSandbox || !['expense', 'income'].includes(flow)) return null;
  const bank = /银行$|^银行卡$/.test(source);
  if (!bank && !['支付宝', '微信'].includes(source)) return null;
  if (row.statementLine?.role && row.statementLine.role !== 'transaction') return null;
  const methods = [raw['收/付款方式'], raw.支付方式, raw.付款方式, raw.收款方式].filter(Boolean);
  if (!bank && methods.some(method => /余额|零钱|花呗|分付|亲情卡/.test(method))) return null;
  const counterparty = rawField(raw, ['交易对方','收款方','对方户名','对方名称','商户名称','商户','merchant','payee']);
  const desc = [raw.交易类型, raw.交易分类, raw.类型, raw.交易摘要, raw.摘要, raw.交易说明,
    raw.交易渠道, raw.渠道, raw.渠道名称, raw.备注, raw.附言, counterparty, ...methods].join(' ');
  if (/还款|还信用卡|转账|划转|充值|提现/.test(desc)) return null;
  const merchant = counterparty.replace(/^(支付宝支付|支付宝|微信支付|财付通)[-—*：: ]+/, '').trim().toLowerCase();
  if (!merchant || /^(未知(?:商户|交易对方)?|未命名(?:交易|商户)?|未提供|不详|无|其他|n\/a|unknown|支付宝(?:支付)?|微信(?:支付)?|财付通|支付|消费|扫码支付|快捷支付|[-—/*]+)$/.test(merchant)) return null;

  // Check the original fields as well as the current account. Renaming or
  // remapping an account must never turn a card mismatch into a match.
  const account = accounts.get(row.accountId);
  const labels = bank ? [source, row.account, account?.cardNumber, raw.账户, raw.源账户, raw.account,
    raw.银行名称, raw.开户行, raw.开户银行, raw.发卡行, raw.银行卡号, raw.卡号, raw.账号, raw.本方账号, ...methods] : methods;
  const banks = new Set(labels.map(institution).filter(Boolean));
  const tails = new Set(labels.map(cardTail).filter(Boolean));
  if (bank) for (const value of [raw.银行卡号, raw.卡号, raw.卡尾号]) {
    if (/^\d{4}$/.test(text(value))) tails.add(text(value));
  }
  if (banks.size > 1 || tails.size > 1) return null;
  const stamp = rawField(raw, ['时间','time','交易时间','交易创建时间','付款时间','交易日期','日期','transactiondate','date']);
  const clock = row.id.startsWith('cmb-debit-pdf:') ? '' : stamp.match(/(?:^|[ T])([01]?\d:[0-5]\d:[0-5]\d|2[0-3]:[0-5]\d:[0-5]\d)$/)?.[1]?.padStart(8,'0') || '';
  if (clock && row.time && !row.time.endsWith(clock)) return null;
  const alipay = /支付宝/.test(desc), wechat = /微信|财付通/.test(desc);
  if (bank && alipay && wechat) return null;
  const rail = bank ? (alipay ? '支付宝' : wechat ? '微信' : '') : source;
  // Provider transaction IDs have separate namespaces. Only compare fields
  // explicitly labelled as the merchant's order reference across providers.
  const merchantOrder = rawField(raw, ['商户订单号','商户单号']);
  const kind = row.refundStatus || /退款|退货/.test(desc) ? 'refund' : flow;
  const key = JSON.stringify([row.date, row.currency, Math.round(row.amount * 100), kind, merchant]);
  return { row, bank, key, rail, clock, merchantOrder, institution: [...banks][0], tail: [...tails][0] };
}

const compatible = (a, b) => ['clock','rail','institution','tail','merchantOrder'].every(k => !a[k] || !b[k] || a[k] === b[k]);

export function matchSources(items, ledger, choices = new Map()) {
  const history = ledger.demo ? [] : ledger.transactions || [];
  const accounts = new Map((ledger.accounts || []).map(a => [a.id, a]));
  const reserved = new Set((ledger.statementLinks || []).filter(l => l.crossSource).map(l => l.transactionId));
  const buckets = new Map();
  function index(row, saved) {
    if (reserved.has(row.id)) return;
    const e = evidence(row, accounts);
    if (!e || (saved && !buckets.has(e.key))) return;
    if (!buckets.has(e.key)) buckets.set(e.key, [[], []]);
    buckets.get(e.key)[Number(e.bank)].push({ ...e, saved });
  }
  items.forEach(row => index(row, false));
  history.forEach(row => index(row, true));
  const groups = new Map(), degree = new Map();
  for (const [wallets, banks] of buckets.values()) {
    if (!banks.length || !wallets.length) continue;
    const timed = new Map(), undated = [];
    for (const b of banks) {
      if (!b.clock) undated.push(b);
      else {
        if (!timed.has(b.clock)) timed.set(b.clock, []);
        timed.get(b.clock).push(b);
      }
    }
    const peers = w => w.clock ? (timed.get(w.clock) || []).concat(undated) : banks;
    // Older books may already contain both legs. Neither can absorb a new order.
    for (const w of wallets) if (w.saved) for (const b of peers(w)) if (b.saved && compatible(w,b)) {
      reserved.add(w.row.id); reserved.add(b.row.id);
    }
    for (const w of wallets) for (const b of peers(w)) {
      if (reserved.has(w.row.id) || reserved.has(b.row.id) || !compatible(w,b)) continue;
      const [drop, keep] = w.saved ? [b,w] : [w,b];
      if (!groups.has(drop.row.id)) groups.set(drop.row.id, { row: drop.row, options: [] });
      const precise = !!(w.clock && b.clock);
      const card = !!(w.tail && b.tail);
      const channel = !!(b.rail && w.rail);
      const strong = precise && (card || channel || (b.institution && w.institution));
      groups.get(drop.row.id).options.push({ target: keep.row, strong, precise, card, channel, saved: keep.saved });
      for (const id of [w.row.id,b.row.id]) degree.set(id, (degree.get(id) || 0) + 1);
    }
  }
  const matches = [], omitted = new Set(), claimed = new Set();
  let pending = 0;
  for (const g of groups.values()) {
    const first = g.options[0];
    g.auto = !!first.strong && degree.get(g.row.id) === 1 && degree.get(first.target.id) === 1;
    g.choice = choices.get(g.row.id) ?? (g.auto ? first.target.id : '');
    if (g.choice === 'separate') continue;
    const option = g.options.find(o => o.target.id === g.choice);
    if (!option || claimed.has(g.choice) || omitted.has(g.choice) || claimed.has(g.row.id)) {
      g.choice = ''; pending++; continue;
    }
    claimed.add(g.choice);
    omitted.add(g.row.id);
    matches.push({ row: g.row, target: option.target });
  }
  return { groups: [...groups.values()], matches, omitted, pending };
}
