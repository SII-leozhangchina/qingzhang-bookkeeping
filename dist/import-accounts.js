(function(root) {
  'use strict';
  const L = root.QingZhangLedger;

  function walletOwner(source, rows) {
    const label = source === '微信' ? /^(?:微信昵称|微信支付昵称)\s*(?:[:：]\s*(.*))?$/u
      : source === '支付宝' ? /^(?:支付宝[账帐][户号]|账单所属[账帐]号|[账帐]号)\s*(?:[:：]\s*(.*))?$/u : null;
    if (!label) return '';
    const owners = new Set();
    for (const row of rows) {
      const cells = row.map(value => String(value ?? '').trim()).filter(Boolean);
      const match = cells[0]?.match(label);
      if (!match) continue;
      const owner = (match[1] || cells[1] || '').trim().replace(/^(?:\[([^\]]+)\]|【([^】]+)】)$/u, (_, ascii, full) => ascii || full).trim();
      if (owner && owner.length <= 160 && !/^[*＊\s-]+$/u.test(owner)) owners.add(owner);
    }
    return owners.size === 1 ? [...owners][0] : '';
  }

  async function walletStatement({source, owner = '', documentKey, currency, methodKey = '', methodLabel = ''}) {
    const key = JSON.stringify([source, owner, currency, owner ? '' : documentKey]);
    const prefix = source === '支付宝' ? 'alipay' : 'wechat';
    const signature = JSON.stringify([prefix + '-payment-method-v1',documentKey,'收/付款方式',methodKey.trim(),currency]);
    const digest = await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature));
    const groupKey = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const wallet = {key, source, owner, currency, id:'wallet:' + root.crypto.randomUUID(), name:source};
    const group = {key:groupKey, incomingId:prefix + '-method:' + groupKey, walletKey:key, methodKey, label:methodLabel || '未注明', currency, itemIds:[]};
    const account = {id:group.incomingId, name:wallet.name, kind:source, currency, openingBalance:0, hidden:false, paymentMethodGroup:groupKey, walletKey:key};
    return {wallet, group, account};
  }

  function availableWalletName(base, currency, accounts) {
    const names = new Set(accounts.filter(a => a.currency === currency).map(a => a.name));
    const name = base.slice(0,56);
    if (!names.has(name)) return name;
    let index = 2;
    while (names.has(name + ' ' + index)) index++;
    return name + ' ' + index;
  }

  function walletAccounts(wallet, existing) {
    const available = existing.filter(a => !a.hidden && a.currency === wallet.currency);
    const binding = JSON.stringify([wallet.source, wallet.owner, wallet.currency]);
    const bound = wallet.owner ? available.filter(a => Array.isArray(a.walletStatementOwners) && a.walletStatementOwners.includes(binding)) : [];
    const candidates = available.filter(a => a.kind === wallet.source && !/^(?:alipay|wechat)-method:/.test(a.id));
    const matched = bound.length === 1 ? bound[0] : !bound.length && candidates.length === 1 ? candidates[0] : null;
    return {available, candidates, choice:matched?.id || '', reason:matched ? bound.length ? 'bound' : 'unique' : ''};
  }

  // Plan first; conflicts must never leave a partially modified ledger.
  function planAccounts(incoming, existing, existingTransactions = [], choices = {}, newWallets = []) {
    const accounts = existing.map(a => ({...a}));
    const accountIds=Object.create(null),appliedOpeningIds=[],unresolved=[];
    let added = 0, openings = 0, matchedByCard = 0;
    for (const a of incoming) {
      if (a.walletKey) {
        const targetId = choices[a.id];
        if (!targetId) { unresolved.push(a.id); continue; }
        let target = accounts.find(x => x.id === targetId);
        if (!target) {
          const wallet = newWallets.find(x => x.key === a.walletKey && x.id === targetId);
          if (!wallet) throw Error('钱包归属账户已失效，请重新选择。');
          target = {id:wallet.id, name:wallet.name, currency:wallet.currency, kind:wallet.source, openingBalance:0, hidden:false};
          accounts.push(target);
          added++;
        }
        if (target.hidden || target.currency !== a.currency) throw Error('请选择同币种、未归档的钱包归属账户。');
        accountIds[a.id] = target.id;
        continue;
      }
      const expectedKind=a.kind==='信用卡'?'信用卡':'银行';
      const byCard=a.cardNumber?L.findCardAccount(accounts,L.cardNumber(a.cardNumber),a.currency,expectedKind):undefined;
      const exactName=accounts.filter(x => x.name === a.name && x.currency === a.currency);
      const byName=exactName.length===1?exactName[0]:undefined;
      const selected=choices[a.id];
      if(selected){
        const chosen=accounts.find(x=>x.id===selected);
        if(!chosen||chosen.hidden||chosen.currency!==a.currency)throw Error(`账户「${a.name}」的归属已失效，请重新选择。`);
        if(a.kind==='信用卡'&&chosen.kind!=='信用卡')throw Error(`账单账户「${a.name}」只能归入信用卡账户。`);
        if(a.offerAccountChoice&&chosen.kind!=='银行')throw Error(`账户「${chosen.name}」不是银行类型，请重新选择。`);
        if(a.cardNumber){
          if(chosen.kind!==expectedKind)throw Error(`账户「${chosen.name}」不是${expectedKind}类型，请重新选择。`);
          if(!chosen.cardNumber)throw Error(`账户「${chosen.name}」尚未配置完整卡号，请先填写或明确新建账单账户。`);
          if(L.cardNumber(chosen.cardNumber)!==L.cardNumber(a.cardNumber))throw Error(`账户「${chosen.name}」的卡号与账单不一致，请重新核对。`);
        }
        accountIds[a.id]=chosen.id;
        // A user choice is the only way to create a stable source→ledger account
        // relation. Record it on the ledger account so a later import of the same
        // source account reuses it without merging by display name or mask.
        if(a.offerAccountChoice&&chosen.id!==a.id){
          for(const x of accounts){
            if(!Array.isArray(x.statementAccountIds)||!x.statementAccountIds.includes(a.id))continue;
            const rest=x.statementAccountIds.filter(id=>id!==a.id);
            if(rest.length)x.statementAccountIds=rest;else delete x.statementAccountIds;
          }
          const linked=Array.isArray(chosen.statementAccountIds)?chosen.statementAccountIds:[];
          if(!linked.includes(a.id))chosen.statementAccountIds=[...linked,a.id];
        }
        if(a.bankOpening){
          const hasHistory=existingTransactions.some(t=>t.accountId===chosen.id||(!t.accountId&&t.account===chosen.name&&t.currency===chosen.currency));
          if(!chosen.bankOpening&&!hasHistory&&L.cents(chosen.openingBalance)===0){
            Object.assign(chosen,{openingBalance:a.openingBalance,openingDate:a.openingDate,bankOpening:a.bankOpening});
            openings++;appliedOpeningIds.push(a.id);
          }
        }
        continue;
      }
      if(a.statementKey){
        if(byCard){accountIds[a.id]=byCard.id;matchedByCard++;continue;}
        if(byName&&byName.kind===a.kind){accountIds[a.id]=byName.id;continue;}
        if(exactName.length||byName){unresolved.push(a.id);continue;}
        const last4s=Array.isArray(a.cardLast4s)?a.cardLast4s:[];
        const matches=last4s.length===1?accounts.filter(x=>!x.hidden&&x.kind==='信用卡'&&x.currency===a.currency&&x.cardNumber&&L.cardNumber(x.cardNumber).slice(-4)===last4s[0]):[];
        if(matches.length===1){accountIds[a.id]=matches[0].id;continue;}
        unresolved.push(a.id);continue;
      }
      // Alipay payment-method groups must never be merged by a coincidental
      // display name. The stable group id may, however, match an account that
      // this same statement group created during an earlier partial import.
      if(a.requireManualChoice){
        const sameGroup=accounts.find(x=>x.id===a.id);
        if(sameGroup){accountIds[a.id]=sameGroup.id;continue;}
        accounts.push({...a});accountIds[a.id]=a.id;added++;
        if(a.bankOpening){openings++;appliedOpeningIds.push(a.id);}
        continue;
      }
      // Verified bank statements that opt in to an existing-account choice never
      // merge by a coincidental name or mask: only a stable source→ledger
      // relation (recorded when the user explicitly chose the account) or the
      // account this same statement created earlier (stable incoming id) is
      // reused. Same-name accounts stay separate.
      if(a.offerAccountChoice){
        const sameStatementAccount=accounts.find(x=>x.id===a.id||(Array.isArray(x.statementAccountIds)&&x.statementAccountIds.includes(a.id)&&!x.hidden&&x.kind==='银行'&&x.currency===a.currency));
        if(sameStatementAccount){
          accountIds[a.id]=sameStatementAccount.id;
          const hasHistory=existingTransactions.some(t=>t.accountId===sameStatementAccount.id||(!t.accountId&&t.account===sameStatementAccount.name&&t.currency===sameStatementAccount.currency));
          if(a.bankOpening&&!sameStatementAccount.bankOpening&&!hasHistory&&L.cents(sameStatementAccount.openingBalance)===0){
            Object.assign(sameStatementAccount,{openingBalance:a.openingBalance,openingDate:a.openingDate,bankOpening:a.bankOpening});
            openings++;appliedOpeningIds.push(a.id);
          }
          continue;
        }
        // The choice flag is import metadata only; never persist it on the
        // account that lands in the ledger.
        const created={...a};delete created.offerAccountChoice;
        accounts.push(created);accountIds[a.id]=a.id;added++;
        if(a.bankOpening){openings++;appliedOpeningIds.push(a.id);}
        continue;
      }
      if(byCard&&byName&&byCard.id!==byName.id)throw Error(`账户「${a.name}」与银行卡号对应不同账户，请先在账户页核对。`);
      const found=byCard||byName;
      if (!found) {accounts.push({...a});accountIds[a.id]=a.id;added++;if(a.bankOpening){openings++;appliedOpeningIds.push(a.id);}continue;}
      accountIds[a.id]=found.id;
      if(byCard)matchedByCard++;
      if(a.cardNumber){
        if(found.kind!==expectedKind)throw Error(`账户「${found.name}」不是${expectedKind}类型，请先在账户页修改类型并配置卡号。`);
        if(!found.cardNumber)throw Error(`账户「${found.name}」尚未配置银行卡号，请先在账户页填写后重新导入。`);
        if(L.cardNumber(found.cardNumber)!==L.cardNumber(a.cardNumber))throw Error(`账户「${found.name}」的银行卡号与账单不一致，请先核对。`);
      }
      if (a.bankOpening) {
        const hasHistory=existingTransactions.some(t=>t.accountId===found.id||(!t.accountId&&t.account===found.name&&t.currency===found.currency));
        if (!found.bankOpening && !hasHistory && L.cents(found.openingBalance)===0) {
          Object.assign(found,{openingBalance:a.openingBalance,openingDate:a.openingDate,bankOpening:a.bankOpening});
          openings++;appliedOpeningIds.push(a.id);
        }
      }
    }
    return {accounts,added,openings,matchedByCard,accountIds,appliedOpeningIds,unresolved};
  }
  root.QingZhangImportAccounts = {planAccounts, walletOwner, walletStatement, walletAccounts, availableWalletName};
})(typeof window === 'undefined' ? globalThis : window);
