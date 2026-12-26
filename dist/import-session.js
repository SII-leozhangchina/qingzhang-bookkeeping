(function(root){
'use strict';
const clone=value=>JSON.parse(JSON.stringify(value));
// Prepare on copies: a rejected save must not rewrite either the ledger or its preview.
function prepareCommit(ledger,draft,{deduplicate,alignImportedAccounts,accountKindForSource,uid}){
  const L=root.QingZhangLedger,state=clone(ledger);
  const {items:staged,metadata:stagedMetadata,creditPlan,repaymentPolicies:repaymentPolicyDrafts=[],holdingChoices:stagedHoldingChoices={},source}=clone(draft);
  const stagedAccountChoices=new Map(draft.accountChoices||[]),stagedRepaymentLinks=new Map(draft.repaymentLinks||[]),selectedIds=new Set(draft.selectedIds),ignoredMethodGroups=new Set(draft.ignoredMethodGroups||[]);
  const originalItems=new Map((draft.originalItems||staged).map(t=>[t.id,t]));
  const creditItemsById=new Map((creditPlan?.items||[]).map(item=>[item.id,item]));
  if(creditItemsById.size){
    for(const t of staged){const original=creditItemsById.get(t.id);if(original){t.accountId=original.accountId;t.account=original.account;}}
  }
  const selected=staged.filter(t=>selectedIds.has(t.id)&&!ignoredMethodGroups.has(originalItems.get(t.id)?.paymentMethodGroupKey||t.paymentMethodGroupKey));
  if(creditItemsById.size){
    for(const t of selected){const original=creditItemsById.get(t.id);if(original){t.accountId=original.accountId;t.account=original.account;}}
  }
  const selectedIncomingIds=new Set(selected.flatMap(t=>{const orig=originalItems.get(t.id);return [orig?.accountId||t.accountId,orig?.targetAccountId||t.targetAccountId].filter(Boolean);}));
  const selectedOriginalIds=new Set(selected.map(t=>t.id));
  const usedChoices=new Set([...stagedAccountChoices].filter(([id])=>selectedIncomingIds.has(id)).map(([,id])=>id));
  const entryAccountOverrides=new Map(draft.entryAccountOverrides||[]);
  for(const id of entryAccountOverrides.keys())if(!selectedOriginalIds.has(id))entryAccountOverrides.delete(id);
  const remap=new Map(stagedAccountChoices);
  let before,recordBatch=false,result;
  if(staged.some(t=>t.source==='待指定')&&!source)throw Error('请选择账单来源');
  const incomingAccountsById=new Map((stagedMetadata?.accounts||[]).map(a=>[a.id,a]));
  staged.forEach(t=>{if(t.source==='待指定'){
    const incoming=incomingAccountsById.get(t.accountId);
    const originalAccount=t.account;
    t.source=source;if(t.account==='待指定')t.account=source;
    if(incoming){incoming.name=t.account;incoming.kind=accountKindForSource(source);}
    if(t.account!==originalAccount)t.accountId='';
  }});
  let accountsToPlan=(stagedMetadata?.accounts||[]).filter(a=>!(a.kind==='信用卡'&&a.statementKey)&&(!remap.has(a.id)||a.offerAccountChoice)&&(!creditPlan?selectedIncomingIds.has(a.id):!stagedMetadata?.paymentMethodGroups?.length||selectedIncomingIds.has(a.id)));
  let mappedAccounts=usedChoices.size;
  if(creditPlan&&(creditPlan.unresolved?.length||creditPlan.conflicts?.length||creditPlan.missingRepaymentSources?.length))throw Error('请先核对信用卡账户、还款来源和归属冲突，再确认导入。');
  if(creditPlan?.candidates?.some(c=>!stagedRepaymentLinks.has(c.entry.id)))throw Error('请逐笔选择要复用的具体还款转账，或明确新增一笔。');
  const creditReused=Object.values(creditPlan?.reused||{});
  const plan=root.QingZhangImportAccounts.planAccounts(accountsToPlan,creditPlan?.accounts||(state.demo?[]:state.accounts),state.demo?[]:state.transactions,Object.fromEntries(stagedAccountChoices));
  if(!draft.linkOnly&&!selected.length&&!plan.added&&!plan.openings&&!mappedAccounts&&!creditReused.length)throw Error('没有需要导入的交易或账户变更。');
  alignImportedAccounts(selected,plan);
  if(stagedAccountChoices.size||entryAccountOverrides.size){
    // Remap from the immutable incoming id/group, never from an account id
    // already changed by a per-entry edit. Chosen ids and names must agree.
    const accountsById=new Map([...state.accounts,...plan.accounts].map(a=>[a.id,a]));
    selected.forEach(t=>{
      const original=originalItems.get(t.id),incomingId=original?.accountId||t.accountId,incomingTargetId=original?.targetAccountId||t.targetAccountId;
      if(t.role)return;
      const override=entryAccountOverrides.get(t.id);
      const target=override||remap.get(incomingId)||'';
      if(target){
        const account=accountsById.get(target);
        if(account){t.accountId=account.id;t.account=account.name;}
      }
      const mappedTarget=incomingTargetId?remap.get(incomingTargetId)||'':'';
      if(mappedTarget){
        const targetAccount=accountsById.get(mappedTarget);
        if(targetAccount){t.targetAccountId=targetAccount.id;t.targetAccount=targetAccount.name;}
      }
    });
  }
  const {unique,duplicates}=deduplicate(selected,state.demo?[]:state.transactions,{reviewUncertain:true});
  L.applyHoldingChoices(plan.accounts,unique,stagedHoldingChoices);
  before=clone(state);recordBatch=Boolean(selected.length||plan.added||plan.openings||mappedAccounts||creditReused.length||repaymentPolicyDrafts.length);
  if(state.demo){state.transactions=[];state.accounts=[];state.demo=false;}state.accounts=plan.accounts;state.transactions.push(...unique);
  for(const {cardId,policy}of repaymentPolicyDrafts){const card=state.accounts.find(a=>a.id===cardId&&a.kind==='信用卡');if(card)card.repaymentPolicy=policy;}
  const reusedEntries=Object.entries(creditPlan?.reused||{});
  if(reusedEntries.length){
    const transactionsById=new Map(state.transactions.map(t=>[t.id,t]));
    const stagedById=new Map(staged.map(t=>[t.id,t]));
    for(const [entryId,reused]of reusedEntries){
      const transaction=transactionsById.get(reused.transaction.id),entry=stagedById.get(entryId);
      if(!transaction||!entry?.statementLine)throw Error('关联的还款或原始账单行已不存在，请重新核对。');
      state.statementLinks.push(reused.link||root.QingZhangStatementLinks.createLink({id:uid(),line:entry.statementLine,transaction,accounts:state.accounts}));
    }
  }
  const existingCategoryKeys=new Set(state.categories.map(x=>L.keyOf(x)));
  for(const c of stagedMetadata?.categories||[]){const key=L.keyOf(c);if(!existingCategoryKeys.has(key)){existingCategoryKeys.add(key);state.categories.push(c);}}
  state.tags=[...new Set([...state.tags,...unique.flatMap(t=>t.tags)])];
  result={added:unique.length,duplicates,skipped:staged.length-selected.length,accounts:plan.added,openings:plan.openings,mappedAccounts};
  return {state,before,recordBatch,result};
}
// Both statement imports and backup merges record undo metadata through this path.
function recordBatch(before,state,details){
  const batch=root.QingZhangImportBatches.record(before,state,details);
  if(batch.transactionIds.length||batch.createdAccounts.length||batch.openingChanges.length||batch.createdCategories.length||batch.addedTags.length||batch.statementLinks.length){
    if(!Array.isArray(state.importBatches))state.importBatches=[];
    const ids=new Set(batch.transactionIds);
    state.transactions.forEach(t=>{if(ids.has(t.id))t.importBatchId=batch.id;});
    state.importBatches.push(batch);
  }
}

// Own the draft and review transitions; the page supplies parsing/comparison and rendering.
function create({getLedger,matchSources,potentialDuplicates,reconcileBankBalances,onChange=()=>{}}){
  const draft={request:0};
  let previewItemsById=new Map();
  let creditItemsById=new Map();
  function reset(){previewItemsById=new Map();creditItemsById=new Map();Object.assign(draft,{request:draft.request+1,cross:null,crossChoices:new Map(),busy:false,committing:false,items:[],backup:null,metadata:null,fileNames:[],preview:null,candidates:[],duplicateDecisions:new Map(),accountChoices:new Map(),ignoredMethodGroups:new Set(),entryAccountOverrides:new Map(),repaymentSources:new Map(),repaymentLinks:new Map(),repaymentDrafts:new Map(),repaymentOverrides:new Set(),holdingChoices:{},restoreApproved:false});}
  function preview(result){
    draft.holdingChoices={};draft.committing=false;
    draft.items=clone(result.items);draft.preview=result;draft.candidates=result.candidates||[];
    previewItemsById=new Map((result.items||[]).map(t=>[t.id,t]));
    creditItemsById=new Map((result.creditItems||[]).map(t=>[t.id,t]));
    draft.duplicateDecisions=new Map();draft.accountChoices=new Map(Object.entries(result.creditChoices||{}));
    draft.ignoredMethodGroups=new Set();draft.entryAccountOverrides=new Map();draft.repaymentSources=new Map();draft.repaymentLinks=new Map();draft.repaymentDrafts.clear();draft.repaymentOverrides.clear();
    if(result.metadata)draft.metadata=result.metadata;
    draft.cross=null;draft.crossChoices=new Map();
    if(result.creditItems?.length||matchSources)recalculateImportPlan({preserveDecisions:false});
  }
function selectedCreditAccount(entry){
  const raw=creditItemsById.get(entry.id)||entry;
  const rawAccountId=raw.accountId;
  const mapped=draft.accountChoices.get(rawAccountId)||rawAccountId;
  return getLedger().accounts.find(a=>a.id===mapped)||draft.preview?.creditPlan?.accounts?.find(a=>a.id===mapped)||(draft.metadata?.accounts||[]).find(a=>a.id===mapped);
}
function validRepaymentBank(account,currency){return account&&!account.hidden&&account.kind==='银行'&&account.currency===currency;}
function repaymentDraftFor(entry){
  const card=selectedCreditAccount(entry),policy=card?.repaymentPolicy;
  const fallback={mode:policy?.mode==='record'?'record':'ignore',accountId:policy?.accountId||'',remember:false};
  return {...fallback,...draft.repaymentDrafts.get(entry.id)};
}
function ignoredRepaymentIds(){return new Set(draft.items.filter(t=>t.role==='repayment'&&!draft.repaymentOverrides.has(t.id)&&repaymentDraftFor(t).mode!=='record').map(t=>t.id));}
function validateRepaymentDrafts(){
  for(const entry of draft.items.filter(t=>t.role==='repayment'&&!ignoredRepaymentIds().has(t.id))){
    const policy=repaymentDraftFor(entry),account=getLedger().accounts.find(a=>a.id===policy.accountId);
    if(!validRepaymentBank(account,entry.currency))throw Error(`信用卡「${selectedCreditAccount(entry)?.name||entry.account}」的默认付款账户已失效或币种不匹配，请重新选择后再导入。`);
  }
  for(const [id,targetId]of draft.accountChoices){
    const incoming=(draft.metadata?.accounts||[]).find(a=>a.id===id),target=getLedger().accounts.find(a=>a.id===targetId);
    if(incoming?.paymentMethodGroup&&(!target||target.hidden||target.currency!==incoming.currency))throw Error('支付宝收/付款方式的归属账户已失效或币种不匹配，请重新选择。');
  }
}
function buildCreditPlan({entries,accounts,allowUnresolved=false}={}){
  if(!entries?.length)return {items:[],accounts:getLedger().demo?[]:clone(getLedger().accounts),accountIds:{},added:0,openings:0,unresolved:[],reused:{},candidates:[],conflicts:[],missingRepaymentSources:[],ignoredRepayments:[],warnings:[]};
  const newAccountIds=accounts.filter(a=>!draft.accountChoices.has(a.id)&&!getLedger().accounts.some(existing=>existing.id===a.id)).map(a=>a.id);
  const repaymentSources={};
  for(const entry of entries.filter(t=>t.role==='repayment')){
    const id=entry.id;
    if(draft.repaymentSources.has(id)){repaymentSources[id]=draft.repaymentSources.get(id);continue;}
    const policy=repaymentDraftFor(entry);
    if(policy.mode==='record'){
      const account=getLedger().accounts.find(a=>a.id===policy.accountId);
      if(validRepaymentBank(account,entry.currency))repaymentSources[id]=account.id;
    }
  }
  return root.QingZhangCreditCardImport.buildPlan({entries,accounts,existingAccounts:getLedger().demo?[]:getLedger().accounts,existingTransactions:getLedger().demo?[]:getLedger().transactions,choices:Object.fromEntries(draft.accountChoices),newAccountIds,repaymentSources,repaymentLinks:Object.fromEntries(draft.repaymentLinks),ignoredRepaymentIds:[...ignoredRepaymentIds()],statementLinks:getLedger().statementLinks||[],importBatches:getLedger().importBatches||[],allowUnresolved});
}
function currentCreditPlan(){
  const creditAccounts=(draft.metadata?.accounts||[]).filter(a=>a.kind==='信用卡'&&a.statementKey);
  const entries=draft.items.map(entry=>{
    const original=creditItemsById.get(entry.id)||entry;
    return {...original,merchant:entry.merchant,amount:entry.amount,date:entry.date,time:entry.time,category:entry.category,note:entry.note,tags:entry.tags,confirmed:entry.confirmed,accountId:original.accountId};
  });
  return buildCreditPlan({entries,accounts:creditAccounts});
}

function methodGroupFor(item){const key=item?.paymentMethodGroupKey;return (draft.metadata?.paymentMethodGroups||[]).find(g=>g.key===key);}
function originalIncomingId(item){const original=previewItemsById.get(item?.id)||item;return original?.accountId||item?.accountId||'';}
function originalIncomingIds(item){const original=previewItemsById.get(item?.id)||item;return [original?.accountId||item?.accountId||'',original?.targetAccountId||item?.targetAccountId||''].filter(Boolean);}
function selectedImportItems({includeSkipped=false,includeCross=false}={}){const credit=draft.preview?.creditPlan,reused=new Set(Object.keys(credit?.reused||{})),ignored=new Set((credit?.ignoredRepayments||[]).map(t=>t.id)),ledgerTxnIds=draft.repaymentLinks.size?new Set((getLedger().transactions||[]).map(old=>old.id)):null;return draft.items.filter(t=>(includeCross||!draft.cross?.omitted.has(t.id))&&!draft.ignoredMethodGroups.has(t.paymentMethodGroupKey)&&!ignored.has(t.id)&&(includeSkipped||!isSkipDecision(draft.duplicateDecisions.get(t.id)))&&!reused.has(t.id)&&!(ledgerTxnIds&&isReusedStatementEntry(t,ledgerTxnIds)));}
function isSkipDecision(decision){return decision==='skip'||decision?.choice==='skip';}
function duplicateTarget(decision){return typeof decision==='object'?decision.transactionId:'';}
function isReusedStatementEntry(t,ledgerTxnIds){const id=draft.repaymentLinks.get(t.id);return Boolean(id&&id!=='new'&&(ledgerTxnIds?ledgerTxnIds.has(id):(getLedger().transactions||[]).some(old=>old.id===id)));}
function recalculateImportPlan({preserveDecisions=true}={}){
  const result=draft.preview;if(!result||draft.backup)return;
  const previousDecisions=draft.duplicateDecisions;
  const itemsById=new Map(draft.items.map(t=>[t.id,t]));
  const resetIds=[...draft.entryAccountOverrides.keys()].filter(id=>{
    const current=itemsById.get(id),original=previewItemsById.get(id);
    const sameFinancialShape=current&&original&&current.accountId===original.accountId&&current.amount===original.amount&&current.date===original.date&&current.time===original.time&&current.merchant===original.merchant&&current.note===original.note;
    return sameFinancialShape;
  });
  resetIds.forEach(id=>draft.entryAccountOverrides.delete(id));
  const originalById=new Map([...previewItemsById,...creditItemsById]);
  if(result.creditItems?.length){
    const plan=currentCreditPlan();result.creditPlan=plan;
    const mapped=new Map(plan.items.map(t=>[t.id,t]));
    draft.items=draft.items.map(t=>mapped.get(t.id)||t);
  }
  const accounts=(draft.metadata?.accounts||[]).filter(a=>!(a.kind==='信用卡'&&a.statementKey));
  const byId=new Map(accounts.map(a=>[a.id,a]));
  const openLedgerAccounts=new Map((getLedger().accounts||[]).filter(a=>!a.hidden).map(a=>[a.id,a]));
  for(const t of draft.items){
    if(t.role)continue;
    const original=originalById.get(t.id)||t,originalId=original.accountId||t.accountId,originalTargetId=original.targetAccountId||t.targetAccountId;
    if(originalTargetId){
      const mappedTargetId=draft.accountChoices.get(originalTargetId)||originalTargetId;
      const mappedTarget=openLedgerAccounts.get(mappedTargetId)||byId.get(mappedTargetId);
      if(mappedTarget){t.targetAccountId=mappedTarget.id;t.targetAccount=mappedTarget.name;}
    }
    if(!byId.get(originalId)?.offerAccountChoice&&!draft.metadata?.paymentMethodGroups?.length&&original.accountId!==t.accountId)continue;
    const override=draft.entryAccountOverrides.get(t.id),choice=draft.accountChoices.get(originalId);
    const resetOverride=Boolean(override)&&draft.entryAccountOverrides.has(t.id)&&original.accountId===t.accountId;
    const targetId=resetOverride?choice||originalId:draft.entryAccountOverrides.has(t.id)?override:choice||originalId;
    if(resetOverride)draft.entryAccountOverrides.delete(t.id);
    const target=openLedgerAccounts.get(targetId)||byId.get(targetId);
    if(target){t.accountId=target.id;t.account=target.name;}
  }
  if(matchSources)draft.cross=matchSources(selectedImportItems({includeSkipped:true,includeCross:true}),getLedger(),draft.crossChoices);
  const selectedIds=new Set(selectedImportItems({includeSkipped:true}).flatMap(originalIncomingIds));
  const planBase=result.creditPlan?.accounts||(getLedger().demo?[]:getLedger().accounts);
  result.accountPlan=root.QingZhangImportAccounts.planAccounts(accounts.filter(a=>selectedIds.has(a.id)),planBase,getLedger().demo?[]:getLedger().transactions,Object.fromEntries(draft.accountChoices));
  result.candidates=potentialDuplicates(selectedImportItems({includeSkipped:true}),getLedger().demo?[]:getLedger().transactions);
  if(draft.cross?.groups.length){
    const involved=new Set(draft.cross.groups.flatMap(g=>[g.row.id,...g.options.map(o=>o.target.id)]));
    result.candidates=result.candidates.filter(c=>!involved.has(c.id));
  }
  draft.candidates=result.candidates;
  const valid=new Map(result.candidates.map(c=>[c.id,new Set(c.similar.map(t=>t.id))]));
  draft.duplicateDecisions=new Map();
  if(preserveDecisions)for(const [id,decision]of previousDecisions){
    if(valid.has(id)&&(!duplicateTarget(decision)||valid.get(id).has(duplicateTarget(decision))))draft.duplicateDecisions.set(id,decision);
  }
  const currentItemIds=new Set(draft.items.map(t=>t.id));
  for(const id of [...draft.repaymentLinks.keys()])if(!currentItemIds.has(id))draft.repaymentLinks.delete(id);
  result.bankReconciliations=reconcileBankBalances(result.bankItems||[],result.accountPlan,selectedImportItems(),getLedger().demo?[]:getLedger().transactions);
  const validHoldingAccounts=new Set(result.accountPlan.accounts.map(a=>a.id));
  for(const key of Object.keys(draft.holdingChoices)){try{const [accountId]=JSON.parse(key);if(!validHoldingAccounts.has(accountId))delete draft.holdingChoices[key];}catch{delete draft.holdingChoices[key];}}
}

function importAccountCandidates(){
  const plan=draft.preview?.accountPlan;
  if(!plan||!draft.metadata?.accounts)return [];
  const selectedIds=new Set(selectedImportItems({includeSkipped:true}).flatMap(originalIncomingIds));
  return draft.metadata.accounts.filter(a=>{
    if(a.paymentMethodGroup||!selectedIds.has(a.id))return false;
    if(a.offerAccountChoice)return true;
    const mapped=plan.accountIds[a.id];
    return mapped===a.id&&!plan.appliedOpeningIds.includes(a.id)&&!(a.bankOpening&&plan.openings);
  }).map(a=>({...a,plan}));
}

function choosePaymentMethodAccount(groupKey,value){
  const group=(draft.metadata?.paymentMethodGroups||[]).find(g=>g.key===groupKey);
  if(!group)throw Error('找不到这个支付宝收/付款方式分组。');
  if(value==='ignore')draft.ignoredMethodGroups.add(groupKey);
  else{
    draft.ignoredMethodGroups.delete(groupKey);
    if(!value||value===`new:${group.incomingId}`)draft.accountChoices.delete(group.incomingId);
    else{
      const target=getLedger().accounts.find(a=>a.id===value&&!a.hidden&&a.currency===group.currency);
      if(!target)throw Error('请选择同币种、未归档的账户。');
      draft.accountChoices.set(group.incomingId,value);
    }
  }
  recalculateImportPlan({preserveDecisions:false});onChange();
}
function paymentMethodCandidates(){
  const groups=draft.metadata?.paymentMethodGroups||[];
  if(!groups.length)return [];
  const draftIds=new Set(draft.items.map(t=>t.id));
  const accountsById=new Map((draft.metadata?.accounts||[]).map(a=>[a.id,a]));
  return groups.filter(g=>g.itemIds.some(id=>draftIds.has(id))).map(group=>({...group,ignored:draft.ignoredMethodGroups.has(group.key),choice:draft.accountChoices.get(group.incomingId)||'',account:accountsById.get(group.incomingId)}));
}
function restoreImportEntry(id){
  const original=(draft.preview?.creditItems?.length?creditItemsById.get(id):previewItemsById.get(id));
  const index=draft.items.findIndex(t=>t.id===id);if(!original||index<0)return false;
  draft.items[index]=clone(original);draft.entryAccountOverrides.delete(id);
  draft.repaymentSources.delete(id);draft.repaymentLinks.delete(id);draft.repaymentDrafts.delete(id);draft.repaymentOverrides.delete(id);
  recalculateImportPlan({preserveDecisions:false});onChange();return true;
}
function setImportEntryAccountOverride(id,accountId){
  const item=draft.items.find(t=>t.id===id);if(!item)return;
  const group=methodGroupFor(item);
  if(!accountId||(group&&accountId===group.incomingId)){draft.entryAccountOverrides.delete(id);return;}
  if(!group)return;
  const target=getLedger().accounts.find(a=>a.id===accountId&&!a.hidden&&a.currency===item.currency);
  if(!target)throw Error('请选择同币种、未归档的账户。');draft.entryAccountOverrides.set(id,accountId);
}
function clearImportEntryAccountOverride(id){draft.entryAccountOverrides.delete(id);}
function chooseImportAccount(id,existingId){
  if(!importAccountCandidates().some(a=>a.id===id))throw Error('找不到这个待归属账户。');
  if(existingId)draft.accountChoices.set(id,existingId);
  else draft.accountChoices.delete(id);
  recalculateImportPlan();onChange();
}
function chooseCreditAccount(id,value){
  const account=(draft.metadata?.accounts||[]).find(a=>a.id===id&&a.kind==='信用卡');
  if(!account)throw Error('找不到这个信用卡账单账户。');
  draft.repaymentLinks.clear();
  for(const entry of draft.preview?.creditItems||[]){
    if(entry.accountId!==id)continue;
    draft.repaymentDrafts.delete(entry.id);draft.repaymentSources.delete(entry.id);draft.repaymentOverrides.delete(entry.id);
  }
  if(value===`new:${id}`)draft.accountChoices.delete(id);
  else if(value){
    const target=getLedger().accounts.find(a=>a.id===value&&!a.hidden&&a.kind==='信用卡'&&a.currency===account.currency);
    if(!target)throw Error('请选择同币种、未归档的信用卡账户。');
    draft.accountChoices.set(id,value);
  }else draft.accountChoices.delete(id);
  recalculateImportPlan({preserveDecisions:false});onChange();
}
function chooseRepaymentMode(id,mode){
  const entry=draft.items.find(t=>t.id===id&&t.role==='repayment');
  if(!entry||!['ignore','record'].includes(mode))throw Error('找不到这笔信用卡还款。');
  const policy=repaymentDraftFor(entry);
  draft.repaymentOverrides.delete(id);
  if(mode!=='record')draft.repaymentSources.delete(id);
  draft.repaymentDrafts.set(id,{...policy,mode});
  draft.repaymentLinks.delete(id);
  recalculateImportPlan({preserveDecisions:false});onChange();
}
function chooseRepaymentRemember(id,remember){
  const entry=draft.items.find(t=>t.id===id&&t.role==='repayment');
  if(!entry)throw Error('找不到这笔信用卡还款。');
  draft.repaymentDrafts.set(id,{...repaymentDraftFor(entry),remember:remember===true});
}
function chooseRepaymentSource(id,accountId){
  const entry=draft.items.find(t=>t.id===id&&t.role==='repayment');
  if(!entry)throw Error('找不到这笔信用卡还款。');
  const source=getLedger().accounts.find(a=>a.id===accountId&&!a.hidden&&a.kind==='银行'&&a.currency===entry.currency);
  if(accountId&&!source)throw Error('请选择同币种、未归档的付款银行账户。');
  draft.repaymentLinks.delete(id);
  if(accountId)draft.repaymentSources.set(id,accountId);else draft.repaymentSources.delete(id);
  draft.repaymentDrafts.set(id,{...repaymentDraftFor(entry),mode:'record',accountId});
  recalculateImportPlan({preserveDecisions:false});onChange();
}
function chooseRepaymentLink(id,transactionId){
  const candidate=draft.preview?.creditPlan?.candidates?.find(c=>c.entry.id===id);
  if(!candidate)throw Error('找不到这笔待核对的跨来源还款。');
  if(transactionId!=='new'&&!candidate.transactions.some(t=>t.id===transactionId))throw Error('请选择这笔还款对应的具体现有转账。');
  draft.repaymentLinks.set(id,transactionId);recalculateImportPlan();onChange();
}
function chooseImportDuplicate(id,choice){
  if(!['skip','import'].includes(choice)||!draft.candidates.some(candidate=>candidate.id===id))throw Error('找不到这笔待核对交易。');
  draft.duplicateDecisions.set(id,choice);
  onChange();
}
function chooseAllImportDuplicates(choice){
  if(!['skip','import'].includes(choice))throw Error('找不到这笔待核对交易。');
  for(const candidate of draft.candidates)draft.duplicateDecisions.set(candidate.id,choice);
  onChange();
}

  async function readFiles(files,{readStatements,withImportTimeout,deduplicate}){
    if(draft.busy)return null;
    const request=++draft.request;draft.busy=true;
    try{
      draft.metadata=null;draft.fileNames=files.map(file=>file.name);
      if(files.some(file=>/\.json$/i.test(file.name))){
        if(files.length!==1)throw Error('JSON 备份请单独导入');
        if(files[0].size>15*1024*1024)throw Error('文件超过15MB');
        const text=await withImportTimeout(files[0].text());
        if(request!==draft.request)return null;
        draft.backup=root.QingZhangLedger.validateBackup(JSON.parse(text));
        return {items:draft.backup.transactions,duplicates:deduplicate(draft.backup.transactions,getLedger().demo?[]:getLedger().transactions).duplicates};
      }
      draft.backup=null;
      const result=await withImportTimeout(readStatements(files));
      if(request!==draft.request)return null;
      if(!result.items.length&&!result.accountPlan.added&&!result.accountPlan.openings&&!result.bankReconciliations.length){const emptyPlan=root.QingZhangImportAccounts.planAccounts([],getLedger().demo?[]:getLedger().accounts,getLedger().demo?[]:getLedger().transactions);result.accountPlan=emptyPlan;result.candidates=[];return result;}
      if(result.items.length&&result.accountPlan&&result.metadata?.accounts){
        const usedAccountIds=new Set(result.items.flatMap(t=>[t.accountId,t.targetAccountId].filter(Boolean)));
        const activeIncomingIds=new Set((result.metadata.accounts||[]).filter(incoming=>usedAccountIds.has(incoming.id)).map(incoming=>incoming.id));
        result.accountPlan=root.QingZhangImportAccounts.planAccounts(result.accountPlan.accounts.filter(a=>activeIncomingIds.has(a.id)),getLedger().demo?[]:getLedger().accounts,getLedger().demo?[]:getLedger().transactions);
      }
      return result;
    }catch(error){if(request===draft.request)throw error;return null;}
    finally{if(request===draft.request)draft.busy=false;}
  }
  function prepare(source,dependencies){
    if(draft.candidates.some(candidate=>!draft.duplicateDecisions.has(candidate.id)))throw Error('请先逐条核对所有疑似重复交易，再确认导入。');
    validateRepaymentDrafts();
    return prepareCommit(getLedger(),{
      linkOnly:Boolean(draft.cross?.matches.length),items:draft.items,metadata:draft.metadata,selectedIds:selectedImportItems().map(t=>t.id),originalItems:[...(draft.preview?.items||[]),...(draft.preview?.creditItems||[])],
      accountChoices:[...draft.accountChoices],ignoredMethodGroups:[...draft.ignoredMethodGroups],entryAccountOverrides:[...draft.entryAccountOverrides],repaymentLinks:[...draft.repaymentLinks],creditPlan:draft.preview?.creditPlan,
      repaymentPolicies:draft.items.filter(t=>t.role==='repayment'&&repaymentDraftFor(t).remember).map(entry=>({cardId:selectedCreditAccount(entry)?.id,policy:{mode:repaymentDraftFor(entry).mode,...(repaymentDraftFor(entry).accountId?{accountId:repaymentDraftFor(entry).accountId}:{})}})),
      holdingChoices:draft.holdingChoices,source
    },dependencies);
  }
  reset();
  return {draft,reset,preview,prepare,readFiles,validRepaymentBank,selectedCreditAccount,repaymentDraftFor,ignoredRepaymentIds,validateRepaymentDrafts,currentCreditPlan,selectedImportItems,isSkipDecision,recalculateImportPlan,importAccountCandidates,chooseImportAccount,paymentMethodCandidates,choosePaymentMethodAccount,setImportEntryAccountOverride,clearImportEntryAccountOverride,restoreImportEntry,chooseCreditAccount,chooseRepaymentMode,chooseRepaymentRemember,chooseRepaymentSource,chooseRepaymentLink,chooseImportDuplicate,chooseAllImportDuplicates};
}
root.QingZhangImportSession={create,prepareCommit,recordBatch};
})(typeof window!=='undefined'?window:globalThis);
