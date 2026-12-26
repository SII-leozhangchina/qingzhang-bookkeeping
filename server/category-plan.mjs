// Operate on the stored v2 document. The browser projection and imported raw evidence stay intact.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { isDeepStrictEqual as equal } from 'node:util';
import L from '../dist/shared/ledger-rules.cjs';
import runtime from '../dist/shared/classifier-runtime.cjs';
import { validateLedgerDocument } from '../server-ledger-validate.mjs';

const load = path => readFile(new URL(path, import.meta.url), 'utf8');
const [current, previous, projection] = await Promise.all([
  load('../dist/classifier-rules.json'), load('./legacy-category-baseline.json'), load('../dist/category-migration.js'),
]);
const config = JSON.parse(current), baseline = JSON.parse(previous).categories;
const context = vm.createContext({});
vm.runInContext(projection, context);
const { resolve, needsBusinessReview, BUSINESS_LABELS } = context.QingZhangCategoryMigration;
const key = (flow, label) => flow + '|' + label;
const indexCategories = rows => new Map(rows.map(c => [key(c.flow,c.label), c]));
const oldByKey = indexCategories(baseline), currentByKey = indexCategories(config.categories);
const publishedLabels = new Set([...baseline,...config.categories].map(c => c.label));
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function digest(value) {
  // JSONB can reorder object fields. Personal rule order can break ties in the classifier.
  const canonical = item => Array.isArray(item) ? item.map(canonical) : plain(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, canonical(item[k])])) : item;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
export const ledgerDigest = ledger => digest([ledger,Object.keys(ledger.rules || {}),Object.keys(ledger.exactRules || {})]);

function validate(ledger) {
  const result = validateLedgerDocument(ledger);
  if (!result.ok) throw Error(result.errors.map(e => e.path + ' ' + e.message).join('\n'));
  L.validateBackup(ledger); // Only validate. Its normalized copy is unsuitable for a lossless migration.
  if (indexCategories(ledger.categories).size !== ledger.categories.length) throw Error('重复分类键，请先核对分类定义');
}

function totals(ledger) {
  const flows = new Map(), budgets = new Map();
  for (const t of ledger.transactions) {
    const k = key(t.flow,t.currency);
    const v = flows.get(k) || { count:0, cents:0n };
    v.count++;
    v.cents += BigInt(L.cents(t.amount));
    flows.set(k,v);
  }
  for (const b of ledger.budgets || []) budgets.set(b.currency,(budgets.get(b.currency) || 0n) + BigInt(b.amountCents));
  return {
    counts:{ transactions:ledger.transactions.length, accounts:ledger.accounts.length, budgets:ledger.budgets?.length || 0,
      templates:ledger.templates?.length || 0, queries:ledger.queries?.length || 0,
      exactRules:Object.keys(ledger.exactRules || {}).length, rules:Object.keys(ledger.rules || {}).length },
    signedByFlowCurrency:Object.fromEntries([...flows].map(([k,v]) => [k,{count:v.count,cents:String(v.cents)}])),
    budgetCents:Object.fromEntries([...budgets].map(([k,v]) => [k,String(v)])),
    balances:L.balances(ledger.accounts,ledger.transactions).map(a => ({id:a.id,currency:a.currency,balance:a.balance})),
  };
}

function unique(values, path) {
  if (new Set(values).size !== values.length) throw Error(path + ' 迁移键冲突，请保留相应旧类或先单独处理冲突');
}

function unbox(id, prefix) {
  try {
    if (id.startsWith(prefix)) {
      const parts = JSON.parse(id.slice(prefix.length));
      if (Array.isArray(parts) && parts.length === 4 && parts.every(s => typeof s === 'string')) return parts;
    }
  } catch { /* report the field without printing financial data */ }
  throw Error(prefix + ' 无法识别复合键，需人工核对');
}

