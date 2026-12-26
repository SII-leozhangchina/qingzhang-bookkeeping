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
  function normalize(t) {
    return {...t,id:String(t.id),amount:cents(t.amount)/100,flow:flowOf(t),currency:t.currency||'CNY',
      time:t.time||`${t.date} 00:00:00`,account:t.account||t.source||'未指定',accountId:t.accountId||'',
      targetAccount:t.targetAccount||'',targetAccountId:t.targetAccountId||'',
      tags:Array.isArray(t.tags)?[...new Set(t.tags.map(String).filter(Boolean))]:[],
      confirmed:t.confirmed!==false,source:t.source||'手动',note:t.note||'',merchant:t.merchant||'未命名交易'};
  }
  // Account IDs are authoritative; imported names can still be provider aliases.
  function syncAccountNames(accounts, transactions) {
    const byId = new Map(accounts.map(a => [a.id, a]));
    for (const t of transactions) {
      const from = byId.get(t.accountId), to = byId.get(t.targetAccountId);
      if (from) t.account = from.name;
      if (to) t.targetAccount = to.name;
    }
    return transactions;
  }
  // Recognize explicit wallet-product operations only, never a merchant mention.
  function holdingMove(t) {
    const raw=t.raw||{};
    const values=['交易类型','交易分类','商品名称','商品','交易说明'].map(k=>String(raw[k]||'').replace(/\s/g,''));
    if(values.some(v=>v==='转入零钱通-来自零钱'))return {product:'零钱通',direction:'in'};
    if(values.some(v=>v==='零钱通转出-到零钱'))return {product:'零钱通',direction:'out'};
    if(values.some(v=>['余额宝-转入','余额宝转入','转入余额宝'].includes(v)))return {product:'余额宝',direction:'in'};
    if(values.some(v=>['余额宝-转出到余额','余额宝转出到余额'].includes(v)))return {product:'余额宝',direction:'out'};
    return null;
  }
  function holdingProduct(t) {
    return holdingMove(t)?.product || '';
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
      for(const t of g.transactions){
        const out=holdingMove(t)?.direction==='out';
        const from=out?target:g.account,to=out?g.account:target;
        Object.assign(t,{flow:'transfer',category:'其他转账',amount:-Math.abs(t.amount),accountId:from.id,account:from.name,targetAccountId:to.id,targetAccount:to.name,targetAmount:Math.abs(t.amount),targetCurrency:to.currency,holdingProduct:g.product,reason:mode==='combined'?'用户选择合并统计：账户内部划转':'用户选择单独记账：'+(out?'从'+g.product+'转出':'转入'+g.product)});
      }
    }
    return groups;
  }
  function category(t,categories) {return categories.find(c=>c.label===t.category && c.flow===flowOf(t));}
  function parentOf(t,categories) {return category(t,categories)?.parent || t.parent || t.category || '未分类';}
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
  function clauseMatch(t,c,categories) {
    const field=c.field||'merchant', op=c.op||'contains';
    let actual=field==='amount'?Math.abs(t.amount):field==='parent'?parentOf(t,categories):field==='flow'?flowOf(t):field==='tags'?(t.tags||[]).join(' '):String(t[field]||'');
    const expected=String(c.value??'').trim();if(!expected)return true;
    if(field==='amount'){const n=Number(expected);if(!Number.isFinite(n))return false;return op==='gte'?actual>=n:op==='lte'?actual<=n:actual===n;}
    actual=String(actual).toLowerCase();const val=expected.toLowerCase();
    return op==='eq'?actual===val:op==='not'? !actual.includes(val):actual.includes(val);
  }
  function filter(rows, f={}, categories=[]) {
    return rows.filter(t=>{
      const amount=Math.abs(t.amount),text=[t.merchant,t.note,t.category,parentOf(t,categories),t.account,t.targetAccount,t.source,...(t.tags||[])].join(' ').toLowerCase();
      if(f.search&&!text.includes(f.search.toLowerCase()))return false;
      if(f.from&&t.date<f.from || f.to&&t.date>f.to)return false;
      if(f.source&&f.source!=='all'&&t.source!==f.source)return false;
      if(f.flow&&f.flow!=='all'&&flowOf(t)!==f.flow)return false;
      if(f.category&&f.category!=='all'&&keyOf({flow:flowOf(t),label:t.category})!==f.category)return false;
      if(f.parent&&f.parent!=='all'&&`${flowOf(t)}|${parentOf(t,categories)}`!==f.parent)return false;
      if(f.account&&f.account!=='all'&&t.account!==f.account&&t.targetAccount!==f.account)return false;
      if(f.tag&&f.tag!=='all'&&(f.tag==='__untagged__'?(t.tags||[]).length>0:!(t.tags||[]).includes(f.tag)))return false;
      if(f.currency&&f.currency!=='all'&&t.currency!==f.currency)return false;
      if(f.status==='confirmed'&&!t.confirmed || f.status==='pending'&&t.confirmed)return false;
      if(f.min!==''&&f.min!=null&&amount<Number(f.min) || f.max!==''&&f.max!=null&&amount>Number(f.max))return false;
      const clauses=(f.clauses||[]).filter(c=>String(c.value??'').trim());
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
    // Single-level categories use parentOf's fallback. Preserve their stored form.
    if(categories.some(c=>typeof c?.label!=='string'||!c.label.trim()||
      (c.parent!=null&&typeof c.parent!=='string')||
      !['expense','income','transfer'].includes(c.flow)))throw new Error('备份分类数据不完整。');
    return {...data,transactions,accounts,categories};
  }
  const rules = {flowNames,cents,sum,cardNumber,maskedCardNumber,findBankAccount,findCardAccount,today,localDate,validDate,dayOffset,flowOf,keyOf,normalize,syncAccountNames,holdingProduct,holdingCandidates,applyHoldingChoices,category,parentOf,range,previousRange,filter,sort,summary,group,trend,balanceEvents,balances,validateBackup};
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = rules;
  else root.QingZhangLedger = rules;
})(typeof window==='undefined'?globalThis:window);
