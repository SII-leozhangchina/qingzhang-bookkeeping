(function(root) {
  'use strict';

  const businessFields = ['accountId','targetAccountId','amount','currency','flow','targetAmount','targetCurrency','date','time','merchant'];
  const text = value => value == null ? '' : String(value);
  const id = value => value == null ? '' : String(value);
  const has = (object,key) => Object.prototype.hasOwnProperty.call(object,key);

  // All amount comparisons use cents; invalid input stays distinguishable from zero.
  function cents(value) {
    if(value == null || value === '')return null;
    const number=Number(value);
    if(!Number.isFinite(number))return null;
    const result=Math.round(number*100);
    return Object.is(result,-0)?0:result;
  }

  function accountById(accounts,accountId) {
    if(accountId == null || accountId === '')return undefined;
    return accounts.find(account => id(account?.id) === id(accountId));
  }

  function businessSnapshot(transaction) {
    return {
      accountId:text(transaction.accountId),
      targetAccountId:text(transaction.targetAccountId),
      amount:transaction.amount ?? null,
      currency:text(transaction.currency),
      flow:text(transaction.flow),
      targetAmount:transaction.targetAmount ?? null,
      targetCurrency:text(transaction.targetCurrency),
      date:text(transaction.date),
      time:text(transaction.time),
      merchant:text(transaction.merchant),
    };
  }

  // Display names, notes, categories, tags, confirmation and raw imports are
  // deliberately absent: none of them changes the retained entry's meaning.
  function fingerprint(transaction) {
    if(!transaction || typeof transaction!=='object')return '';
    const value=businessSnapshot(transaction);
    return JSON.stringify({
      version:1,
      accountId:value.accountId,
      targetAccountId:value.targetAccountId,
      amountCents:cents(value.amount),
      currency:value.currency,
      flow:value.flow,
      targetAmountCents:cents(value.targetAmount),
      targetCurrency:value.targetCurrency,
      date:value.date,
      time:value.time,
      merchant:value.merchant,
    });
  }

  function isCompleteRepayment(transaction,accounts) {
    if(!transaction || !Array.isArray(accounts) || transaction.flow!=='transfer')return false;
    const source=accountById(accounts,transaction.accountId),target=accountById(accounts,transaction.targetAccountId);
    if(!source || !target || id(source.id)===id(target.id) || id(transaction.accountId)===id(transaction.targetAccountId))return false;
    const amount=cents(transaction.amount),targetAmount=cents(transaction.targetAmount);
    return source.kind==='银行' && target.kind==='信用卡' &&
      amount!=null && targetAmount!=null && amount<0 && targetAmount>0 &&
      Math.abs(amount)===targetAmount && Boolean(transaction.currency) &&
      transaction.currency===transaction.targetCurrency;
  }

  // Return a UTC calendar-day number, never a rolled-over or NaN date.
  function dayNumber(value) {
    const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(text(value));
    if(!match)return null;
    const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
    const date=new Date(0);
    date.setUTCHours(0,0,0,0);
    date.setUTCFullYear(year,month-1,day);
    if(date.getUTCFullYear()!==year || date.getUTCMonth()!==month-1 || date.getUTCDate()!==day)return null;
    return date.getTime()/86400000;
  }

  function repaymentCandidates(incoming,existingTransactions,accounts,options={}) {
    if(!incoming || !Array.isArray(existingTransactions) || !Array.isArray(accounts))return [];
    const days=options.days===undefined?3:Math.floor(Number(options.days));
    if(!Number.isFinite(days) || days<0)return [];
    const incomingDay=dayNumber(incoming.date),amount=cents(incoming.amount);
    if(incomingDay==null || amount==null || !incoming.currency || !incoming.accountId)return [];
    return existingTransactions.filter(transaction=>{
      if(!isCompleteRepayment(transaction,accounts))return false;
      if(id(transaction.accountId)!==id(incoming.accountId) || cents(transaction.amount)!==amount ||
        transaction.currency!==incoming.currency)return false;
      if(incoming.targetAccountId && id(transaction.targetAccountId)!==id(incoming.targetAccountId))return false;
      const source=accountById(accounts,transaction.accountId),target=accountById(accounts,transaction.targetAccountId);
      if(source.hidden || target.hidden)return false;
      const day=dayNumber(transaction.date);
      return day!=null && Math.abs(day-incomingDay)<=days;
    });
  }

  function requiredText(value,label) {
    if(typeof value!=='string' || !value.trim())throw new Error(`${label} 不能为空。`);
    return value;
  }

  function linkIdentity(line) {
    return `${line.documentKey}|${line.lineKey}`;
  }

  function createLink(parameters) {
    if(!parameters || typeof parameters!=='object')throw new Error('关联参数不能为空。');
    const {line,transaction,accounts,decision='reuse'}=parameters;
    if(!line || typeof line!=='object')throw new Error('缺少账单原始行。');
    if(!transaction || typeof transaction!=='object')throw new Error('缺少保留交易。');
    const linkId=requiredText(parameters.id,'关联 ID');
    const documentKey=requiredText(line.documentKey,'documentKey');
    const lineKey=requiredText(line.lineKey,'lineKey');
    const rowSignature=requiredText(line.signature,'line.signature');
    const transactionId=requiredText(transaction.id,'transaction.id');
    if(decision!=='reuse')throw new Error('关联决策必须是 reuse。');
    if(!Array.isArray(accounts))throw new Error('accounts 必须是数组。');
    const createdAt=parameters.createdAt===undefined?new Date().toISOString():requiredText(parameters.createdAt,'createdAt');
    const business=businessSnapshot(transaction);
    return {
      id:linkId,
      documentKey,
      lineKey,
      rowSignature,
      transactionId,
      decision,
      kind:isCompleteRepayment(transaction,accounts)?'repayment':'transaction',
      fingerprint:fingerprint(transaction),
      snapshot:{...business,account:text(transaction.account),targetAccount:text(transaction.targetAccount)},
      createdAt,
    };
  }

  function validStructure(link) {
    return Boolean(link && typeof link==='object' && !Array.isArray(link) &&
      ['id','documentKey','lineKey','rowSignature','transactionId','fingerprint','createdAt'].every(key=>typeof link[key]==='string' && link[key]) &&
      link.decision==='reuse' && ['repayment','transaction'].includes(link.kind) &&
      link.snapshot && typeof link.snapshot==='object' && !Array.isArray(link.snapshot) &&
      businessFields.every(key=>has(link.snapshot,key)));
  }

  function validateLink(link,ledger) {
    if(!validStructure(link))return {valid:false,reason:'关联结构无效。'};
    if(!ledger || typeof ledger!=='object')return {valid:false,reason:'账本无效。'};
    const transactions=Array.isArray(ledger.transactions)?ledger.transactions:[];
    const transaction=transactions.find(item=>id(item?.id)===link.transactionId);
    if(!transaction)return {valid:false,reason:'保留交易已删除。'};
    const invalid=reason=>({valid:false,reason,transaction});
    if(fingerprint(transaction)!==link.fingerprint)return invalid('保留交易的实质字段已修改。');
    if(fingerprint(link.snapshot)!==fingerprint(transaction))return invalid('保留交易与关联快照不一致。');
    const batches=Array.isArray(ledger.importBatches)?ledger.importBatches:[];
    if(transaction.importBatchId!=null && transaction.importBatchId!=='' &&
      batches.some(batch=>id(batch?.id)===id(transaction.importBatchId) && batch.undoneAt))
      return invalid('保留交易所属的导入批次已撤回。');
    const accounts=Array.isArray(ledger.accounts)?ledger.accounts:[];
    if(!accountById(accounts,transaction.accountId) ||
      (transaction.targetAccountId && !accountById(accounts,transaction.targetAccountId)))
      return invalid('保留交易关联的账户已删除。');
    if(link.kind==='repayment' && !isCompleteRepayment(transaction,accounts))
      return invalid('保留交易已不再是完整的银行到信用卡还款。');
    return {valid:true,reason:'',transaction};
  }

  function samePlannedAccount(incoming,transaction,accounts) {
    if(!incoming || !transaction)return false;
    const amount=cents(incoming.amount),retainedAmount=cents(transaction.amount);
    if(amount==null || retainedAmount==null)return false;
    const samePayment=id(incoming.accountId)===id(transaction.accountId) && amount===retainedAmount &&
      text(incoming.currency)===text(transaction.currency);
    // A bank statement may describe its side as an expense. It can match a
    // complete retained repayment, but the app still chooses the exact entry.
    if(incoming.flow==='expense' && isCompleteRepayment(transaction,accounts)) {
      return samePayment && Boolean(incoming.accountId) &&
        (!incoming.targetAccountId || id(incoming.targetAccountId)===id(transaction.targetAccountId));
    }
    return samePayment && text(incoming.flow)===text(transaction.flow) &&
      id(incoming.targetAccountId)===id(transaction.targetAccountId) &&
      cents(incoming.targetAmount)===cents(transaction.targetAmount) &&
      text(incoming.targetCurrency)===text(transaction.targetCurrency);
  }

  // Only statements with an observed counterparty and a seconds-precision clock
  // can corroborate another source. Table display labels have looser fallbacks.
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
  function statementDateTime(raw) {
    const dateField = rawField(raw,['交易时间','交易创建时间','付款时间','交易日期','记账日期','日期','入账日期','transactiondate','date']);
    const day = /^(20\d{2})[年./-]?(\d{1,2})[月./-]?(\d{1,2})(?:日|$|[T\s])/.exec(dateField);
    if (!day) return null;
    const date = [day[1],day[2].padStart(2,'0'),day[3].padStart(2,'0')].join('-');
    if (dayNumber(date) == null) return null;
    const stamp = text(raw['时间']).trim() || dateField;
    const clock = /(?:^|[T\s])([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(stamp);
    return {date, time:clock ? date + ' ' + clock[1].padStart(2,'0') + ':' + clock[2] + ':' + clock[3] : ''};
  }
  function statementValue(value) {
    const clean = text(value).replace(/[¥￥,，\s]/g, '');
    if (!clean) return NaN;
    return /^\(.*\)$/.test(clean) ? -Math.abs(Number(clean.slice(1,-1))) : Number(clean);
  }
  function originalPosting(txn) {
    const raw = txn.raw;
    if (!raw || txn.role || (txn.statementLine?.role && txn.statementLine.role !== 'transaction')) return null;
    const bankPdf = text(txn.id).startsWith('boc-pdf:') && raw['银行余额'] != null;
    if (!bankPdf && (raw['清账ID'] || raw['清账id'])) return null;
    const bank = ['银行','银行卡'].includes(txn.source) || (text(txn.source).endsWith('银行') && Boolean(institution(txn.source)));
    if (!bank && !['微信','支付宝'].includes(txn.source)) return null;
    const dateTime = statementDateTime(raw);
    if (!dateTime) return null;
    const direction = rawField(raw,['收/支','收支','收支类型','交易方向','借贷标志','方向']);
    const type = rawField(raw,['交易类型','交易分类','类型']);
    const value = rawField(raw,['金额元','交易金额','金额','发生额','amount','transactionamount']);
    const income = statementValue(rawField(raw,['收入金额','收入','贷方金额','存入金额']));
    const expense = statementValue(rawField(raw,['支出金额','支出','借方金额','取出金额']));
    const signed = /^[+-]/.test(value);
    const runtime = root.QingZhangClassifierRuntime;
    if (!runtime.statementDirection(direction || type) && !signed && !(income > 0 || expense > 0)) return null;
    let posting;
    try { posting = runtime.statementAmount({direction,type,value:statementValue(value),income,expense,signed,source:txn.source}); }
    catch { return null; }
    if (!posting || !['income','expense'].includes(posting.flow)) return null;
    const refund = posting.flow === 'income' && (/退款|退货/.test([type,raw['交易摘要'],raw['当前状态'],raw['交易状态'],raw['交易说明'],raw['备注']].join(' ')) ||
      txn.reviewType === 'refund' || ['unmatched','linked','acknowledged'].includes(txn.refundStatus) || txn.category === '退款');
    const currency = runtime.statementCurrency(rawField(raw,['币种','货币','currency']));
    if (!currency) return null;
    return {...dateTime,amount:cents(posting.amount),kind:refund ? 'refund' : posting.flow,currency,bank,bankPdf,type};
  }
  function orderPostingKey(txn) {
    const posted = originalPosting(txn);
    return posted ? JSON.stringify([posted.kind,posted.amount,posted.currency,posted.time || posted.date]) : null;
  }
  function paymentEvidence(txn, accounts) {
    const posted = originalPosting(txn);
    if (!posted?.time || !['income','expense'].includes(txn.flow)) return null;
    const {bank,bankPdf,type} = posted, raw = txn.raw, source = txn.source;
    const merchant = rawField(raw, ['交易对方','收款方','对方户名','对方名称','商户名称','商户','merchant','payee']);
    if (!merchant || /^(?:[-—/*\s]+|未知(?:商户|交易对方)?|未命名(?:交易|商户)?|未提供|不详|无|其他|n\/?a|null|unknown|支付宝(?:支付)?|微信(?:支付)?|财付通(?:支付科技有限公司)?|银联(?:支付)?|快捷支付|网上支付|消费|扫码支付)$/i.test(merchant)) return null;
    if (bankPdf && merchant === raw['交易摘要']) return null;
    const description = [type, raw['交易摘要'],raw['摘要'],raw['交易说明'],raw['商品名称'],merchant].filter(Boolean).join(' ');
    if (/还款|还信用卡|信用卡还|转账|划转|充值|提现/.test(description)) return null;
    // Earlier imports may have raw cells but no stable statement identity. Use
    // them only while the ledger fields still corroborate those source cells.
    if (!bankPdf && txn.statementLine?.format !== 'table-v1' &&
        (merchant.slice(0,100) !== txn.merchant || posted.time !== txn.time ||
         posted.amount !== cents(txn.amount) || posted.currency !== txn.currency)) return null;
    const methods = ['收/付款方式','支付方式','付款方式','收款方式'].map(key => text(raw[key]).trim()).filter(Boolean);
    if (!bank && methods.some(method => /余额|零钱|花呗|分付|亲情卡/.test(method))) return null;
    const account = accounts.get(txn.accountId);
    const labels = bank ? [...methods,rawField(raw,['开户行','开户银行','发卡行','银行名称']),
      rawField(raw,['银行卡号','卡号','本方账号','账号']),rawField(raw,['账户','源账户']),source,txn.account,account?.cardNumber] : methods;
    const tails = new Set(labels.map(cardTail).filter(Boolean));
    const banks = new Set(labels.map(institution).filter(Boolean));
    if (tails.size > 1 || banks.size > 1) return null;
    const tail = [...tails][0], bankName = [...banks][0];
    const channel = [description,raw['备注'],raw['附言'],raw['渠道'],raw['交易渠道'],raw['渠道名称']].join(' ');
    const paymentRail = bank ? (/支付宝/.test(channel) ? '支付宝' : /微信|财付通/.test(channel) ? '微信' : '') : source;
    return { key:JSON.stringify([posted.time,posted.currency,posted.amount,posted.kind,merchant]), bank, tail, bankName, paymentRail, bankPdf };
  }

  function planCrossSource(incoming, ledger, statementAccounts = []) {
    const existing = ledger.demo ? [] : ledger.transactions || [];
    const accounts = new Map([...statementAccounts,...(ledger.demo ? [] : ledger.accounts || [])].map(a => [a.id,a]));
    const targets = new Map(existing.map(txn => [txn.id,txn]));
    const linked = new Set(), linkedIds = new Map(), linkedOrders = new Map();
    const orderKey = (source, externalId, eventKey) => JSON.stringify([source,externalId,eventKey]);
    for (const link of ledger.demo ? [] : ledger.statementLinks || []) {
      const ref = link.crossSource;
      if (!ref || !targets.has(link.transactionId)) continue;
      linked.add(link.transactionId);
      linkedIds.set(ref.rowId,link.transactionId);
      if (ref.externalId && ref.eventKey) linkedOrders.set(orderKey(ref.source,ref.externalId,ref.eventKey),link.transactionId);
    }
    const byKey = new Map(), omitted = new Set(), matches = [], details = [], matchedBankAccounts = new Set();
    const omit = (row, retained) => {
      omitted.add(row.id);
      details.push({merchant:row.merchant,time:row.time,amount:row.amount,currency:row.currency,
        source:row.source,externalId:row.externalId,retainedSource:retained.source,retainedExternalId:retained.externalId,existing:targets.has(retained.id)});
    };
    const register = (row, evidence) => {
      if (!byKey.has(evidence.key)) byKey.set(evidence.key, {banks:[], wallets:[]});
      const bucket = byKey.get(evidence.key);
      (evidence.bank ? bucket.banks : bucket.wallets).push({row,evidence});
    };
    const takePartner = evidence => {
      const bucket = byKey.get(evidence.key);
      const peers = (evidence.bank ? bucket?.wallets : bucket?.banks) || [];
      const index = peers.findIndex(peer =>
        (!evidence.tail || !peer.evidence.tail || peer.evidence.tail === evidence.tail) &&
        (!evidence.bankName || !peer.evidence.bankName || peer.evidence.bankName === evidence.bankName) &&
        (!evidence.paymentRail || !peer.evidence.paymentRail || peer.evidence.paymentRail === evidence.paymentRail));
      return index < 0 ? null : peers.splice(index,1)[0].row;
    };
    const priority = (a,b) => Number(b.evidence.bank) - Number(a.evidence.bank) || Number(Boolean(b.evidence.tail)) - Number(Boolean(a.evidence.tail));
    const candidates = [];
    for (const row of incoming) {
      const evidence = paymentEvidence(row, accounts);
      const linkedId = linkedIds.get(row.id) || (row.externalId && evidence && linkedOrders.get(orderKey(row.source,row.externalId,evidence.key)));
      if (linkedId) {
        omit(row, targets.get(linkedId));
        continue;
      }
      if (evidence) candidates.push({row,evidence});
    }
    const keys = new Set(candidates.map(candidate => candidate.evidence.key));
    const history = [];
    for (const row of keys.size ? existing : []) {
      if (linked.has(row.id)) continue;
      const evidence = paymentEvidence(row, accounts);
      if (evidence && keys.has(evidence.key)) history.push({row,evidence});
    }
    // Older books can contain both real statement rows from before pairing was
    // available. Reserve that pair in memory so a new order cannot reuse either.
    for (const {row,evidence} of history.sort(priority)) {
      if (!takePartner(evidence)) register(row,evidence);
    }
    // Keep saved entries first, then bank postings, independent of file order.
    candidates.sort(priority);
    for (const {row,evidence} of candidates) {
      const retained = takePartner(evidence);
      if (!retained) { register(row,evidence); continue; }
      omit(row,retained);
      if (evidence.bankPdf) matchedBankAccounts.add(row.accountId);
      const line = row.statementLine || {documentKey:row.id,lineKey:row.id,signature:row.id};
      matches.push({transactionId:retained.id, line, eventKey:evidence.key, source:row.source, externalId:row.externalId || '', rowId:row.id,
        savedFingerprint:targets.has(retained.id) ? fingerprint(retained) : ''});
    }
    return {unique:incoming.filter(row => !omitted.has(row.id)), duplicates:omitted.size, matches, details, matchedBankAccounts};
  }

  root.QingZhangStatementLinks={planCrossSource,orderPostingKey,fingerprint,isCompleteRepayment,repaymentCandidates,createLink,validateLink,linkIdentity,samePlannedAccount};
})(typeof window==='undefined'?globalThis:window);