function migrateBudgets(next, category) {
  for (const b of next.budgets || []) b.categoryId = category(b.categoryId,'budgets');
  unique((next.budgets || []).map(b => JSON.stringify([b.month,b.categoryId.trim(),b.currency])), 'budgets');
  const updateAlert = (id, snapshot) => {
    const parts = unbox(id,'alert:');
    if (snapshot && (snapshot.month !== parts[1] || snapshot.categoryId !== parts[2] || snapshot.currency !== parts[3])) {
      throw Error('budgetAlerts 快照与 id 不一致');
    }
    const target = category(parts[2],'budgetAlerts');
    if (target === parts[2]) return id;
    if (snapshot) snapshot.categoryId = target;
    parts[2] = target;
    return 'alert:' + JSON.stringify(parts);
  };
  const alerts = next.budgetAlerts;
  for (const item of alerts?.alerts || []) item.id = updateAlert(item.id,item);
  unique((alerts?.alerts || []).map(a => a.id),'budgetAlerts.alerts');
  if (alerts?.reads) {
    const reads = Object.entries(alerts.reads).map(([id,stamp]) => [updateAlert(id),stamp]);
    unique(reads.map(([id]) => id),'budgetAlerts.reads');
    alerts.reads = Object.fromEntries(reads);
  }
  const sourceByFinalId = new Map();
  for (const bucket of ['accepted','dismissed']) {
    for (const item of next.budgetScout?.[bucket] || []) {
      const id = item.id, parts = unbox(id,'scout:');
      const target = category(parts[1],'budgetScout'), donor = category(parts[2],'budgetScout');
      if (target === donor) throw Error('budgetScout 两端将合并到同一分类');
      if (target !== parts[1] || donor !== parts[2]) item.id = 'scout:' + JSON.stringify([parts[0],target,donor,parts[3]]);
      if (sourceByFinalId.has(item.id) && sourceByFinalId.get(item.id) !== id) throw Error('budgetScout 迁移键冲突');
      sourceByFinalId.set(item.id,id);
    }
  }
}

