(function(root){
'use strict';
const clone=value=>JSON.parse(JSON.stringify(value));
// Statement rows use stable IDs and an external order plus its original posting.
// Backup merges also retain the historical source/account signature rules.
function deduplicate(items, existing, {reviewUncertain=false}={}) {
  const ids = new Set(existing.flatMap(t => [t.raw?.['清账ID'],t.raw?.['清账id']].filter(Boolean)));
  const lines = new Set(), orders = new Map(), signatures = new Map();
  const signature = t => `${t.source}|${t.account||''}|${t.currency||'CNY'}|${t.time||t.date+' 00:00:00'}|${Number(t.amount).toFixed(2)}|${String(t.merchant).toLowerCase().replace(/\s/g,'')}`;
  const lineKey = t => t.statementLine?.documentKey && t.statementLine?.lineKey && root.QingZhangStatementLinks.linkIdentity(t.statementLine);
  const orderKey = t => JSON.stringify([t.source,t.externalId]);
  const postingKey = t => root.QingZhangStatementLinks.orderPostingKey(t);
  function remember(t, line, order, posting) {
    ids.add(t.id);
    if (line) lines.add(line);
    if (order) {
      if (!orders.has(order)) orders.set(order,new Set());
      orders.get(order).add(posting);
    }
    if (!reviewUncertain) {
      const key = signature(t);
      if (!signatures.has(key)) signatures.set(key,[]);
      signatures.get(key).push(t);
    }
  }
  for (const t of existing) remember(t,lineKey(t),t.externalId && orderKey(t),t.externalId && postingKey(t));
  const unique = [];
  for (const t of items) {
    const line = lineKey(t), order = t.externalId && orderKey(t), posting = order && postingKey(t);
    const previous = order && orders.get(order);
    const sameOrder = previous && (posting == null || previous.has(null) || previous.has(posting));
    const sameSignature = !reviewUncertain && signatures.get(signature(t))?.some(old => !old.externalId || !t.externalId || (old.externalId === t.externalId && sameOrder));
    if (ids.has(t.id) || (line && lines.has(line)) || sameOrder || sameSignature) continue;
    remember(t,line,order,posting);
    unique.push(t);
  }
  return {unique,duplicates:items.length-unique.length};
}

// Prepare on copies: a rejected save must not rewrite either the ledger or its preview.
function prepareCommit(ledger,draft,{deduplicate,alignImportedAccounts,accountKindForSource,uid}){
  const L=root.QingZhangLedger,state=clone(ledger);
  const {items:staged,metadata:stagedMetadata,creditPlan,repaymentPolicies:repaymentPolicyDrafts=[],holdingChoices:stagedHoldingChoices={},source}=clone(draft);
  const stagedAccountChoices=new Map(draft.accountChoices||[]),stagedRepaymentLinks=new Map(draft.repaymentLinks||[]),selectedIds=new Set(draft.selectedIds),ignoredMethodGroups=new Set(draft.ignoredMethodGroups||[]);
  const originalItems=new Map((draft.originalItems||staged).map(t=>[t.id,t]));
  for(const t of staged){const original=creditPlan?.items?.find(item=>item.id===t.id);if(original){t.accountId=original.accountId;t.account=original.account;}}
  const selected=staged.filter(t=>selectedIds.has(t.id)&&!ignoredMethodGroups.has(originalItems.get(t.id)?.paymentMethodGroupKey||t.paymentMethodGroupKey));
  for(const t of selected){const original=creditPlan?.items?.find(item=>item.id===t.id);if(original){t.accountId=original.accountId;t.account=original.account;}}
  const crossMatches = (draft.crossSourceMatches || []).filter(match => match.savedFingerprint || selectedIds.has(match.transactionId));
  const savedById = new Map((state.demo ? [] : state.transactions).map(txn => [txn.id,txn]));
  for (const match of crossMatches) {
    if (match.savedFingerprint && root.QingZhangStatementLinks.fingerprint(savedById.get(match.transactionId)) !== match.savedFingerprint) {
      throw Error('匹配的已有交易已变更，请重新选择账单核对。');
    }
  }
  const selectedIncomingIds=new Set(selected.map(t=>originalItems.get(t.id)?.accountId||t.accountId));
  const selectedOriginalIds=new Set(selected.map(t=>t.id));

  const walletSelections=draft.walletSelections||[];
  const newWallets=[...walletSelections.filter(w=>w.choice==='new'),...(draft.newMethodAccounts||[])];
  const entryAccountOverrides=new Map(draft.entryAccountOverrides||[]);
  for(const id of entryAccountOverrides.keys())if(!selectedOriginalIds.has(id))entryAccountOverrides.delete(id);
  const walletGroupIds=new Set(selected.filter(t=>!entryAccountOverrides.has(t.id)).map(t=>originalItems.get(t.id)?.accountId));
  const remap=new Map(stagedAccountChoices);
  let before,recordBatch=false,result;
  if(staged.some(t=>t.source==='待指定')&&!source)throw Error('请选择账单来源');
  staged.forEach(t=>{if(t.source==='待指定'){
    const incoming=(stagedMetadata?.accounts||[]).find(a=>a.id===t.accountId);
    const originalAccount=t.account;
    t.source=source;if(t.account==='待指定')t.account=source;
    if(incoming){incoming.name=t.account;incoming.kind=accountKindForSource(source);}
    if(t.account!==originalAccount)t.accountId='';
  }});
  // Verified bank statements keep their opt-in account in the plan even when the
  // user maps it onto an existing account, so the preview and commit apply the
  // same opening-balance rule to that account.
  const removedIncomingIds = new Set(draft.removedIncomingIds || []);
  const matchedOpeningAccounts = new Set(stagedMetadata?.matchedOpeningAccounts || []);
  const keepStatementAccounts = creditPlan && !stagedMetadata?.paymentMethodGroups?.length;
  const accountsToPlan = (stagedMetadata?.accounts || []).filter(account => {
    if (account.kind === '信用卡') return false;
    if (account.walletKey) return walletGroupIds.has(account.id);
    if (remap.has(account.id) && !account.offerAccountChoice) return false;
    return selectedIncomingIds.has(account.id) || matchedOpeningAccounts.has(account.id) || (keepStatementAccounts && !removedIncomingIds.has(account.id));
  });
  const existingIds=new Set((state.demo?[]:state.accounts).map(a=>a.id));
  const usedChoices=new Set(selected.map(t=>entryAccountOverrides.get(t.id)||remap.get(originalItems.get(t.id)?.accountId||t.accountId)).filter(id=>existingIds.has(id)));
  const mappedAccounts=usedChoices.size;
  if(creditPlan&&(creditPlan.unresolved?.length||creditPlan.conflicts?.length||creditPlan.missingRepaymentSources?.length))throw Error('请先核对信用卡账户、还款来源和归属冲突，再确认导入。');
  if(creditPlan?.candidates?.some(c=>!stagedRepaymentLinks.has(c.entry.id)))throw Error('请逐笔选择要复用的具体还款转账，或明确新增一笔。');
  const creditReused=Object.values(creditPlan?.reused||{});
  const plan=root.QingZhangImportAccounts.planAccounts(accountsToPlan,creditPlan?.accounts||(state.demo?[]:state.accounts),state.demo?[]:state.transactions,Object.fromEntries(stagedAccountChoices),newWallets);
  if(plan.unresolved.some(id=>accountsToPlan.some(a=>a.id===id&&a.walletKey)))throw Error('请选择钱包归属账户。');
  if(!selected.length&&!plan.added&&!plan.openings&&!mappedAccounts&&!creditReused.length&&!crossMatches.length)throw Error('没有需要导入的交易或账户变更。');
  alignImportedAccounts(selected,plan);
  if(stagedAccountChoices.size||entryAccountOverrides.size){
    // Remap from the immutable incoming id/group, never from an account id
    // already changed by a per-entry edit. Chosen ids and names must agree.
    selected.forEach(t=>{
      const original=originalItems.get(t.id),incomingId=original?.accountId||t.accountId;
      if(t.role)return;
      const override=entryAccountOverrides.get(t.id);
      const target=override||remap.get(incomingId)||'';
      if(!target)return;
      const account=plan.accounts.find(a=>a.id===target)||state.accounts.find(a=>a.id===target);
      if(account){t.accountId=account.id;t.account=account.name;}
    });
  }
  const {unique,duplicates}=deduplicate(selected,state.demo?[]:state.transactions,{reviewUncertain:true});
  if (draft.checkSourceMatches && unique.length) {
    const reservations = crossMatches.map(match => ({transactionId:match.transactionId,crossSource:{rowId:match.rowId}}));
    const latest = {...state,statementLinks:[...(state.statementLinks || []),...reservations]};
    if (root.QingZhangStatementLinks.planCrossSource(unique,latest,plan.accounts).duplicates) {
      throw Error('账单与当前账本的匹配已变化，请重新选择文件核对。');
    }
  }
  const usedWalletTargets=new Set(unique.flatMap(t=>[t.accountId,t.targetAccountId]));
  const unusedNewIds=new Set(newWallets.filter(w=>!existingIds.has(w.id)&&!usedWalletTargets.has(w.id)).map(w=>w.id));
  if(unusedNewIds.size){
    const previousCount=plan.accounts.length;
    plan.accounts=plan.accounts.filter(a=>!unusedNewIds.has(a.id));
    plan.added-=previousCount-plan.accounts.length;
  }
  for (const wallet of walletSelections) {
    if (!wallet.owner || !wallet.remember || !wallet.choice) continue;
    const targetId = wallet.choice === 'new' ? wallet.id : wallet.choice;
    const groups = new Set((stagedMetadata?.paymentMethodGroups || []).filter(g => g.walletKey === wallet.key).map(g => g.incomingId));
    if (!unique.some(t => groups.has(originalItems.get(t.id)?.accountId) && t.accountId === targetId)) continue;
    const binding = JSON.stringify([wallet.source,wallet.owner,wallet.currency]);
    for (const account of plan.accounts) {
      const bindings = Array.isArray(account.walletStatementOwners) ? account.walletStatementOwners.filter(key => key !== binding) : [];
      if (account.id === targetId) bindings.push(binding);
      if (bindings.length) account.walletStatementOwners = bindings;
      else delete account.walletStatementOwners;
    }
  }
  L.applyHoldingChoices(plan.accounts,unique,stagedHoldingChoices);
  // Enrol only newly accepted statement rows. Existing rows and ledger exports
  // retain their history even when their classification still needs review.
  for (const t of unique) {
    if (t.confirmed === false && !L.exportedReviewStatus(t.raw)) t.inboxPending = true;
    else delete t.inboxPending;
  }
  before=clone(state);recordBatch=Boolean(selected.length||plan.added||plan.openings||mappedAccounts||creditReused.length||repaymentPolicyDrafts.length||crossMatches.length);
  if(state.demo){state.transactions=[];state.accounts=[];state.demo=false;}state.accounts=plan.accounts;state.transactions.push(...unique);
  // A deleted transaction's old source pairs must not attach to a new import with the same stable ID.
  const newIds = new Set(unique.map(txn => txn.id));
  if (state.statementLinks?.length && newIds.size) {
    state.statementLinks = state.statementLinks.filter(link => !link.crossSource || !newIds.has(link.transactionId));
  }
  if (crossMatches.length) {
    const retained = new Map(state.transactions.map(txn => [txn.id,txn]));
    state.statementLinks ??= [];
    const claimed = new Set(state.statementLinks.filter(link => link.crossSource).map(link => link.transactionId));
    for (const match of crossMatches) {
      const transaction = retained.get(match.transactionId);
      if (!transaction || claimed.has(transaction.id)) throw Error('账单匹配已变化，请重新选择文件核对。');
      const link = root.QingZhangStatementLinks.createLink({id:uid(),line:match.line,transaction,accounts:state.accounts});
      link.crossSource = {source:match.source,rowId:match.rowId,externalId:match.externalId,eventKey:match.eventKey};
      state.statementLinks.push(link);
      claimed.add(transaction.id);
    }
  }
  for(const {cardId,policy}of repaymentPolicyDrafts){const card=state.accounts.find(a=>a.id===cardId&&a.kind==='信用卡');if(card)card.repaymentPolicy=policy;}
  for(const [entryId,reused]of Object.entries(creditPlan?.reused||{})){
    const transaction=state.transactions.find(t=>t.id===reused.transaction.id),entry=staged.find(t=>t.id===entryId);
    if(!transaction||!entry?.statementLine)throw Error('关联的还款或原始账单行已不存在，请重新核对。');
    state.statementLinks.push(reused.link||root.QingZhangStatementLinks.createLink({id:uid(),line:entry.statementLine,transaction,accounts:state.accounts}));
  }
  for(const c of stagedMetadata?.categories||[]){if(!state.categories.some(x=>L.keyOf(x)===L.keyOf(c)))state.categories.push(c);}
  state.tags=[...new Set([...state.tags,...unique.flatMap(t=>t.tags)])];
  result={added:unique.length,duplicates:(draft.previewDuplicates || 0) + duplicates,skipped:staged.length-selected.length,accounts:plan.added,openings:plan.openings,mappedAccounts};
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
function create({getLedger,potentialDuplicates,reconcileBankBalances,onChange=()=>{}}){
  const draft={request:0};
  function reset(){Object.assign(draft,{request:draft.request+1,busy:false,committing:false,items:[],removedRows:new Map(),backup:null,metadata:null,fileNames:[],preview:null,candidates:[],duplicateDecisions:new Map(),walletDefaults:new Map(),walletRemember:new Set(),methodOverrides:new Map(),accountChoices:new Map(),ignoredMethodGroups:new Set(),entryAccountOverrides:new Map(),repaymentSources:new Map(),repaymentLinks:new Map(),repaymentDrafts:new Map(),repaymentOverrides:new Set(),holdingChoices:{},restoreApproved:false});}
  function preview(result){
    draft.holdingChoices={};draft.committing=false;
    draft.items=clone(result.items);draft.removedRows.clear();draft.preview=result;draft.candidates=result.candidates||[];
    draft.duplicateDecisions=new Map();draft.accountChoices=new Map(Object.entries(result.creditChoices||{}));
    draft.ignoredMethodGroups=new Set();draft.entryAccountOverrides=new Map();draft.repaymentSources=new Map();draft.repaymentLinks=new Map();draft.repaymentDrafts.clear();draft.repaymentOverrides.clear();
    if(result.metadata)draft.metadata=result.metadata;
    draft.walletDefaults.clear();draft.walletRemember.clear();draft.methodOverrides.clear();
    for (const wallet of draft.metadata?.walletStatements || []) {
      const match = root.QingZhangImportAccounts.walletAccounts(wallet,getLedger().demo ? [] : getLedger().accounts);
      draft.walletDefaults.set(wallet.key,{choice:match.choice,reason:match.reason});
    }
    if(result.creditItems?.length||draft.metadata?.walletStatements?.length)recalculateImportPlan({preserveDecisions:false});
  }
function selectedCreditAccount(entry){
  const raw=draft.preview?.creditItems?.find(t=>t.id===entry.id)||entry;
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
  if(!draft.metadata?.paymentMethodGroups?.length)return;
  const activeGroups=new Set(selectedImportItems().filter(item=>!draft.entryAccountOverrides.has(item.id)).map(item=>item.paymentMethodGroupKey));
  const selectedGroups=new Set(draft.metadata.paymentMethodGroups.filter(g=>activeGroups.has(g.key)).map(g=>g.incomingId));
  const newWalletIds=new Set([...walletCandidates().filter(w=>w.choice==='new'),...newMethodAccounts()].map(w=>w.id));
  for(const [id,targetId]of draft.accountChoices){
    if(!selectedGroups.has(id))continue;
    const incoming=(draft.metadata?.accounts||[]).find(a=>a.id===id);
    if(!incoming?.paymentMethodGroup||incoming.walletKey&&newWalletIds.has(targetId))continue;
    const target=getLedger().accounts.find(a=>a.id===targetId);
    if(!target||target.hidden||target.currency!==incoming.currency)throw Error('账单付款方式的归属账户已失效或币种不匹配，请重新选择。');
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
  const originalById = new Map((draft.preview?.creditItems || []).map(t => [t.id,t]));
  const entries = draft.items.filter(t => originalById.has(t.id)).map(entry => {
    const original = originalById.get(entry.id);
    return {...original,merchant:entry.merchant,amount:entry.amount,date:entry.date,time:entry.time,category:entry.category,note:entry.note,tags:entry.tags,confirmed:entry.confirmed,accountId:original.accountId};
  });
  const activeAccounts = new Set(entries.map(t => t.accountId));
  const creditAccounts = (draft.metadata?.accounts || []).filter(a => a.kind === '信用卡' && a.statementKey && activeAccounts.has(a.id));
  return buildCreditPlan({entries,accounts:creditAccounts});
}

function methodGroupFor(item){const key=item?.paymentMethodGroupKey;return (draft.metadata?.paymentMethodGroups||[]).find(g=>g.key===key);}
function originalIncomingId(item){const original=draft.preview?.items?.find(t=>t.id===item?.id)||item;return original?.accountId||item?.accountId||'';}
function selectedImportItems({includeSkipped=false}={}){const credit=draft.preview?.creditPlan,reused=new Set(Object.keys(credit?.reused||{})),ignored=new Set((credit?.ignoredRepayments||[]).map(t=>t.id));return draft.items.filter(t=>!draft.ignoredMethodGroups.has(t.paymentMethodGroupKey)&&!ignored.has(t.id)&&(includeSkipped||!isSkipDecision(draft.duplicateDecisions.get(t.id)))&&!reused.has(t.id)&&!isReusedStatementEntry(t));}
function isSkipDecision(decision){return decision==='skip'||decision?.choice==='skip';}
function duplicateTarget(decision){return typeof decision==='object'?decision.transactionId:'';}
function isReusedStatementEntry(t){const id=draft.repaymentLinks.get(t.id);return Boolean(id&&id!=='new'&&(getLedger().transactions||[]).some(old=>old.id===id));}
function recalculateImportPlan({preserveDecisions=true}={}){
  const result=draft.preview;if(!result||draft.backup)return;
  applyWalletDefaults();
  const newWallets=[...walletCandidates().filter(w=>w.choice==='new'),...newMethodAccounts()];
  const previousDecisions=draft.duplicateDecisions;
  const resetIds=[...draft.entryAccountOverrides.keys()].filter(id=>{
    const current=draft.items.find(t=>t.id===id),original=result.items?.find(t=>t.id===id);
    const sameFinancialShape=current&&original&&current.accountId===original.accountId&&current.amount===original.amount&&current.date===original.date&&current.time===original.time&&current.merchant===original.merchant&&current.note===original.note;
    return sameFinancialShape;
  });
  resetIds.forEach(id=>draft.entryAccountOverrides.delete(id));
  const originalById=new Map([...(result.items||[]),...(result.creditItems||[])].map(t=>[t.id,t]));
  if(result.creditItems?.length){
    const plan=currentCreditPlan();result.creditPlan=plan;
    const mapped=new Map(plan.items.map(t=>[t.id,t]));
    draft.items=draft.items.map(t=>mapped.get(t.id)||t);
  }
  const accounts=(draft.metadata?.accounts||[]).filter(a=>a.kind!=='信用卡');
  const byId=new Map(accounts.map(a=>[a.id,a]));
  for(const t of draft.items){
    if(t.role)continue;
    const original=originalById.get(t.id)||t,originalId=original.accountId||t.accountId;
    if(!draft.metadata?.paymentMethodGroups?.length&&original.accountId!==t.accountId)continue;
    const override=draft.entryAccountOverrides.get(t.id),choice=draft.accountChoices.get(originalId);
    const resetOverride=Boolean(override)&&draft.entryAccountOverrides.has(t.id)&&original.accountId===t.accountId;
    const targetId=resetOverride?choice||originalId:draft.entryAccountOverrides.has(t.id)?override:choice||originalId;
    if(resetOverride)draft.entryAccountOverrides.delete(t.id);
    const target=(getLedger().accounts||[]).find(a=>a.id===targetId&&!a.hidden)||newWallets.find(w=>w.id===targetId)||byId.get(targetId);
    if(target){t.accountId=target.id;t.account=target.name;}
  }
  const selectedForPlan=selectedImportItems({includeSkipped:true});
  const selectedIds=new Set(selectedForPlan.filter(t=>!methodGroupFor(t)?.walletKey||!draft.entryAccountOverrides.has(t.id)).map(originalIncomingId));
  for (const id of draft.metadata?.matchedOpeningAccounts || []) selectedIds.add(id);
  const planBase=result.creditPlan?.accounts||(getLedger().demo?[]:getLedger().accounts);
  result.accountPlan=root.QingZhangImportAccounts.planAccounts(accounts.filter(a=>selectedIds.has(a.id)),planBase,getLedger().demo?[]:getLedger().transactions,Object.fromEntries(draft.accountChoices),newWallets);
  result.candidates=potentialDuplicates(selectedImportItems({includeSkipped:true}),getLedger().demo?[]:getLedger().transactions);
  draft.candidates=result.candidates;
  const valid=new Map(result.candidates.map(c=>[c.id,new Set(c.similar.map(t=>t.id))]));
  draft.duplicateDecisions=new Map();
  if(preserveDecisions)for(const [id,decision]of previousDecisions){
    if(valid.has(id)&&(!duplicateTarget(decision)||valid.get(id).has(duplicateTarget(decision))))draft.duplicateDecisions.set(id,decision);
  }
  for(const id of [...draft.repaymentLinks.keys()])if(!draft.items.some(t=>t.id===id))draft.repaymentLinks.delete(id);
  result.bankReconciliations=reconcileBankBalances(result.bankItems||[],result.accountPlan,selectedImportItems(),getLedger().demo?[]:getLedger().transactions);
  const validHoldingAccounts=new Set(result.accountPlan.accounts.map(a=>a.id));
  for(const key of Object.keys(draft.holdingChoices)){try{const [accountId]=JSON.parse(key);if(!validHoldingAccounts.has(accountId))delete draft.holdingChoices[key];}catch{delete draft.holdingChoices[key];}}
}

function importAccountCandidates(){
  const plan=draft.preview?.accountPlan;
  if(!plan||!draft.metadata?.accounts)return [];
  const selectedIds=new Set(selectedImportItems({includeSkipped:true}).map(originalIncomingId));
  return draft.metadata.accounts.filter(a=>{
    if(a.paymentMethodGroup||!selectedIds.has(a.id))return false;
    // Verified bank statements can opt in to the existing-account choice even
    // though their opening balance would be applied to the new account.
    if(a.offerAccountChoice)return true;
    const mapped=plan.accountIds[a.id];
    return mapped===a.id&&!plan.appliedOpeningIds.includes(a.id)&&!(a.bankOpening&&plan.openings);
  }).map(a=>({...a,plan}));
}

function walletCandidates(){
  const existing=getLedger().demo?[]:getLedger().accounts;
  const active=new Set(draft.items.map(t=>t.paymentMethodGroupKey));
  const reserved=[...existing];
  const wallets=[];
  for(const wallet of draft.metadata?.walletStatements||[]){
    if(!(draft.metadata.paymentMethodGroups||[]).some(g=>g.walletKey===wallet.key&&active.has(g.key)))continue;
    const name=root.QingZhangImportAccounts.availableWalletName(wallet.source,wallet.currency,reserved);
    const candidate={...wallet,name,...root.QingZhangImportAccounts.walletAccounts(wallet,existing),...draft.walletDefaults.get(wallet.key),remember:draft.walletRemember.has(wallet.key)};
    if(candidate.choice==='new')reserved.push(candidate);
    wallets.push(candidate);
  }
  return wallets;
}
function newMethodAccounts(){
  const wallets=walletCandidates(),existing=getLedger().demo?[]:getLedger().accounts;
  const reserved=[...existing,...wallets.filter(w=>w.choice==='new')];
  const accounts=[];
  for(const group of draft.metadata?.paymentMethodGroups||[]){
    if(draft.methodOverrides.get(group.key)!==`new:${group.incomingId}`||draft.ignoredMethodGroups.has(group.key))continue;
    const wallet=wallets.find(w=>w.key===group.walletKey);
    if(!wallet)continue;
    const name=root.QingZhangImportAccounts.availableWalletName(wallet.source+' · '+group.label,group.currency,reserved);
    const account={key:wallet.key,source:wallet.source,id:group.incomingId,name,currency:group.currency};
    reserved.push(account);
    accounts.push(account);
  }
  return accounts;
}
function chooseWalletAccount(key,value){
  const wallet=walletCandidates().find(w=>w.key===key);
  if(!wallet||value&&value!=='new'&&!wallet.available.some(a=>a.id===value))throw Error('请选择同币种、未归档的账户。');
  draft.walletDefaults.set(key,{choice:value,reason:value?'manual':''});
  draft.walletRemember.delete(key);
  recalculateImportPlan({preserveDecisions:false});onChange();
}
function chooseWalletRemember(key,remember){
  const wallet=walletCandidates().find(w=>w.key===key);
  if(!wallet||!wallet.owner||!wallet.choice)throw Error('需要可识别的账单身份和归属账户才能记住此选择。');
  if(remember===true)draft.walletRemember.add(key);else draft.walletRemember.delete(key);
  onChange();
}
function applyWalletDefaults(){
  const wallets=new Map(walletCandidates().map(w=>[w.key,w]));
  for(const group of draft.metadata?.paymentMethodGroups||[]){
    if(!group.walletKey)continue;
    const wallet=wallets.get(group.walletKey),choice=draft.methodOverrides.get(group.key)||(wallet?.choice==='new'?wallet.id:wallet?.choice);
    if(choice)draft.accountChoices.set(group.incomingId,choice===`new:${group.incomingId}`?group.incomingId:choice);else draft.accountChoices.delete(group.incomingId);
  }
}
function choosePaymentMethodAccount(groupKey,value){
  const group=(draft.metadata?.paymentMethodGroups||[]).find(g=>g.key===groupKey);
  if(!group)throw Error('找不到这个支付宝收/付款方式分组。');
  if(group.walletKey){
    if(value==='ignore')draft.ignoredMethodGroups.add(groupKey);
    else{
      if(value && value!=='inherit' && value!==`new:${group.incomingId}` && !(getLedger().demo?[]:getLedger().accounts).some(a=>a.id===value&&!a.hidden&&a.currency===group.currency))throw Error('请选择同币种、未归档的账户。');
      draft.ignoredMethodGroups.delete(groupKey);
      if(value && value!=='inherit')draft.methodOverrides.set(groupKey,value);else draft.methodOverrides.delete(groupKey);
    }
  }else if(value==='ignore')draft.ignoredMethodGroups.add(groupKey);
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
  const active = new Set(draft.items.map(t => t.id));
  return (draft.metadata?.paymentMethodGroups||[]).map(group => ({...group,
    itemIds:group.itemIds.filter(id => active.has(id)), ignored:draft.ignoredMethodGroups.has(group.key),
    choice:(group.walletKey ? draft.methodOverrides.get(group.key) : draft.accountChoices.get(group.incomingId)) || '',
    account:(draft.metadata.accounts||[]).find(a => a.id === group.incomingId)
  })).filter(group => group.itemIds.length);
}
function removeImportRow(id) {
  if (!draft.preview || draft.backup || draft.committing) return false;
  const index = draft.items.findIndex(t => t.id === id);
  if (index < 0) return false;
  draft.removedRows.set(id, draft.items.splice(index,1)[0]);
  recalculateImportPlan();
  onChange();
  return true;
}
function restoreRemovedRow(id) {
  if (draft.backup || draft.committing || !draft.removedRows.has(id)) return false;
  const order = new Map(draft.preview.items.map((t,i) => [t.id,i]));
  const index = draft.items.findIndex(t => order.get(t.id) > order.get(id));
  draft.items.splice(index < 0 ? draft.items.length : index, 0, draft.removedRows.get(id));
  draft.removedRows.delete(id);
  recalculateImportPlan();
  onChange();
  return true;
}
function restoreImportEntry(id){
  const original=draft.preview?.creditItems?.find(t=>t.id===id)||draft.preview?.items?.find(t=>t.id===id);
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
  const candidate=importAccountCandidates().find(a=>a.id===id);
  if(!candidate)throw Error('找不到这个待归属账户。');
  if(existingId&&candidate.offerAccountChoice){
    const target=getLedger().accounts.find(a=>a.id===existingId&&!a.hidden);
    if(!target||target.currency!==candidate.currency||target.kind!=='银行')throw Error('请选择同币种、未归档的银行账户。');
  }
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

  async function readFiles(files,{readStatements,withImportTimeout,deduplicate,config}){
    if(draft.busy)return null;
    const request=++draft.request;draft.busy=true;
    try{
      draft.metadata=null;draft.fileNames=files.map(file=>file.name);
      if(files.some(file=>/\.json$/i.test(file.name))){
        if(files.length!==1)throw Error('JSON 备份请单独导入');
        if(files[0].size>15*1024*1024)throw Error('文件超过15MB');
        const text=await withImportTimeout(files[0].text());
        if(request!==draft.request)return null;
        const backup=root.QingZhangLedger.validateBackup(JSON.parse(text));
        // Importing a backup (merge or replace) restores ledger history quietly.
        // Cloud reads use validateBackup too, so clear only at the file boundary.
        for (const t of backup.transactions) delete t.inboxPending;
        draft.backup=config?root.QingZhangClassifierRuntime.currentLedger(backup,config):backup;
        return {items:draft.backup.transactions,duplicates:deduplicate(draft.backup.transactions,getLedger().demo?[]:getLedger().transactions).duplicates};
      }
      draft.backup=null;
      const result=await withImportTimeout(readStatements(files));
      if(request!==draft.request)return null;
      if(!result.items.length&&!result.accountPlan.added&&!result.accountPlan.openings&&!result.bankReconciliations.length){const emptyPlan=root.QingZhangImportAccounts.planAccounts([],getLedger().demo?[]:getLedger().accounts,getLedger().demo?[]:getLedger().transactions);result.accountPlan=emptyPlan;result.candidates=[];return result;}
      if(result.items.length&&result.accountPlan&&result.metadata?.accounts){
        // Re-plan with the statement's own account descriptors, never the plan's
        // copies: a verified bank account must keep its opt-in flag and stable
        // source id so the second pass cannot merge it by a coincidental name.
        const used=new Set((result.metadata.accounts||[]).filter(incoming=>result.items.some(t=>t.accountId===incoming.id)).map(a=>a.id));
        for (const id of result.metadata.matchedOpeningAccounts || []) used.add(id);
        const keep=(result.metadata.accounts||[]).filter(a=>used.has(a.id)&&(result.accountPlan.accounts||[]).some(x=>x.id===a.id));
        if(keep.length)result.accountPlan=root.QingZhangImportAccounts.planAccounts(keep,getLedger().demo?[]:getLedger().accounts,getLedger().demo?[]:getLedger().transactions);
      }
      return result;
    }catch(error){if(request===draft.request)throw error;return null;}
    finally{if(request===draft.request)draft.busy=false;}
  }
  function prepare(source,dependencies){
    if (!draft.items.length && draft.removedRows.size) throw Error('请先恢复至少一笔交易。');
    if(draft.candidates.some(candidate=>!draft.duplicateDecisions.has(candidate.id)))throw Error('请先逐条核对所有疑似重复交易，再确认导入。');
    validateRepaymentDrafts();
    for(const item of selectedImportItems()){
      const group=methodGroupFor(item);
      if(group?.walletKey && !draft.entryAccountOverrides.has(item.id) && !draft.accountChoices.has(group.incomingId))throw Error('请选择钱包归属账户。');
      const override=draft.entryAccountOverrides.get(item.id);
      if(override && !(getLedger().demo?[]:getLedger().accounts).some(a=>a.id===override&&!a.hidden&&a.currency===item.currency))throw Error('逐笔指定的账户已失效，请重新选择。');
    }
    return prepareCommit(getLedger(),{
      checkSourceMatches:Array.isArray(draft.preview?.crossSourceMatches),crossSourceMatches:draft.preview?.crossSourceMatches,previewDuplicates:draft.preview?.duplicates,
      items:draft.items,metadata:draft.metadata,removedIncomingIds:[...draft.removedRows.values()].map(originalIncomingId),selectedIds:selectedImportItems().map(t=>t.id),originalItems:[...(draft.preview?.items||[]),...(draft.preview?.creditItems||[])],
      newMethodAccounts:newMethodAccounts(),walletSelections:walletCandidates().map(({key,source,owner,currency,id,name,choice,remember})=>({key,source,owner,currency,id,name,choice,remember})),accountChoices:[...draft.accountChoices],ignoredMethodGroups:[...draft.ignoredMethodGroups],entryAccountOverrides:[...draft.entryAccountOverrides],repaymentLinks:[...draft.repaymentLinks],creditPlan:draft.preview?.creditPlan,
      repaymentPolicies:draft.items.filter(t=>t.role==='repayment'&&repaymentDraftFor(t).remember).map(entry=>({cardId:selectedCreditAccount(entry)?.id,policy:{mode:repaymentDraftFor(entry).mode,...(repaymentDraftFor(entry).accountId?{accountId:repaymentDraftFor(entry).accountId}:{})}})),
      holdingChoices:draft.holdingChoices,source
    },dependencies);
  }
  reset();
  return {draft,reset,preview,prepare,readFiles,removeImportRow,restoreRemovedRow,walletCandidates,chooseWalletAccount,chooseWalletRemember,validRepaymentBank,selectedCreditAccount,repaymentDraftFor,ignoredRepaymentIds,validateRepaymentDrafts,currentCreditPlan,selectedImportItems,isSkipDecision,recalculateImportPlan,importAccountCandidates,chooseImportAccount,paymentMethodCandidates,choosePaymentMethodAccount,setImportEntryAccountOverride,clearImportEntryAccountOverride,restoreImportEntry,chooseCreditAccount,chooseRepaymentMode,chooseRepaymentRemember,chooseRepaymentSource,chooseRepaymentLink,chooseImportDuplicate};
}
root.QingZhangImportSession={create,prepareCommit,recordBatch,deduplicate};
})(typeof window!=='undefined'?window:globalThis);
