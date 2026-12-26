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

  root.QingZhangStatementLinks={fingerprint,isCompleteRepayment,repaymentCandidates,createLink,validateLink,linkIdentity,samePlannedAccount};
})(typeof window==='undefined'?globalThis:window);