export function planCategories(ledger, choices = {}, { reviewOnly = false, displayOnly = false, inventory = false, finalizing = false } = {}) {
  validate(ledger);
  if (!plain(choices) || Object.keys(choices).some(k => !['categories','acceptQueryChanges'].includes(k))
    || (Object.hasOwn(choices,'categories') && !plain(choices.categories))
    || (Object.hasOwn(choices,'acceptQueryChanges') && (!Array.isArray(choices.acceptQueryChanges) || !choices.acceptQueryChanges.every(x => typeof x === 'string')))) throw Error('无效人工选择文件');
  const decisions = choices.categories || {}, next = structuredClone(ledger);
  const stored = indexCategories(ledger.categories), rows = new Map(), manual = new Set();
  const active = new Map(stored);
  const known = new Map([...oldByKey,...currentByKey,...stored]);
  // Legacy first-tier parents are read for compatibility only. They are never
  // a merge key: two different concrete labels under the same old parent stay
  // two independent categories through the whole migration.
  const observedParents = new Map();
  for (const t of ledger.transactions) {
    if (t.category) {
      const id = key(t.flow,t.category), definition = stored.get(id) || {flow:t.flow,label:t.category};
      if (t.parent) {
        if (!observedParents.has(id)) observedParents.set(id,new Set());
        observedParents.get(id).add(t.parent);
      }
      known.set(id,definition);
      active.set(id,definition);
    }
    // An old confirmation need not record who assigned the label. Protect the whole bucket
    // so budgets and saved rules still describe the same set of transactions.
    if (t.confirmed !== false || t.userRule || t.confidence === 1 || /手动|人工|确认|保留原有分类/.test(t.reason || '') || /^(手动|manual)$/i.test(t.source || '')) manual.add(key(t.flow,t.category));
  }
  const byLabel = new Map();
  for (const c of known.values()) {
    if (!byLabel.has(c.label)) byLabel.set(c.label,new Set());
    byLabel.get(c.label).add(c.flow);
  }
  for (const tpl of ledger.templates || []) {
    if (!plain(tpl?.entry) || !tpl.entry.flow) throw Error('模板缺少 entry.flow');
    const {flow,category} = tpl.entry;
    if (category) {
      if (!byLabel.has(category)) byLabel.set(category,new Set());
      byLabel.get(category).add(flow);
    }
  }
  // 退款 is a visible built-in single-tier income category even when the config
  // file has not registered it yet (single source: classifier-runtime).
  const refundDefinition = runtime.compatibleCategories(config,[]).find(c => c.flow === 'income' && c.label === '退款');
  if (refundDefinition && !currentByKey.has('income|退款')) currentByKey.set('income|退款',refundDefinition);
  const destinations = new Map(currentByKey);
  function destination(flow,label) {
    const id = key(flow,label);
    return stored.get(id) || destinations.get(id);
  }
  function mapping(flow,label) {
    const id = key(flow,label);
    if (rows.has(id)) return rows.get(id);
    const c = stored.get(id), old = oldByKey.get(id);
    const view = resolve({flow,label},config,ledger.categories);
    const explicit = Object.hasOwn(decisions,id);
    const business = flow === 'transfer' || flow === 'balance' || label === '退款' || label === '余额调整' || BUSINESS_LABELS.has(label);
    if ((BUSINESS_LABELS.has(label) && flow !== 'transfer') || (label === '余额调整' && flow !== 'balance') || (label === '退款' && flow !== 'income')) throw Error(id + ' 与业务类型不一致');
    if (flow !== 'balance' && !['transfer','expense','income'].includes(flow)) throw Error(id + ' 无效收支类型');
    if (!c && publishedLabels.has(label) && !old && !currentByKey.has(id)) throw Error(id + ' 收支类型不一致');
    if (!inventory && !finalizing && view.status === 'unmapped' && !explicit && !(c && !old && !Object.hasOwn(c,'legacyCategoryMap'))) throw Error(id + ' 缺乏可靠映射，请显式选择或补登记');
    // A stored legacyCategoryMap is an explicit ledger choice. Other edits to the
    // baseline definition (including hiding/keywords/group) require review.
    const customized = c && old && Object.entries(c).some(([k,v]) => k !== 'legacyCategoryMap' && !equal(v,old[k]));
    let target = label, reason = view.status;
    if (inventory) reason = view.status;
    else if (explicit) {
      target = decisions[id] === null ? label : decisions[id];
      if ((business || currentByKey.has(id)) && target !== label) throw Error(id + ' 业务或当前分类不可重映射');
      reason = 'explicit-choice';
    } else if (business || view.status === 'identity') {
      reason = business ? 'business' : 'identity';
    } else if (manual.has(id) && !displayOnly) reason = 'confirmed-or-manual';
    else if (c && !Object.hasOwn(c,'legacyCategoryMap') && (customized || !old)) reason = 'custom';
    else if (view.status === 'mapped') { target = view.effectiveCategory; reason = view.mechanism; }

    if (target !== label) {
      const targetId = key(flow,target);
      const dest = currentByKey.get(targetId);
      if (!dest || dest.hidden || stored.get(targetId)?.hidden) throw Error(id + ' 目标隐藏、缺失或跨收支类型');
    }
    const targetDefinition = destination(flow,target) || active.get(id) || oldByKey.get(key(flow,target));
    // sourceParent stays for the audit report only (legacy provenance).
    // targetParent is the single-tier identity: the concrete target label.
    const row = {source:id, sourceParent:c?.parent || old?.parent || '', projection:view.effectiveCategory,
      target, targetParent:target, archiveSource:target !== label, reason, references:{}};
    rows.set(id,row);
    return row;
  }
  function translate(flow,label,path) {
    if (label === '' || label == null) return label;
    const row = mapping(flow,label);
    row.references[path] = (row.references[path] || 0) + 1;
    return row.target;
  }
  const untyped = (label, path) => {
    const flows = byLabel.get(label);
    if (flows?.size !== 1) throw Error(path + ' 分类缺少唯一收支类型：' + label);
    const flow = [...flows][0], target = translate(flow,label,path);
    if (target !== label && byLabel.get(target)?.size > 1) throw Error(path + ' 新规则目标跨类型同名：' + target);
    return target;
  };
  for (const c of ledger.categories) mapping(c.flow,c.label);
  const changedTransactions = new Set();
  // Single-tier output: migrated rows never carry a first-tier parent. The
  // original ledger (audit source) is untouched; only the projected copy drops it.
  function entry(t, path) {
    const label = translate(t.flow,t.category,path);
    if (Object.hasOwn(t,'parent')) delete t.parent;
    if (label === t.category) return;
    if (path === 'transactions' && needsBusinessReview(t)) {
      throw Error(path + ' ' + t.id + ' 金额符号或业务角色需要人工核对，请保留源分类');
    }
    if (path === 'transactions') changedTransactions.add(key(t.flow,t.category));
    t.category = label;
  }
  for (const t of next.transactions) entry(t,'transactions');
  for (const t of next.templates || []) entry(t.entry,'templates');
  for (const field of ['rules','exactRules']) {
    const dict = next[field] || {};
    unique(Object.keys(dict).map(s => s.replace(/^`+/,'').trim().replace(/\s+/g,' ').toLowerCase()),field);
    for (const [match,label] of Object.entries(dict)) dict[match] = untyped(label,field);
  }
  for (const [flow,label] of Object.entries(next.fallbackByFlow || {})) next.fallbackByFlow[flow] = translate(flow,label,'fallbackByFlow');
  migrateBudgets(next,(label,path) => translate('expense',label,path));

  // Legacy first-tier group membership captured from the ORIGINAL stored
  // definitions (before any parent is stripped). Same contract as the
  // classifier-runtime read projection: a saved parent predicate migrates to
  // the exact concrete-category set; unknown groups keep the legacy condition.
  const legacyGroups = new Map();
  for (const c of ledger.categories) {
    if (!c?.parent || !['expense','income'].includes(c.flow)) continue;
    const gkey = key(c.flow,c.parent);
    if (!legacyGroups.has(gkey)) legacyGroups.set(gkey,new Set());
    legacyGroups.get(gkey).add(c.label);
  }
  function groupMembers(flow,parent) {
    const members = legacyGroups.get(key(flow,parent));
    if (!members) return null;
    return [...new Set([...members].map(label => translate(flow,label,'queries.parent')))];
  }
  // categoryAny contract (same as classifier-runtime read projection):
  // {field:'categoryAny', op:'in'|'notIn', values:[label…], flows:[flow…]}.
  // Single-member/single-flow sets stay plain category clauses. Cross-flow
  // same-name member sets are never produced (conservative: keep the legacy
  // predicate) — identical rule in both paths.
  const labelFlows = new Map();
  for (const c of known.values()) {
    if (!['expense','income'].includes(c.flow)) continue;
    if (!labelFlows.has(c.label)) labelFlows.set(c.label,new Set());
    labelFlows.get(c.label).add(c.flow);
  }
  const crossFlow = labels => labels.some(label => (labelFlows.get(label)?.size || 0) > 1);
  const anyClause = (labels,op,flows) => labels.length === 1 && flows.length === 1
    ? {field:'category',op:op==='notIn'?'not':'eq',value:labels[0]}
    : {field:'categoryAny',op,values:labels,flows};
  // Deliberate dual implementation with classifier-runtime.currentLedger:
  // the WRITE path (plan) is stricter — a split group throws and demands
  // explicit acceptQueryChanges approval; the READ projection is conservative
  // (keeps the legacy predicate + compat metadata, never throws). For every
  // query the plan CAN migrate, both paths produce the same member set
  // (pinned by tests/single-tier-categories.test.mjs dual-path regression).
  // A split group (members mapping to different targets) still demands manual
  // review — the scope guard is never relaxed.
  function groupTarget(flow,parent) {
    const relevant = [...active.values()].filter(c => c.flow === flow && c.parent === parent);
    const parents = new Set(relevant.map(c => {
      const mapped = translate(flow,c.label,'queries.parent');
      return mapped === c.label ? parent : destination(flow,mapped)?.parent || mapped;
    }));
    if (parents.size > 1) throw Error('queries.parent 旧分组拆分，需先编辑筛选：' + key(flow,parent));
    return [...parents][0] || parent;
  }
  const queryChanges = [];
  unique((next.queries || []).map(q => q?.id),'queries.id');
  for (const q of next.queries || []) {
    if (!plain(q?.filters)) throw Error('已保存筛选缺少 filters');
    const f = q.filters;
    if (f.category && f.category !== 'all') {
      const sep = f.category.indexOf('|'), flow = f.category.slice(0,sep), value = f.category.slice(sep+1);
      if (sep < 1 || !['expense','income','transfer','balance'].includes(flow)) throw Error('queries.category 无效类型键');
      f.category = key(flow,translate(flow,value,'queries.category'));
    }
    if (f.parent && f.parent !== 'all') {
      const sep = f.parent.indexOf('|'), flow = f.parent.slice(0,sep), value = f.parent.slice(sep+1);
      if (sep < 1 || !['expense','income','transfer','balance'].includes(flow)) throw Error('queries.parent 无效类型键');
      // The split guard runs first: renamed members mapping to different
      // targets demand manual review even when a set rewrite is expressible.
      groupTarget(flow,value);
      const members = ['expense','income'].includes(flow) ? groupMembers(flow,value) : null;
      if (members && crossFlow(members)) {
        f.parent = key(flow,value); // 跨 flow 同名：保守保留旧条件
      } else if (members?.length === 1 && (!f.category || f.category === 'all' || f.category === key(flow,members[0]))) {
        f.category = key(flow,members[0]);
        delete f.parent;
      } else if (members?.length) {
        f.clauses = [...(Array.isArray(f.clauses)?f.clauses:[]), anyClause(members,'in',[flow])];
        delete f.parent;
      } else {
        // Unknown legacy group: keep the parent key (compat membership).
        f.parent = key(flow,value);
      }
    }
    if (Array.isArray(f.clauses)) {
      const expanded = [];
      for (const clause of f.clauses) {
        if (!['category','parent'].includes(clause.field) || !clause.value) { expanded.push(clause); continue; }
        const flow = f.flow && f.flow !== 'all' ? f.flow : null;
        const field = clause.field, value = String(clause.value).trim();
        if (field === 'parent') {
          const flows = flow ? [flow] : [...new Set([...legacyGroups.keys()].filter(k => k.slice(k.indexOf('|')+1) === value).map(k => k.slice(0,k.indexOf('|'))))];
          const labels = [...new Set(flows.flatMap(type => groupMembers(type,value) || []))];
          const op = clause.op || 'contains';
          if (labels.length && crossFlow(labels)) { expanded.push(clause); continue; }
          if (labels.length && (op === 'eq' || op === 'not')) {
            expanded.push(anyClause(labels,op === 'not' ? 'notIn' : 'in',flows));
            continue;
          }
          if (labels.length && flows.some(type => legacyGroups.has(key(type,value)))) {
            expanded.push(anyClause(labels,'in',flows));
            continue;
          }
          // Partial-text or unknown group: keep the legacy clause; membership
          // is preserved by the compat filter layer. Cross-flow ambiguity of
          // an eq predicate still demands review.
          if (op === 'eq') {
            const parents = new Set(flows.map(type => groupTarget(type,value)));
            if (parents.size > 1) throw Error('queries.clauses 一级分类跨类型歧义');
          }
          expanded.push(clause);
          continue;
        }
        if (clause.op === 'eq' && (flow || byLabel.has(value))) {
          expanded.push({...clause,value:flow ? translate(flow,value,'queries.clauses') : untyped(value,'queries.clauses')});
          continue;
        }
        // Partial-text category predicates are user text. Require review when
        // a renamed label changes the text match, even for empty result sets.
        const norm = s => s.toLowerCase().includes(value.toLowerCase());
        let drift = false;
        for (const c of active.values()) {
          if ((flow && flow !== c.flow) || !changedTransactions.has(key(c.flow,c.label))) continue;
          const target = mapping(c.flow,c.label).target;
          if (target === c.label) continue;
          if (norm(c.label) !== norm(target)) { drift = true; break; }
        }
        if (drift) queryChanges.push(q.id);
        expanded.push(clause);
      }
      f.clauses = expanded;
    }
  }
  if (inventory) return { mapping:[...rows.values()] };
  // Keep source records/keywords and importBatch.createdCategories (undo ownership);
  // append missing targets once, never merge two owners' metadata or overwrite a target.
  // Single-tier definitions: no parent field is written. The legacy parent of a
  // kept source label survives on its own stored definition (compat membership
  // for old saved filters); a genuinely new registration is parent-free.
  const destKeys = new Set(stored.keys());
  const singleTierDefinition = definition => {
    const {parent, ...rest} = structuredClone(definition);
    return rest;
  };
  for (const row of rows.values()) {
    const sep = row.source.indexOf('|'), flow = row.source.slice(0,sep), label = row.source.slice(sep+1);
    if (flow !== 'balance' && !destKeys.has(row.source)) {
      const parents = observedParents.get(row.source);
      if (label === row.target && parents?.size > 1) throw Error(row.source + ' 未登记分类有多个原父类，请先人工区分');
      // Restore the alias name without inventing personal keywords.
      next.categories.push(currentByKey.has(row.source) ? singleTierDefinition(destination(flow,label)) : {flow,label});
      destKeys.add(row.source);
    }
    const id = key(flow,row.target);
    if (label !== row.target && !destKeys.has(id)) {
      if (observedParents.get(id)?.size > 1) throw Error(id + ' 目标交易有多个原父类，请先核对');
      next.categories.push(singleTierDefinition(destination(flow,row.target)));
      destKeys.add(id);
    }
  }
  const definitions = indexCategories(next.categories);
  for (const row of rows.values()) {
    if (!row.archiveSource) continue;
    const source = definitions.get(row.source);
    source.hidden = true;
    source.legacyCategoryMap = row.target;
  }
  for (const [id,target] of Object.entries(decisions)) {
    if (!rows.has(id)) throw Error('人工选择未命中：' + id);
    const c = definitions.get(id);
    if (c && c.flow !== 'transfer' && !currentByKey.has(id) && c.label !== '退款') c.legacyCategoryMap = target === c.label ? null : target;
  }
  const authorizedQueries = new Set(choices.acceptQueryChanges || []);
  const queryReview = [];
  const select = (doc,filters) => new Set(L.filter(doc.transactions,filters,doc.categories).map(t => t.id));
  for (const [i,q] of (next.queries || []).entries()) {
    const before = select(ledger,ledger.queries[i].filters), after = select(next,q.filters);
    const added = [...after].filter(id => !before.has(id)), removed = [...before].filter(id => !after.has(id));
    if (added.length || removed.length) queryChanges.push(q.id);
    if (queryChanges.includes(q.id)) queryReview.push({id:q.id,beforeCount:before.size,afterCount:after.size,
      addedCount:added.length,removedCount:removed.length,addedSample:added.slice(0,10),removedSample:removed.slice(0,10)});
  }
  const requiredQueryApprovals = [...new Set(queryChanges)].filter(id => typeof id !== 'string' || !authorizedQueries.has(id));
  if (requiredQueryApprovals.length && !reviewOnly) throw Error('保存筛选范围会变化，请核对并在 acceptQueryChanges 指定筛选 id：' + requiredQueryApprovals.join('、'));
  for (const id of authorizedQueries) if (!next.queries?.some(q => q.id === id)) throw Error('未知筛选 id：' + id);
  validate(next);
  const before = totals(ledger), after = totals(next);
  if (!equal(before,after)) throw Error('迁移前后金额、数量或账户余额核对失败');
  const beforeHash = ledgerDigest(ledger), afterHash = ledgerDigest(next);
  return {ledger:next, report:{beforeHash,afterHash,changed:beforeHash !== afterHash, before,after,
    mapping:[...rows.values()], addedCategories:next.categories.length - ledger.categories.length, queryChanges:[...new Set(queryChanges)], queryReview, requiredQueryApprovals}};
}

// Transitional service. Remove the review and finalization endpoints next release.
export function finalCategoryReview(ledger) {
  if (ledger.categoryMigration?.version === 2) return {complete:true, rows:[]};
  const {mapping} = planCategories(ledger, {}, {inventory:true});
  const businessReviewCounts = new Map();
  for (const tx of ledger.transactions) {
    if (!needsBusinessReview(tx)) continue;
    const source = key(tx.flow,tx.category);
    businessReviewCounts.set(source,(businessReviewCounts.get(source) || 0) + 1);
  }
  const rows = [];
  const choices = {};
  for (const row of mapping) {
    const i = row.source.indexOf('|'), flow = row.source.slice(0,i), label = row.source.slice(i+1);
    if (!['expense','income'].includes(flow) || currentByKey.has(row.source) || BUSINESS_LABELS.has(label) || label==='退款' || label==='余额调整') continue;
    const view = resolve({flow,label},config,ledger.categories);
    const target = view.status==='mapped' && !currentByKey.get(key(flow,view.effectiveCategory))?.hidden
      && !ledger.categories.some(c=>c.flow===flow && c.label===view.effectiveCategory && c.hidden) ? view.effectiveCategory : '';
    const count = row.references.transactions || 0;
    const otherRefs = Object.entries(row.references).filter(([path,n])=>path!=='transactions' && n>0);
    rows.push({source:row.source, label, flow, target, count, remaining:target ? (businessReviewCounts.get(row.source) || 0) : count,
      needsChoice:!target && otherRefs.length>0, otherCount:otherRefs.reduce((n,[,v])=>n+v,0)});
    if (target) choices[row.source]=target;
  }
  const ready = rows.every(r=>!r.remaining && !r.needsChoice);
  const relevant = ledger.categoryMappingStarted===true || rows.some(r=>oldByKey.has(r.source)
    || !ledger.categories.some(c=>c.flow===r.flow && c.label===r.label)
    || ledger.categories.some(c=>c.flow===r.flow && c.label===r.label && Object.hasOwn(c,'legacyCategoryMap')));
  const status = {complete:false,relevant,ready,rows,queries:[]};
  if (!ready || !relevant) return status;
  const result = planCategories(ledger,{categories:choices},{finalizing:true,reviewOnly:true});
  const retired = new Set([...rows.map(r=>r.source),...oldByKey.keys()].filter(k=>{
    const [flow,...rest]=k.split('|'), label=rest.join('|');
    return ['income','expense'].includes(flow) && !currentByKey.has(k) && !BUSINESS_LABELS.has(label) && !['退款','余额调整'].includes(label);
  }));
  const next = result.ledger;
  next.categories = next.categories.filter(c=>!retired.has(key(c.flow,c.label)));
  for (const c of next.categories) delete c.legacyCategoryMap;
  delete next.categoryMappingStarted;
  next.categoryMigration = {version:2,retired:[...retired].sort()};
  validate(next);
  return {...status,queries:result.report.queryReview.map(q=>({id:q.id,name:next.queries.find(v=>v.id===q.id)?.name||q.id,added:q.addedCount,removed:q.removedCount})),ledger:next};
}
