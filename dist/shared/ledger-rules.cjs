(function(root) {
  'use strict';
  const flowNames = {expense:'支出',income:'收入',transfer:'转账',balance:'余额调整'};
  const cents = n => Math.round(Number(n || 0) * 100);
  const sum = values => values.reduce((total, n) => total + cents(n), 0) / 100;
  function cardNumber(value) {
    const raw=String(value??'').trim();
    if(!raw)return '';
    if(!/^[\d\s-]+$/.test(raw))throw new Error('银行卡号只能包含数字、空格或连字符。');
    const digits=raw.replace(/[\s-]/g,'');
    if(!/^\d{8,24}$/.test(digits))throw new Error('银行卡号需要 8 至 24 位数字。');
    return digits;
  }
  const maskedCardNumber=value=>{const digits=String(value||'').replace(/[\s-]/g,'');return digits?`•••• ${digits.slice(-4)}`:'';};
  const findCardAccount=(accounts,number,currency,kind='银行')=>{const digits=cardNumber(number);return digits?accounts.find(a=>a.kind===kind&&a.currency===currency&&String(a.cardNumber||'').replace(/[\s-]/g,'')===digits):undefined;};
  const findBankAccount=(accounts,number,currency)=>findCardAccount(accounts,number,currency,'银行');
  const localDate = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const today = () => localDate(new Date());
  const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
  const dayOffset = (date, n) => {const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
  const flowOf = t => t.flow || (t.category==='转账'?'transfer':Number(t.amount)>0?'income':'expense');
  const keyOf = c => `${c.flow}|${c.label}`;
  const isInboxPending = t => t.inboxPending === true && t.confirmed === false;
  // A Qingzhang transaction export carries the user's original review status.
  // Two header shapes are recognised (both restore confirmation state):
  //  - legacy two-tier exports: 清账ID + 二级分类 + 收支类型;
  //  - single-tier exports:     清账ID + 分类 + 收支类型.
  function exportedReviewStatus(raw) {
    // Spreadsheet readers lowercase Latin characters in header names.
    if (!(raw?.['清账id'] || raw?.['清账ID'])) return '';
    if (!Object.hasOwn(raw,'二级分类') && !Object.hasOwn(raw,'分类')) return '';
    if (!Object.hasOwn(raw,'收支类型')) return '';
    return ['待确认','已确认'].includes(raw['状态']) ? raw['状态'] : '';
  }
  // The concrete category cell of a ledger export: legacy exports keep the
  // specific second-tier name in 二级分类; new single-tier exports use 分类.
  function exportedCategory(raw) {
    return String(raw?.['二级分类'] || raw?.['分类'] || '').trim();
  }
  function restoreExportedReview(t, status, categories) {
    const original = exportedCategory(t.raw);
    // '退款' is a built-in single-tier income category even before it is
    // registered in the ledger's category list; never demote an archived
    // refund row to a generic income fallback.
    if (categories.some(c => c.flow === t.flow && c.label === original) ||
        (t.flow === 'income' && original === '退款')) {
      t.category = original;
      delete t.parent;
    }
    t.confirmed = status === '已确认';
    if (t.confirmed) {
      t.confidence = 1;
      t.reason = '保留已确认的导出记录';
      delete t.reviewType;
      delete t.needsReview;
      if (t.refundStatus === 'unmatched') t.refundStatus = 'acknowledged';
    }
    return t;
  }
  function normalize(t) {
    return {...t,id:String(t.id),amount:cents(t.amount)/100,flow:flowOf(t),currency:t.currency||'CNY',
      time:t.time||`${t.date} 00:00:00`,account:t.account||t.source||'未指定',accountId:t.accountId||'',
      targetAccount:t.targetAccount||'',targetAccountId:t.targetAccountId||'',
      tags:Array.isArray(t.tags)?[...new Set(t.tags.map(String).filter(Boolean))]:[],
      // 来源缺失语义（''/null/undefined）必须原样保留为 ''：展示层
      // （transactions 页 sourceLabel/isMissingSource）据此渲染「来源未知」。
      // 旧写法 t.source||'手动' 会在客户端读取时把真空来源伪装成手动记账，
      // 让缺失来源行在所有可达展示路径上都不可能显示「来源未知」。
      // 手动写入方（saveCofferEntry/saveEntry）自带 source:'手动' 默认，不受影响。
      confirmed:t.confirmed!==false,source:t.source??'',note:t.note||'',merchant:t.merchant||'未命名交易'};
  }
  // Account IDs are authoritative; imported names can still be provider aliases.
  function originalEntryAccount(entry, accounts, target = false) {
    if (!entry) return null;
    const id = target ? entry.targetAccountId : entry.accountId;
    if (id) return accounts.find(account => account.id === id);
    const name = target ? entry.targetAccount : entry.account;
    const currency = target ? entry.targetCurrency || entry.currency : entry.currency;
    const matches = accounts.filter(account => account.name === name && account.currency === currency);
    return matches.length === 1 ? matches[0] : null;
  }
  function editableEntryAccounts(entry, accounts, target = false) {
    const original = originalEntryAccount(entry, accounts, target);
    const currency = target ? entry?.flow === 'transfer' && (entry.targetCurrency || original?.currency || entry.currency) : entry?.currency;
    if (fixedStatementRoles.has(entry?.statementLine?.role)) return original ? [original] : [];
    return accounts.filter(account => account.id === original?.id || (!account.hidden && (!currency || account.currency === currency)));
  }
  function syncAccountNames(accounts, transactions) {
    const byId = new Map(accounts.map(a => [a.id, a]));
    for (const t of transactions) {
      const from = byId.get(t.accountId), to = byId.get(t.targetAccountId);
      if (from) t.account = from.name;
      if (to) t.targetAccount = to.name;
    }
    return transactions;
  }
  const fixedStatementRoles = new Set(['purchase','refund','creditAdjustment','installmentPrincipal','repayment']);

  function canReassignEntryAccount(entry) {
    if (!entry || fixedStatementRoles.has(entry.statementLine?.role)) return false;
    const flow = flowOf(entry);
    return flow === 'income' || flow === 'expense';
  }

  function rowsForAccountChange(ledger, ids) {
    const selected = new Set(ids);
    const rows = ledger.transactions.filter(t => selected.has(t.id));
    if (!selected.size || selected.size !== rows.length) throw Error('所选交易已变化，请重新选择。');
    if (!rows.every(canReassignEntryAccount)) throw Error('批量更改仅适用于可编辑的收入和支出。');
    return rows;
  }

  function compatibleAccounts(ledger, rows) {
    const currency = rows[0].currency || 'CNY';
    if (rows.some(t => (t.currency || 'CNY') !== currency)) return [];
    return ledger.accounts.filter(a => !a.hidden && a.currency === currency);
  }

  function bulkAccountOptions(ledger, ids) {
    return compatibleAccounts(ledger, rowsForAccountChange(ledger, ids));
  }

  function changeEntryAccounts(ledger, ids, targetId) {
    const rows = rowsForAccountChange(ledger, ids);
    const account = compatibleAccounts(ledger, rows).find(a => a.id === targetId);
    if (!account) throw Error('请选择与所选交易币种一致的未归档账户。');
    let changed = 0;
    for (const t of rows) {
      if (t.accountId === account.id && t.account === account.name) continue;
      t.accountId = account.id;
      t.account = account.name;
      changed++;
    }
    return changed;
  }

  // Recognize explicit wallet-product operations only, never a merchant mention.
  function holdingProduct(t) {
    const raw=t.raw||{};
    const values=['交易类型','交易分类','商品名称','商品','交易说明'].map(k=>String(raw[k]||'').replace(/\s/g,''));
    if(values.some(v=>v==='转入零钱通-来自零钱'))return '零钱通';
    if(values.some(v=>['余额宝-转入','余额宝转入','转入余额宝'].includes(v)))return '余额宝';
    return '';
  }
  function holdingCandidates(accounts, transactions) {
    const groups=new Map();
    for(const t of transactions){
      const product=holdingProduct(t);
      if(!product||t.targetAccountId||t.targetAccount)continue;
      const account=accounts.find(a=>a.id===t.accountId)||accounts.find(a=>a.name===t.account&&a.currency===t.currency);
      if(!account)throw Error('请先确认理财划转的归属账户。');
      const key=JSON.stringify([account.id,product]);
      if(!groups.has(key))groups.set(key,{key,account,product,transactions:[]});
      groups.get(key).transactions.push(t);
    }
    return [...groups.values()];
  }
  function applyHoldingChoices(accounts, transactions, choices={}) {
    const groups=holdingCandidates(accounts,transactions);
    for(const g of groups){
      const mode=choices[g.key]||g.account.holdingPolicies?.[g.product]?.mode;
      if(!['combined','separate'].includes(mode))throw Error(`请选择「${g.account.name}」的${g.product}合并统计还是单独记账。`);
    }
    for(const g of groups){
      const saved=g.account.holdingPolicies?.[g.product];
      const mode=choices[g.key]||saved?.mode;
      let target=g.account;
      if(mode==='separate'){
        target=accounts.find(a=>a.id===saved?.targetAccountId&&a.id!==g.account.id&&a.currency===g.account.currency);
        if(!target){
          const id='holding:'+JSON.stringify([g.account.id,g.product]);
          target=accounts.find(a=>a.id===id&&a.currency===g.account.currency);
          if(!target){target={id,name:g.account.name+' · '+g.product,currency:g.account.currency,kind:'投资',openingBalance:0,hidden:false};accounts.push(target);}
        }
      }
      g.account.holdingPolicies={...g.account.holdingPolicies,[g.product]:{mode,targetAccountId:target.id}};
      for(const t of g.transactions)Object.assign(t,{flow:'transfer',category:'转账',amount:-Math.abs(t.amount),accountId:g.account.id,account:g.account.name,targetAccountId:target.id,targetAccount:target.name,targetAmount:Math.abs(t.amount),targetCurrency:target.currency,holdingProduct:g.product,reason:mode==='combined'?'用户选择合并统计：账户内部划转':'用户选择单独记账：转入'+g.product});
    }
    return groups;
  }
  function category(t,categories) {return categories.find(c=>c.label===t.category && c.flow===flowOf(t));}
  // Single-tier taxonomy: the concrete category label IS the grouping key.
  // parentOf is kept as a compatibility alias so legacy callers (insights,
  // money-flows, organization filters) group/filter by the specific category
  // instead of merging distinct categories under an old parent label.
  function parentOf(t,categories) {return t.category || '未分类';}
  // A legacy saved 'parent' filter/clause may still name an old first-tier
  // group. Registered members are authoritative: when the catalog has
  // categories with that exact legacy parent, membership is restricted to
  // those members only (a same-named concrete label must NOT widen the set).
  // Only when no members exist does the name resolve as a single-tier
  // concrete category key. Never a merge key.
  function legacyParentMembers(categories,flow,name) {
    return (categories||[]).filter(c=>c.flow===flow&&c.parent===name);
  }
  function parentKeyMatch(t,categories,flow,name) {
    const members=legacyParentMembers(categories,flow,name);
    if(members.length)return members.some(c=>c.label===t.category);
    return parentOf(t,categories)===name;
  }
  // Substring semantics for search/contains clauses: concrete label first;
  // legacy parent membership only through registered definitions.
  function parentTextMatch(t,categories,needle) {
    if(parentOf(t,categories).toLowerCase().includes(needle))return true;
    const c=category(t,categories);
    return Boolean(c&&c.parent&&String(c.parent).toLowerCase().includes(needle));
  }
  function range(preset, anchor=today()) {
    const d=new Date(anchor+'T12:00:00');const y=d.getFullYear(),m=d.getMonth();
    if(preset==='month')return {from:`${anchor.slice(0,7)}-01`,to:anchor};
    if(preset==='lastMonth')return {from:localDate(new Date(y,m-1,1)),to:localDate(new Date(y,m,0))};
    if(preset==='year')return {from:`${y}-01-01`,to:anchor};
    if(preset==='30days')return {from:dayOffset(anchor,-29),to:anchor};
    if(preset==='week')return {from:dayOffset(anchor,-((d.getDay()+6)%7)),to:anchor};
    return {from:'',to:''};
  }
  function previousRange(from,to,year=false) {
    if(!validDate(from)||!validDate(to)||from>to)return null;
    if(year){const shift=d=>{const [y,m,day]=d.split('-').map(Number);return localDate(new Date(y-1,m-1,Math.min(day,new Date(y-1,m,0).getDate())));};return {from:shift(from),to:shift(to)};}
    const days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
    return {from:dayOffset(from,-days),to:dayOffset(from,-1)};
  }
  // Account-scoped membership: a row belongs to account A when either leg
  // carries A's id (transfers count for BOTH accounts). Legacy rows without
  // any id on that leg fall back to name + currency so same-name accounts
  // of different currencies stay isolated. A present id never falls back.
  function accountMatch(txn, account) {
    if (!txn || !account || !account.id) return false;
    const currency = account.currency || 'CNY';
    if (txn.accountId) { if (txn.accountId === account.id) return true; }
    else if (txn.account === account.name && (txn.currency || 'CNY') === currency) return true;
    if (txn.targetAccountId) { if (txn.targetAccountId === account.id) return true; }
    else if (txn.targetAccount && txn.targetAccount === account.name && (txn.targetCurrency || txn.currency || 'CNY') === currency) return true;
    return false;
  }
  function filterByAccount(rows, account) {
    if (!account || !account.id) return [...rows];
    return rows.filter(t => accountMatch(t, account));
  }
  // categoryAny：C 的 currentLedger 把旧 parent 条件迁移成的具体分类集合
  // 子句 {field:'categoryAny', op:'in'|'notIn', values:[具体分类名], flows:[flow…]}。
  // 'in' = 行 flow ∈ flows 且 label ∈ values（子句内 OR）；'notIn' = 其否定
  //（旧 parent 'not' 的德摩根）。flows 缺席时不做 flow 限制（纯 label 集合，
  // 早期契约形状）。分类名是身份键：大小写敏感精确集合成员，绝不 lowercase、
  // 绝不做文本/parent 展开（防 'A'/'a' 互串、防扩围）。契约上限：values≤1000
  // 项、每项≤200 字符。脏/超限 values 保守处理：in 绝不命中（宁可少看）；
  // notIn 绝不排除（保持迁移前旧条件「非该组成员」的保守语义，不因一个坏值
  // 把整个可视集清空，也不因丢弃子句而扩围）。空 values 视为无效子句
  //（预过滤丢弃，不参与 AND/OR）。
  function categoryAnyValues(c) {
    if(!Array.isArray(c.values)||c.values.length>1000)return null;
    const values=[];
    for(const v of c.values){
      if(typeof v!=='string')return null;
      const name=v.trim();
      if(!name||name.length>200)return null;
      values.push(name);
    }
    return values.length?values:null;
  }
  function categoryAnyFlows(c) {
    if(c.flows===undefined)return null; // 缺席 = 不限 flow（纯 label 契约）
    // 服务端深检（server-ledger-validate）限 flows≤4 且为合法 flow；消费端
    // 同口径防御：超限/脏形状保守处理（in 绝不命中、notIn 绝不清空）。
    if(!Array.isArray(c.flows)||!c.flows.length||c.flows.length>4)return null;
    const flows=[];
    for(const f of c.flows){
      if(typeof f!=='string'||!flowNames[f])return null;
      flows.push(f);
    }
    return flows;
  }
  function clauseMatch(t,c,categories) {
    const field=c.field||'merchant', op=c.op||'contains';
    if(field==='categoryAny'){
      const values=categoryAnyValues(c);
      if(!values)return op==='notIn';
      const flows=categoryAnyFlows(c);
      if(c.flows!==undefined&&!flows)return op==='notIn'; // 脏 flows 同保守口径
      const hit=(!flows||flows.includes(flowOf(t)))&&values.includes(String(t.category||'').trim());
      return op==='notIn'?!hit:hit;
    }
    const expected=String(c.value??'').trim();if(!expected)return true;
    // 'parent' clauses address the single-tier category; legacy parent names
    // resolve through registered membership only (no same-name widening).
    if(field==='parent'){
      const actual=parentOf(t,categories).toLowerCase(),val=expected.toLowerCase(),flow=flowOf(t);
      if(op==='eq'){
        const members=legacyParentMembers(categories,flow,expected);
        if(members.length)return members.some(c=>c.label===t.category);
        return actual===val;
      }
      if(op==='not')return !parentTextMatch(t,categories,val);
      return parentTextMatch(t,categories,val);
    }
    let actual=field==='amount'?Math.abs(t.amount):field==='flow'?flowOf(t):field==='tags'?(t.tags||[]).join(' '):String(t[field]||'');
    if(field==='amount'){const n=Number(expected);if(!Number.isFinite(n))return false;return op==='gte'?actual>=n:op==='lte'?actual<=n:actual===n;}
    actual=String(actual).toLowerCase();const val=expected.toLowerCase();
    return op==='eq'?actual===val:op==='not'? !actual.includes(val):actual.includes(val);
  }
  function filter(rows, f={}, categories=[]) {
    return rows.filter(t=>{
      const amount=Math.abs(t.amount);
      // Single-tier search text: the concrete category label only. A legacy
      // first-tier name still resolves through registered category membership
      // (search convenience), never by merging categories.
      const text=[t.merchant,t.note,t.category,t.account,t.targetAccount,t.source,...(t.tags||[])].join(' ').toLowerCase();
      if(f.search){
        const needle=f.search.toLowerCase();
        if(!text.includes(needle)&&!categories.some(c=>c.parent&&String(c.parent).toLowerCase().includes(needle)&&c.label===t.category&&c.flow===flowOf(t)))return false;
      }
      if(f.from&&t.date<f.from || f.to&&t.date>f.to)return false;
      if(f.source&&f.source!=='all'&&t.source!==f.source)return false;
      if(f.flow&&f.flow!=='all'&&flowOf(t)!==f.flow)return false;
      if(f.category&&f.category!=='all'&&keyOf({flow:flowOf(t),label:t.category})!==f.category)return false;
      if(f.parent&&f.parent!=='all'){
        const [pf,...rest]=String(f.parent).split('|'),pname=rest.join('|');
        if(flowOf(t)!==pf||!parentKeyMatch(t,categories,pf,pname))return false;
      }
      if(f.account&&f.account!=='all'&&t.account!==f.account&&t.targetAccount!==f.account)return false;
      // accountId: exact-id clause only (both transfer legs); no name/currency
      // fallback here — callers needing legacy fallback use filterByAccount.
      if(f.accountId&&f.accountId!=='all'&&t.accountId!==f.accountId&&t.targetAccountId!==f.accountId)return false;
      if(f.tag&&f.tag!=='all'&&(f.tag==='__untagged__'?(t.tags||[]).length>0:!(t.tags||[]).includes(f.tag)))return false;
      if(f.currency&&f.currency!=='all'&&t.currency!==f.currency)return false;
      if(f.status==='confirmed'&&!t.confirmed || f.status==='pending'&&t.confirmed)return false;
      if(f.min!==''&&f.min!=null&&amount<Number(f.min) || f.max!==''&&f.max!=null&&amount>Number(f.max))return false;
      // categoryAny 子句只有 values 没有 value：预过滤必须放行（含脏/超限
      // values——交由 clauseMatch 保守处理），否则 AND 组合下被当空子句
      // 丢弃会把范围扩大成全部（S 审计 P0）。仅空/全空白数组或 values 缺席
      // 视为无效子句；非数组的脏形状保留给 clauseMatch 保守拒绝，绝不丢弃扩围。
      const clauses=(f.clauses||[]).filter(c=>{
        if(!c)return false;
        if(c.field==='categoryAny'){
          if(Array.isArray(c.values))return c.values.some(v=>typeof v==='string'&&v.trim());
          return c.values!=null;
        }
        return String(c.value??'').trim();
      });
      if(clauses.length && !(f.logic==='or'?clauses.some(c=>clauseMatch(t,c,categories)):clauses.every(c=>clauseMatch(t,c,categories))))return false;
      return true;
    });
  }
  function sort(rows, order='date-desc') {
    return [...rows].sort((a,b)=>order.startsWith('amount')?(Math.abs(a.amount)-Math.abs(b.amount))*(order.endsWith('asc')?1:-1):`${a.time||a.date}|${a.id}`.localeCompare(`${b.time||b.date}|${b.id}`)*(order.endsWith('asc')?1:-1));
  }
  function summary(rows) {
    const expenseRows=rows.filter(t=>flowOf(t)==='expense'),incomeRows=rows.filter(t=>flowOf(t)==='income');
    const expense=sum(expenseRows.map(t=>-t.amount)),income=sum(incomeRows.map(t=>t.amount)),net=sum([income,-expense]);
    const amounts=expenseRows.map(t=>-t.amount).sort((a,b)=>a-b),mid=Math.floor(amounts.length/2);
    return {count:rows.length,expense,income,net,expenseCount:expenseRows.length,incomeCount:incomeRows.length,
      transfer:sum(rows.filter(t=>flowOf(t)==='transfer').map(t=>Math.abs(t.amount))),
      average:amounts.length?expense/amounts.length:0,median:amounts.length?(amounts.length%2?amounts[mid]:(amounts[mid-1]+amounts[mid])/2):0,
      max:amounts.length?Math.max(...amounts):0,activeDays:new Set(rows.filter(t=>['expense','income'].includes(flowOf(t))).map(t=>t.date)).size,
      savingsRate:income?net/income*100:null};
  }
  // 'parent' dimension is a compatibility alias of the single-tier category:
  // group by the concrete label, never merge distinct categories that once
  // shared an old first-tier parent.
  function group(rows,dimension='parent',flow='expense',categories=[]) {
    const groups=new Map();
    for(const t of rows.filter(t=>flowOf(t)===flow)){
      const names=dimension==='parent'?[parentOf(t,categories)]:dimension==='tags'?(t.tags?.length?t.tags:['无标签']):[t[dimension]||'未指定'];
      for(const name of names){const g=groups.get(name)||{name,amount:0,count:0};g.amount+=cents(flow==='expense'?-t.amount:t.amount);g.count++;groups.set(name,g);}
    }
    return [...groups.values()].map(g=>({...g,amount:g.amount/100})).sort((a,b)=>b.amount-a.amount);
  }
  function bucket(date, unit) {
    if(unit==='day')return date;
    if(unit==='week'){const d=new Date(date+'T12:00:00Z');return dayOffset(date,-((d.getUTCDay()+6)%7));}
    return unit==='year'?date.slice(0,4):date.slice(0,7);
  }
  function trend(rows,from,to,unit='month') {
    if(!from||!to){const dates=rows.map(t=>t.date).sort();from=dates[0]||today();to=dates.at(-1)||from;}
    const groups=new Map();let cursor=from;
    // Bound chart cardinality without dropping records: switch very long daily series to months.
    if((Date.parse(to)-Date.parse(from))/86400000>730 && unit==='day')unit='month';
    while(cursor<=to){const key=bucket(cursor,unit);if(!groups.has(key))groups.set(key,[]);
      if(unit==='year')cursor=`${Number(cursor.slice(0,4))+1}-01-01`;
      else if(unit==='month'){const d=new Date(cursor+'T12:00:00');cursor=localDate(new Date(d.getFullYear(),d.getMonth()+1,1));}
      else cursor=dayOffset(cursor,unit==='week'?7:1);
    }
    for(const t of rows){if(t.date<from||t.date>to)continue;const key=bucket(t.date,unit);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
    return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([date,items])=>({date,...summary(items)}));
  }
  // One account-matching and amount implementation for balances and asset replay.
  // Index lists preserve legacy same-name matches; a present ID never falls back.
  function balanceEvents(accounts,transactions) {
    const byId=new Map(),byName=new Map(),events=[];
    const index=(map,key,i)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(i);};
    accounts.forEach((a,i)=>{index(byId,a.id,i);index(byName,a.name,i);});
    const add=(t,id,name,currency,amount)=>{
      for(const i of (id?byId.get(id):byName.get(name))||[]){
        if(accounts[i].currency===currency)events.push({date:t.date,index:i,cents:cents(amount)});
      }
    };
    for(const t of transactions){
      add(t,t.accountId,t.account,t.currency,t.amount);
      if(flowOf(t)==='transfer')add(t,t.targetAccountId,t.targetAccount,t.targetCurrency||t.currency,t.targetAmount??Math.abs(t.amount));
    }
    return events;
  }
  function balances(accounts,transactions,asOf='9999-12-31') {
    const values=accounts.map(a=>a.openingDate&&a.openingDate>asOf?0:cents(a.openingBalance));
    for(const event of balanceEvents(accounts,transactions))if(!(event.date>asOf))values[event.index]+=event.cents;
    return accounts.map((a,i)=>({...a,balance:values[i]/100}));
  }
  // 取得 normalizeCategoryIcon（唯一权威）。浏览器：页面脚本已加载核心，直接取
  // window.QingZhangCofferLocal；Node 独立使用（require 本文件、未装核心）：
  // 同步 require ../hz-ui/coffer-local-core.js（Node ≥22.13 支持 require ESM）
  // 并缓存。无 require 且全局缺席时返回 null，由调用方保守丢弃 icon。
  let cachedIconNormalizer=null;
  function categoryIconNormalizer() {
    const live=root&&root.QingZhangCofferLocal;
    if(live&&typeof live.normalizeCategoryIcon==='function')return live.normalizeCategoryIcon;
    if(cachedIconNormalizer)return cachedIconNormalizer;
    if(typeof require==='function'){
      try{require('../hz-ui/coffer-local-core.js');}catch{}
      const loaded=root&&root.QingZhangCofferLocal;
      if(loaded&&typeof loaded.normalizeCategoryIcon==='function')cachedIconNormalizer=loaded.normalizeCategoryIcon;
    }
    return cachedIconNormalizer;
  }
  function validateBackup(data) {
    if(data?.format!=='qingzhang-backup'||data.version!==2||!Array.isArray(data.transactions))throw new Error('请选择清账 JSON 备份文件。');
    const transactions=data.transactions.map(t=>{
      if(!t.id||!validDate(t.date)||typeof t.amount!=='number'||!Number.isFinite(t.amount)||Math.abs(t.amount)>1e12||!flowNames[t.flow])throw new Error('备份包含无效交易，尚未导入。');
      return normalize(t);
    });
    if(new Set(transactions.map(t=>t.id)).size!==transactions.length)throw new Error('备份包含重复的交易 ID。');
    const accounts=Array.isArray(data.accounts)?data.accounts:[];
    if(accounts.some(a=>!a.id||!a.name||!a.currency||!Number.isFinite(a.openingBalance)))throw new Error('备份账户数据不完整。');
    for(const a of accounts)if(a.cardNumber!==undefined&&a.cardNumber!==''){
      if(!['银行','信用卡'].includes(a.kind))throw new Error('备份中的银行卡号只能属于银行或信用卡账户。');
      cardNumber(a.cardNumber);
    }
    const categories=Array.isArray(data.categories)?data.categories:[];
    // Single-tier categories only need label + flow. Legacy two-tier backups
    // carrying a parent are still accepted verbatim (the parent is inert
    // legacy metadata; grouping/filtering never merges by it).
    if(categories.some(c=>!c.label||!['expense','income','transfer'].includes(c.flow)))throw new Error('备份分类数据不完整。');
    // 分类图标（可选 category.icon，格式由 hz-ui/coffer-local-core.js
    // normalizeCategoryIcon 唯一定义）在导入/读取边界做同口径清洗：浏览器
    // 由页面脚本先加载核心；Node 独立使用时（require 本文件、未装核心）在
    // 首次需要时同步 require 该经典脚本（Node ≥22.13 支持 require ESM），
    // 取 globalThis.QingZhangCofferLocal 并缓存，绝不把 Node globals 带到
    // 浏览器。核心确实缺席时保守丢弃该字段（安全默认：绝不让未校验的
    // icon 进入下一次保存被服务端 400 拒绝）；合法 icon 规范化后写回，
    // 空/auto/超长/伪 PNG/其他 scheme 删字段恢复自动图标。旧备份（无 icon
    // 字段）逐字不变。
    const normalizeIcon=categoryIconNormalizer();
    const cleanedCategories=categories.map(c=>{
      if(!c||typeof c!=='object'||!Object.hasOwn(c,'icon'))return c;
      let icon='';
      if(normalizeIcon){try{icon=normalizeIcon(c.icon);}catch{icon='';}}
      if(typeof icon==='string'&&icon)return {...c,icon};
      const {icon:_invalidIcon,...rest}=c;
      return rest;
    });
    return {...data,transactions,accounts,categories:cleanedCategories};
  }
  // 单层分类投影：新的导出/备份只保留具体分类名。删除旧一级 parent 字段，
  // 绝不改写分类名本身，也绝不因旧父级相同而合并不同分类；其余字段
  // （颜色、关键词、确认状态、金额、币种、revision 相关元数据）原样保留。
  function singleTierLedger(data) {
    const stripParent=value=>{const {parent,...rest}=value||{};return rest;};
    const next={...data};
    if(Array.isArray(data.transactions))next.transactions=data.transactions.map(t=>t&&typeof t==='object'?stripParent(t):t);
    if(Array.isArray(data.categories))next.categories=data.categories.map(c=>c&&typeof c==='object'?stripParent(c):c);
    if(Array.isArray(data.templates))next.templates=data.templates.map(t=>t&&typeof t==='object'&&t.entry&&typeof t.entry==='object'?{...t,entry:stripParent(t.entry)}:t);
    return next;
  }
  const rules = {flowNames,cents,sum,cardNumber,maskedCardNumber,findBankAccount,findCardAccount,today,localDate,validDate,dayOffset,flowOf,keyOf,isInboxPending,exportedReviewStatus,exportedCategory,restoreExportedReview,normalize,originalEntryAccount,editableEntryAccounts,syncAccountNames,canReassignEntryAccount,bulkAccountOptions,changeEntryAccounts,holdingProduct,holdingCandidates,applyHoldingChoices,category,parentOf,singleTierLedger,range,previousRange,accountMatch,filterByAccount,filter,sort,summary,group,trend,balanceEvents,balances,validateBackup};
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = rules;
  else root.QingZhangLedger = rules;
})(typeof window==='undefined'?globalThis:window);
