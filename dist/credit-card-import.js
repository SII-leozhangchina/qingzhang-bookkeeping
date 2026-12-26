(function(root) {
  'use strict';

  const L=root.QingZhangLedger;
  const S=root.QingZhangStatementLinks;
  const INSTALLMENT_WARNING='分期本金不重复计支出且内部结转不改变总负债；原消费未入账时支出和负债历史可能不完整。';
  const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
  const text=value=>value==null?'':String(value);
  const id=value=>text(value);
  const has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
  const cents=value=>{
    if(value==null||value==='')return null;
    const number=Number(value);
    if(!Number.isFinite(number))return null;
    const result=Math.round(number*100);
    return Object.is(result,-0)?0:result;
  };
  const byId=(items,value)=>items.find(item=>id(item?.id)===id(value));
  const hidden=account=>account?.hidden===true||account?.archived===true||(account?.archivedAt!=null&&account.archivedAt!=='');
  const lineOf=entry=>entry?.statementLine&&typeof entry.statementLine==='object'?entry.statementLine:undefined;
  const roleOf=entry=>text(entry?.role||lineOf(entry)?.role);
  const own=(object,key)=>Boolean(object&&typeof object==='object'&&has(object,key));

  function accountById(accounts,value) {
    if(value==null||value==='')return undefined;
    return byId(accounts,value);
  }

  function validBankSource(entry,existingAccounts,sources) {
    const value=own(sources,entry.id)?sources[entry.id]:undefined;
    if(value==null||value==='')return undefined;
    const account=accountById(existingAccounts,value);
    return account&&!hidden(account)&&account.kind==='银行'&&account.currency===entry.currency?account:undefined;
  }

  function completeCardNumber(account) {
    if(account?.cardNumber==null||String(account.cardNumber).trim()==='')return '';
    if(typeof L?.cardNumber==='function')return L.cardNumber(account.cardNumber);
    return String(account.cardNumber).replace(/[\s-]/g,'');
  }

  function validateExistingAccount(incoming,chosen) {
    const name=incoming.name||incoming.id;
    if(!chosen)throw Error(`账户「${name}」的归属已失效，请重新选择。`);
    if(hidden(chosen))throw Error(`账户「${chosen.name||chosen.id}」已归档，请选择未归档的信用卡账户。`);
    if(chosen.currency!==incoming.currency)throw Error(`账户「${chosen.name||chosen.id}」的币种与账单「${name}」不一致。`);
    if(chosen.kind!=='信用卡')throw Error(`账户「${chosen.name||chosen.id}」不是信用卡类型，请重新选择。`);
    if(incoming.cardNumber!=null&&String(incoming.cardNumber).trim()!=='') {
      if(!chosen.cardNumber)throw Error(`账户「${chosen.name||chosen.id}」尚未配置完整卡号，请先填写或明确新建账单账户。`);
      if(completeCardNumber(chosen)!==completeCardNumber(incoming))throw Error(`账户「${chosen.name||chosen.id}」的卡号与账单不一致，请重新核对。`);
    }
  }

  function newAccount(incoming) {
    const account={
      id:incoming.id,
      name:incoming.name,
      currency:incoming.currency,
      kind:'信用卡',
      openingBalance:0,
      hidden:false,
    };
    if(incoming.statementKey!==undefined)account.statementKey=clone(incoming.statementKey);
    if(Array.isArray(incoming.cardLast4s))account.cardLast4s=clone(incoming.cardLast4s);
    if(incoming.cardNumber!=null&&String(incoming.cardNumber).trim()!=='')account.cardNumber=clone(incoming.cardNumber);
    return account;
  }

  function makeAccountPlan(options,existingAccounts) {
    const incoming=Array.isArray(options.accounts)?options.accounts:[];
    const choices=options.choices&&typeof options.choices==='object'?options.choices:{};
    const requestedNew=new Set((Array.isArray(options.newAccountIds)?options.newAccountIds:[]).map(id));
    const accounts=clone(existingAccounts);
    const accountIds=Object.fromEntries(incoming.map(account=>[id(account.id),undefined]));
    const unresolved=[];
    const mapped=new Map();
    const newIds=new Set();
    let added=0,matchedByCard=0;

    for(const account of incoming) {
      if(!account||account.id==null||account.id==='')throw Error('信用卡账单账户缺少稳定账户 ID。');
      if(mapped.has(id(account.id)))throw Error(`信用卡账单账户「${account.id}」重复。`);
      const key=id(account.id),selected=own(choices,account.id)?choices[account.id]:undefined;
      const wantsNew=requestedNew.has(key);
      if(selected!=null&&selected!==''&&wantsNew)throw Error(`账户「${account.name||account.id}」不能同时归入已有账户和新建。`);
      if(selected!=null&&selected!=='') {
        const chosen=accountById(existingAccounts,selected);
        validateExistingAccount(account,chosen);
        mapped.set(key,chosen);
        accountIds[key]=chosen.id;
      } else if(wantsNew) {
        if(accountById(existingAccounts,account.id))throw Error(`新建信用卡账户 ID「${account.id}」已存在，请改用现有账户归属。`);
        const created=newAccount(account);
        accounts.push(created);
        mapped.set(key,created);
        accountIds[key]=created.id;
        newIds.add(key);
        added++;
      } else {
        if(options.allowUnresolved===true) {
          unresolved.push(account.id);
          mapped.set(key,undefined);
          accountIds[key]=undefined;
        } else throw Error(`请为信用卡账单账户「${account.name||account.id}」选择现有账户或明确新建。`);
      }
    }
    return {accounts,accountIds,unresolved,mapped,newIds,added,matchedByCard};
  }

  function defaultCategory(entry,role) {
    // 「退款」是独立单层收入分类：账单退款行默认落「退款」，
    // 资金方向（income 正数）与核对/statement-links 口径不变。
    if(role==='refund')return '退款';
    if(role==='repayment')return '转账';
    if(role==='installmentPrincipal')return '转账';
    return '其他支出';
  }

  function classifyEntry(entry,role,classify) {
    if(typeof classify==='function') {
      const result=classify(clone(entry));
      if(result&&typeof result==='object')return clone(result);
    }
    if(role==='creditAdjustment')return {confirmed:false};
    return {};
  }

  function applyClassification(item,entry,role,classify) {
    const prediction=classifyEntry(entry,role,classify);
    if(prediction&&typeof prediction==='object') {
      if(prediction.category!==undefined)item.category=prediction.category;
      if(prediction.confidence!==undefined)item.confidence=prediction.confidence;
      if(prediction.confirmed!==undefined)item.confirmed=prediction.confirmed;
      if(prediction.reason!==undefined)item.reason=prediction.reason;
      for(const field of ['reviewType','needsReview','refundStatus']) if(prediction[field]!==undefined)item[field]=prediction[field];
    }
    // 分类器把退款识别为 reviewType:'refund' 但给的是收入兜底名；退款行
    // 统一落独立「退款」分类（普通其他收入行不受影响）。
    if(role==='refund'&&prediction&&prediction.reviewType==='refund')item.category='退款';
    if(item.category==null||item.category==='')item.category=defaultCategory(entry,role);
    if(role==='creditAdjustment'&&prediction.confirmed===undefined)item.confirmed=false;
    if(role==='creditAdjustment'&&item.confidence===undefined)item.confidence=.5;
  }

  function mapOrdinary(entry,item,role,card,classify) {
    if(card) {
      item.accountId=card.id;
      item.account=card.name;
    }
    if(role==='purchase') {
      item.role='purchase';
      item.flow='expense';
    } else if(role==='refund') {
      item.role='refund';
      item.flow='income';
    } else if(role==='creditAdjustment') {
      item.role='creditAdjustment';
      item.flow='expense';
    }
    applyClassification(item,entry,role,classify);
    return item;
  }

  function mapInstallment(entry,item,card) {
    const amount=cents(entry.amount);
    if(amount==null)throw Error(`分期本金「${entry.id}」的金额无效。`);
    const absolute=Math.abs(amount)/100;
    if(card) {
      item.accountId=card.id;
      item.account=card.name;
      item.targetAccountId=card.id;
      item.targetAccount=card.name;
    } else {
      item.targetAccountId=item.accountId;
      item.targetAccount=item.account;
    }
    item.targetCurrency=item.currency;
    item.role='installmentPrincipal';
    item.flow='transfer';
    item.amount=-absolute;
    item.targetAmount=absolute;
    item.category='转账';
    item.currency=entry.currency;
    return item;
  }

  function mapRepayment(entry,item,card,bank) {
    if(!bank||!card) {
      if(card) {
        item.accountId=card.id;
        item.account=card.name;
      }
      item.role='repayment';
      return item;
    }
    const amount=cents(entry.amount);
    if(amount==null)throw Error(`信用卡还款「${entry.id}」的金额无效。`);
    const absolute=Math.abs(amount)/100;
    item.accountId=bank.id;
    item.account=bank.name;
    item.targetAccountId=card.id;
    item.targetAccount=card.name;
    item.currency=bank.currency;
    item.flow='transfer';
    item.amount=-absolute;
    item.targetAmount=absolute;
    item.targetCurrency=entry.currency;
    item.category='转账';
    item.role='repayment';
    return item;
  }

  function statementIdentity(entry) {
    const line=lineOf(entry);
    if(!line||!text(line.documentKey)||!text(line.lineKey))return undefined;
    return {documentKey:text(line.documentKey),lineKey:text(line.lineKey)};
  }

  function matchingLinks(entry,statementLinks) {
    const identity=statementIdentity(entry);
    if(!identity)return [];
    return statementLinks.filter(link=>text(link?.documentKey)===identity.documentKey&&text(link?.lineKey)===identity.lineKey);
  }

  function reusableTransaction(link,validation,item,accounts) {
    const transaction=validation?.transaction||byId(accounts.transactions,link?.transactionId);
    if(!transaction)return {transaction:undefined,valid:false,same:false};
    return {
      transaction,
      valid:validation?.valid===true,
      same:validation?.valid===true&&S.samePlannedAccount(item,transaction,accounts.accounts),
    };
  }

  function buildPlan(options={}) {
    if(!options||typeof options!=='object')options={};
    if(!L)throw Error('缺少 QingZhangLedger。');
    if(!S||typeof S.validateLink!=='function'||typeof S.repaymentCandidates!=='function'||typeof S.samePlannedAccount!=='function')throw Error('缺少 QingZhangStatementLinks。');
    const entries=Array.isArray(options.entries)?options.entries:[];
    const existingAccounts=Array.isArray(options.existingAccounts)?options.existingAccounts:[];
    const existingTransactions=Array.isArray(options.existingTransactions)?options.existingTransactions:[];
    const statementLinks=Array.isArray(options.statementLinks)?options.statementLinks:[];
    const repaymentSources=options.repaymentSources&&typeof options.repaymentSources==='object'?options.repaymentSources:{};
    const repaymentLinks=options.repaymentLinks&&typeof options.repaymentLinks==='object'?options.repaymentLinks:{};
    const ignoredRepaymentIds=new Set(Array.isArray(options.ignoredRepaymentIds)?options.ignoredRepaymentIds.map(id):[]);
    const accountPlan=makeAccountPlan(options,existingAccounts);
    const accounts=accountPlan.accounts;
    const ledgerAccounts={accounts,transactions:existingTransactions};
    const items=[];
    const missingRepaymentSources=[];
    const ignoredRepayments=[];
    const candidates=[];
    const conflicts=[];
    const reusedPairs=[];
    const warnings=[];
    const claimed=new Map();
    let installmentWarning=false;

    function conflict(entry,type,message,extra={}) {
      conflicts.push({entry:clone(entry),entryId:entry.id,type,message,...clone(extra)});
    }

    function claim(entry,transaction,link) {
      if(!statementIdentity(entry)) {
        conflict(entry,'missingStatementIdentity','缺少原始账单行身份，不能创建还款复用关联。');
        return false;
      }
      const transactionId=id(transaction?.id);
      if(!transactionId) {
        conflict(entry,'invalidRepaymentChoice','现有还款缺少稳定交易 ID，不能复用。');
        return false;
      }
      if(claimed.has(transactionId)) {
        conflict(entry,'sharedRepayment','同一笔现有转账不能被两条信用卡还款共同复用。',{transactionId,otherEntryId:claimed.get(transactionId)});
        return false;
      }
      claimed.set(transactionId,entry.id);
      reusedPairs.push([id(entry.id),{transaction:clone(transaction),link:clone(link)}]);
      return true;
    }

    for(const entry of entries) {
      if(!entry||entry.id==null||entry.id==='')throw Error('信用卡交易缺少稳定 ID。');
      const role=roleOf(entry),card=accountPlan.mapped.get(id(entry.accountId));
      if(!accountPlan.mapped.has(id(entry.accountId)))throw Error(`交易「${entry.id}」引用了未知的信用卡账单账户「${entry.accountId}」。`);
      let item=clone(entry);
      let bank;
      if(role==='repayment'&&ignoredRepaymentIds.has(id(entry.id))) {
        ignoredRepayments.push(clone(item));
        continue;
      }
      if(role==='repayment') {
        bank=validBankSource(entry,existingAccounts,repaymentSources);
        if(!bank)missingRepaymentSources.push(entry.id);
      }
      if(role==='installmentPrincipal')item=mapInstallment(entry,item,card);
      else if(role==='repayment')item=mapRepayment(entry,item,card,bank);
      else item=mapOrdinary(entry,item,role,card,options.classify);
      if(role==='installmentPrincipal')installmentWarning=true;
      items.push(item);
      if(role!=='repayment'||!bank||!card)continue;

      const manual=own(repaymentLinks,entry.id)?repaymentLinks[entry.id]:undefined;
      const links=matchingLinks(entry,statementLinks);
      const oldResults=[];
      for(const link of links) {
        let validation;
        try {
          validation=S.validateLink(link,{accounts,transactions:existingTransactions,importBatches:options.importBatches||[]});
        } catch(error) {
          validation={valid:false,reason:error.message||'关联验证失败。'};
        }
        const result=reusableTransaction(link,validation,item,ledgerAccounts);
        oldResults.push({link,validation,...result});
      }

      for(const result of oldResults) {
        if(result.valid&&!result.same)conflict(entry,'accountMismatch','旧关联的保留交易与本次信用卡账户或还款计划不一致，请重新核对。',{link:clone(result.link),transaction:clone(result.transaction)});
      }
      const validOld=oldResults.filter(result=>result.valid&&result.same);
      if(validOld.length>1)conflict(entry,'ambiguousStatementLinks','同一原始还款存在多个有效关联，请重新核对。');
      if(manual==null||manual==='') {
        if(validOld.length===1) {
          // A valid old association is authoritative. Do not replace it with a
          // merely similar candidate or ask for a second confirmation.
          claim(entry,validOld[0].transaction,validOld[0].link);
          continue;
        }
      }

      if(manual==='new')continue;
      if(manual!=null&&manual!=='') {
        const list=S.repaymentCandidates(clone(item),existingTransactions,accounts);
        const selected=list.filter(transaction=>id(transaction?.id)===id(manual));
        if(selected.length!==1) {
          // An explicit choice must still select one live candidate. Returning
          // the complete candidate list lets the app repair a stale selection.
          conflict(entry,'invalidRepaymentChoice','人工选择的还款不在当前有效候选中，请重新选择具体现有转账。',{transactionId:manual});
          if(list.length)candidates.push({entry:clone(item),transactions:clone(list)});
        } else {
          // Selecting an exact transaction is an explicit fresh decision; an
          // invalid old link must not turn it into an automatic merge.
          claim(entry,selected[0],null);
        }
        continue;
      }

      // Invalid, deleted, withdrawn, or edited old associations never cause an
      // automatic skip. They are rechecked against the live candidate set.
      const list=S.repaymentCandidates(clone(item),existingTransactions,accounts);
      if(!list.length)continue;
      const available=[];
      for(const transaction of list) {
        const transactionId=id(transaction.id);
        if(!transactionId)continue;
        if(claimed.has(transactionId)) {
          conflict(entry,'sharedRepaymentCandidate','候选现有转账已被本批另一条还款复用，请选择其他转账或明确新增。',{transactionId});
          continue;
        }
        const related=statementLinks.filter(link=>id(link?.transactionId)===transactionId);
        let blocked=false;
        for(const link of related) {
          let validation;
          try {
            validation=S.validateLink(link,{accounts,transactions:existingTransactions,importBatches:options.importBatches||[]});
          } catch(error) {
            validation={valid:false};
          }
          if(validation.valid) {
            // A live association already assigns this retained transfer to a
            // different original line. It cannot be offered for auto-reuse.
            if(!oldResults.some(result=>result.valid&&id(result.link?.id)===id(link.id)))blocked=true;
          }
        }
        if(!blocked)available.push(transaction);
      }
      if(available.length)candidates.push({entry:clone(item),transactions:clone(available)});
    }

    if(installmentWarning)warnings.push(INSTALLMENT_WARNING);
    const reused=Object.fromEntries(reusedPairs);
    return {
      items:clone(items),
      accounts:clone(accounts),
      accountIds:clone(accountPlan.accountIds),
      added:accountPlan.added,
      openings:0,
      matchedByCard:accountPlan.matchedByCard,
      unresolved:clone(accountPlan.unresolved),
      reused:clone(reused),
      candidates:clone(candidates),
      conflicts:clone(conflicts),
      missingRepaymentSources:clone(missingRepaymentSources),
      ignoredRepayments:clone(ignoredRepayments),
      warnings:clone(warnings),
    };
  }

  root.QingZhangCreditCardImport={buildPlan};
})(typeof window==='undefined'?globalThis:window);
