(() => {
  'use strict';

  // Single-tier taxonomy: a category IS its concrete label. There is no
  // first/second tier any more; `parent` on legacy rows is inert metadata.
  const transfer = {label:'转账',flow:'transfer',keywords:[]};
  const standardFallback = {income:'其他收入',expense:'其他支出',transfer:'转账',balance:'余额调整'};
  // 退款 is a visible, selectable single-tier income category. The config file
  // (dist/classifier-rules.json) is the single source of its definition; the
  // object below is ONLY a compatibility fallback for configs that predate the
  // registered entry (kept field-identical to the config row). Its funding
  // direction stays 'income'; reconciliation/linking (refundStatus/reviewType
  // and the never-auto-confirm rule) is unchanged. It does not count as
  // ordinary income in statistics — consumers split it out by category.
  const REFUND_FALLBACK = {label:'退款',flow:'income',description:'消费、退货或服务退款',keywords:[],color:'#8e8e93',hidden:false};

  // Retired generic keywords (2026-11 keyword cleanup). Old ledgers stored a
  // copy of the original default keyword lists; that copy must not resurrect
  // words removed from the shipped defaults. Scope is exact: per original
  // default category (flow|label), only the approved whole-word entries below
  // are stripped. Words the user added themselves, the same word appearing in
  // a DIFFERENT category, custom categories and personal rules
  // (rules/exactRules/disabledRules) are never touched.
  // Verified against `git show HEAD:dist/classifier-rules.json`:
  //   教育学习 originally contained 大学/学校/得到/报名费/认证/证书;
  //   交通出行 contained 机场/随申码/etc; 医疗个护 contained 器械;
  //   其他支出 contained 服务费. (随申码 belongs to 交通出行, 服务费 to
  //   其他支出 — not 居家账单/交通出行 as first drafted.)
  const RETIRED_KEYWORDS_BY_CATEGORY = {
    'expense|教育学习': new Set(['大学','学校','得到','报名费','认证','证书']),
    'expense|交通出行': new Set(['机场','随申码','etc']),
    'expense|医疗个护': new Set(['器械']),
    'expense|其他支出': new Set(['服务费']),
  };
  // Strip only this category's approved retired words from a stored keyword
  // list. Custom categories are exempt. Idempotent; never reorders kept words.
  function sanitizeStoredKeywords(item) {
    if (!item || item.custom === true || !Array.isArray(item.keywords) || !item.keywords.length) return item;
    const retired = RETIRED_KEYWORDS_BY_CATEGORY[item.flow+'|'+item.label];
    if (!retired) return item;
    const kept = item.keywords.filter(word => !retired.has(word));
    return kept.length === item.keywords.length ? item : {...item, keywords:kept};
  }
  // Single-tier definition: drop the legacy first-tier `parent` field; keep
  // every other field (color/keywords/order/hidden/custom/description) as-is.
  const singleTier = ({parent, ...rest}) => rest;

  function statementCurrency(value) {
    const label = String(value ?? '').trim();
    if (!label || label === '人民币' || label === '人民币元') return 'CNY';
    if (label === '美元') return 'USD';
    return /^[A-Z]{3}$/.test(label) ? label : null;
  }

  // 收支栏和借贷金额栏是资金方向的依据。交易摘要只参与分类。
  function statementDirection(value) {
    const label = String(value || '').trim().toLowerCase();
    if (/^(income|收入|收|收款|入账|贷|贷方|贷记|credit|\+)$/.test(label)) return 'income';
    if (/^(expense|支出|支|付款|消费|借|借方|借记|debit|-)$/.test(label)) return 'expense';
    if (['transfer', '转账', '账户互转'].includes(label)) return 'transfer';
    if (['balance', '余额调整'].includes(label)) return 'balance';
  }

  function statementAmount({direction, type, income, expense, value, source, targetAccount, holding, signed = false}) {
    const wallet = source === '支付宝' || source === '微信';
    let flow = statementDirection(direction);
    // Some exports put a compound label in the direction column, or a plain
    // direction code in the transaction type column.
    if (!flow && /收入|收款|入账|贷方/.test(direction)) flow = 'income';
    if (!flow && /支出|付款|消费|借方/.test(direction)) flow = 'expense';
    if (!direction) flow = statementDirection(type);
    if (holding && (flow === 'income' || income > 0)) throw Error('转入理财产品的记录与收入栏冲突，请核对原始账单。');
    if (holding) flow = 'transfer';
    if ((income > 0 && expense > 0) || (flow === 'expense' && income > 0) || (flow === 'income' && expense > 0))
      throw Error('同一笔流水的收支方向与借贷金额栏冲突，请核对原始账单。');

    if (income < 0 || expense < 0 || (flow === 'income' && value < 0) ||
        (Number.isFinite(value) && value !== 0 && (income > 0 || expense > 0) && Math.abs(value) !== (income || expense)))
      throw Error('金额栏与收支方向或借贷金额栏冲突，请核对原始账单。');

    let amount = value;
    if (income > 0) { amount = income; flow = flow || 'income'; }
    else if (expense > 0) { amount = -expense; flow = flow || 'expense'; }
    if (!Number.isFinite(amount) || (amount === 0 && flow !== 'balance')) return null;
    if (!flow && targetAccount) flow = 'transfer';
    if (!flow && (!wallet || signed || amount < 0)) flow = amount > 0 ? 'income' : 'expense';
    if (flow === 'income') amount = Math.abs(amount);
    else if (flow === 'expense' || (flow === 'transfer' && (holding || targetAccount || (wallet && !signed && !(income > 0)))) || (!flow && wallet)) amount = -Math.abs(amount);
    return {amount, flow, uncertainDirection:!flow && wallet};
  }

  function compatibleCategories(config, stored = []) {
    const sanitized = stored.map(sanitizeStoredKeywords);
    const result = (config.categories || []).filter(c => c.flow === 'income' || c.flow === 'expense')
      .map(c => singleTier({...c, ...sanitized.find(s => s.flow === c.flow && s.label === c.label)}));
    // Config is the single source of the 退款 definition. Only when an older
    // config lacks the entry do we synthesize it (compat fallback above); a
    // stored definition still wins over the fallback for color/keywords/hidden.
    if (!result.some(c => c.flow === 'income' && c.label === REFUND_FALLBACK.label)) {
      const storedRefund = sanitized.find(s => s.flow === 'income' && s.label === REFUND_FALLBACK.label);
      result.push(singleTier({...REFUND_FALLBACK, order:(config.categories || []).length + 1, ...storedRefund}));
    }
    const keys = new Set(result.map(c => c.flow+'|'+c.label));
    for (const item of sanitized) {
      if (!['income','expense'].includes(item.flow) || keys.has(item.flow+'|'+item.label) || ['转账','余额调整'].includes(item.label)) continue;
      const retired = Object.hasOwn(item,'legacyCategoryMap') || Object.hasOwn(config.legacyCategoryMap || {}, item.label) ||
        (config.retiredBusinessLabels || []).includes(item.label);
      if (retired && item.custom !== true) continue;
      result.push(singleTier({...item}));
      keys.add(item.flow+'|'+item.label);
    }
    return [...result, transfer];
  }

  // Project a v2 ledger without mutating the source. Statement evidence, identifiers,
  // amounts and transfer legs belong to the posting, not to its category.
  // Single-tier output: no category or transaction carries a first-tier
  // `parent`; the concrete label is the only category identity. Legacy rows
  // with a parent are read compatibly and projected without it.
  function currentLedger(ledger, config) {
    if (!config?.categories || !Array.isArray(ledger?.transactions)) return ledger;
    const definitions = (Array.isArray(ledger.categories) ? ledger.categories : []).map(sanitizeStoredKeywords);
    const catalog = compatibleCategories(config, definitions);
    const byKey = new Map(catalog.map(c => [c.flow+'|'+c.label,c]));
    const stored = new Map(definitions.map(c => [c.flow+'|'+c.label,c]));
    const aliases = config.legacyCategoryMap || {};
    function destination(flow, label) {
      if (flow === 'balance') return '余额调整';
      if (flow === 'transfer') return '转账';
      const key = flow+'|'+label;
      if (byKey.has(key)) return label;
      const original = stored.get(key);
      const mapped = original && Object.hasOwn(original,'legacyCategoryMap') ? original.legacyCategoryMap :
        Object.hasOwn(aliases,label) ? aliases[label] : null;
      return byKey.has(flow+'|'+mapped) ? mapped : null;
    }
    function entry(t, template = false) {
      if (!t || !Object.hasOwn(standardFallback,t.flow)) return t;
      // Both reads and saves run this projection. A stored confirmation survives
      // category repairs, including transfers whose other leg is still unknown.
      const confirmed = t.confirmed === true;
      // The retired advance classifier flipped verified single-account BOC credits.
      // Only repair that signature when both original bank fields agree with the amount.
      const raw = t.raw;
      if (t.flow === 'transfer' && t.category === '垫付支出' && !t.targetAccountId && !t.targetAccount &&
          t.id?.startsWith?.('boc-pdf:') && raw?.['清账ID'] === t.id && raw['来源'] === '中国银行' &&
          statementDirection(raw['收/支']) === 'income' && Number(raw['金额']) === -t.amount && t.amount < 0) {
        const salary = /工资|薪资|劳务费/.test([raw['备注'],raw['交易摘要']].join(' '));
        const category = salary ? '工资劳务' : standardFallback.income;
        const {parent, ...rest} = t;
        return {...rest, amount:Number(raw['金额']), flow:'income', category,
          ...(confirmed ? {reason:'已按银行原始收入栏纠正旧导入方向'} :
            {confirmed:false, needsReview:true, reason:'已按银行原始收入栏纠正旧导入方向，请核对分类'})};
      }
      const role = t.role || t.statementLine?.role;
      let flow = t.flow;
      if (!template && ((flow === 'income' && t.amount < 0) || (flow === 'expense' && t.amount > 0 && role !== 'creditAdjustment')))
        flow = t.amount > 0 ? 'income' : 'expense';
      // Historical imports stored refunds under the generic income fallback
      // ('其他收入') with an explicit refund marker. Restore only that swallowed
      // bucket: a custom or user-chosen category (anything other than the
      // fallback) is never overwritten, and ordinary fallback income without a
      // refund marker stays untouched. Amount/currency/confirmed/refundStatus/
      // link fields/reviewType are all preserved verbatim.
      const incomeFallback = ledger.fallbackByFlow?.income || config.fallbackByFlow?.income || standardFallback.income;
      const refundMarked = ['unmatched','linked','acknowledged'].includes(t.refundStatus) || t.reviewType === 'refund' || role === 'refund';
      const swallowedRefund = !template && flow === 'income' && refundMarked && t.category === incomeFallback &&
        byKey.has('income|退款') && stored.get('income|退款')?.hidden !== true;
      const sourceLabel = swallowedRefund ? '退款' : t.category;
      const mapped = destination(flow,sourceLabel);
      const category = mapped || standardFallback[flow];
      // 退款 keeps its own visible single-tier category. Reconciliation state
      // (refundStatus/reviewType) is preserved; direction stays income and the
      // amount is never double-counted as ordinary income by this projection.
      const refund = category === '退款' && flow === 'income';
      const repayment = t.category === '信用卡还款' && flow === 'transfer';
      const missingTarget = !template && flow === 'transfer' && !t.targetAccountId && !t.targetAccount;
      if (category === t.category && flow === t.flow && !Object.hasOwn(t,'parent') && (confirmed || !missingTarget || (t.confirmed === false && t.needsReview))) return t;
      const uncertain = !swallowedRefund && (!mapped || flow !== t.flow || missingTarget);
      const {parent, ...rest} = t;
      return {...rest, flow, category,
        ...(refund ? {refundStatus:t.refundStatus || (confirmed ? 'acknowledged' : 'unmatched')} : {}),
        ...(refund && !confirmed ? {reviewType:'refund'} : {}),
        ...(repayment ? {businessType:'repayment'} : {}),
        ...(uncertain && !confirmed ? {confirmed:false,needsReview:true} : {})};
    }
    const next = {...ledger, transactions:ledger.transactions.map(t => entry(t))};
    const registered = definitions.filter(c => c.flow !== 'transfer' && byKey.has(c.flow+'|'+c.label))
      .map(({legacyCategoryMap, ...c}) => singleTier(c));
    const registeredKeys = new Set(registered.map(c => c.flow+'|'+c.label));
    for (const c of definitions) {
      const mapped = destination(c.flow,c.label);
      const key = c.flow+'|'+mapped;
      if (mapped && c.flow !== 'transfer' && !registeredKeys.has(key) && byKey.has(key)) {
        registered.push({...byKey.get(key)});
        registeredKeys.add(key);
      }
    }
    // 退款 is registered in the stored ledger only when the ledger actually
    // uses it (refund transactions incl. restored historical markers) or the
    // user already registered the definition. An empty ledger is never seeded
    // with a pre-installed category row — the visible/selectable catalog view
    // is guaranteed by compatibleCategories + the config definition instead.
    const usesRefund = stored.has('income|退款') || next.transactions.some(t => t.flow === 'income' && t.category === '退款');
    if (usesRefund && !registeredKeys.has('income|退款')) {
      registered.push({...byKey.get('income|退款')});
      registeredKeys.add('income|退款');
    }
    next.categories = registered;
    if (Array.isArray(ledger.templates)) next.templates = ledger.templates.map(t => t?.entry ? {...t,entry:entry(t.entry,true)} : t);
    function untyped(label) {
      // An explicitly registered category wins over an old same-name alias.
      const exact = catalog.find(c => c.label === label);
      if (exact) return exact.label;
      if ((config.retiredBusinessLabels || []).includes(label)) return null;
      return destination('income',label) || destination('expense',label);
    }
    for (const field of ['rules','exactRules']) if (ledger[field])
      next[field] = Object.fromEntries(Object.entries(ledger[field]).map(([k,v]) => [k,untyped(v)]).filter(([,v])=>v));
    if (ledger.fallbackByFlow) next.fallbackByFlow = Object.fromEntries(Object.entries(ledger.fallbackByFlow)
      .filter(([flow])=>Object.hasOwn(standardFallback,flow)).map(([flow,label])=>[flow,destination(flow,label)||standardFallback[flow]]));
    function expense(label) {
      if (!label || byKey.has('expense|'+label)) return label;
      const name = label.startsWith('expense|') ? label.slice('expense|'.length) : label;
      return destination('expense',name) || standardFallback.expense;
    }
    if (Array.isArray(ledger.budgets)) {
      const budgets = new Map();
      for (const row of ledger.budgets) {
        const categoryId = expense(row.categoryId);
        const key = JSON.stringify([row.month,row.currency,categoryId]);
        const existing = budgets.get(key);
        if (existing) existing.amountCents += row.amountCents;
        else budgets.set(key,{...row,categoryId});
      }
      next.budgets = [...budgets.values()];
    }
    function remapId(id, prefix, positions) {
      if (typeof id !== 'string' || !id.startsWith(prefix+'[')) return id;
      let parts;
      try { parts=JSON.parse(id.slice(prefix.length)); } catch { return id; }
      if (!Array.isArray(parts) || parts.length!==4) return id;
      for (const i of positions) parts[i]=expense(parts[i]);
      return prefix+JSON.stringify(parts);
    }
    if (ledger.budgetAlerts) {
      const alerts = {...ledger.budgetAlerts};
      if (alerts.alerts) alerts.alerts = [...new Map(alerts.alerts.map(a => {
        const id=remapId(a.id,'alert:',[2]);
        return [id,{...a,id,categoryId:expense(a.categoryId)}];
      })).values()];
      if (alerts.reads) alerts.reads = Object.fromEntries(Object.entries(alerts.reads).map(([id,time])=>[remapId(id,'alert:',[2]),time]));
      next.budgetAlerts=alerts;
    }
    if (ledger.budgetScout) {
      next.budgetScout={...ledger.budgetScout};
      for (const k of ['accepted','dismissed']) if (Array.isArray(ledger.budgetScout[k]))
        next.budgetScout[k]=[...new Map(ledger.budgetScout[k].map(item=>{
          const id=remapId(item.id,'scout:',[1,2]);
          return [id,{...item,id}];
        })).values()];
    }
    // ---- Legacy parent-filter migration (single-tier) ----
    // Captured from the ORIGINAL stored definitions (before parents are
    // stripped from the projected output): each legacy first-tier group
    // (flow|parent) maps to its exact member label set. A saved parent
    // predicate becomes concrete-category clauses so the visible scope is
    // preserved verbatim — never widened to "all".
    // Conservative rule: whenever a predicate cannot be migrated EXACTLY
    // (partial text, unknown group, cross-flow same-name members, group name
    // overlapping an unregistered concrete label), the legacy condition is
    // kept AND the information it needs survives the projection: the involved
    // categories keep their legacy `parent` as inert compat metadata (and
    // unregistered transaction parents stay on the rows). The filter layer
    // resolves legacy predicates from that metadata, so old saved filters,
    // search text and existing account sharings keep their exact scope.
    const legacyGroups = new Map();
    for (const c of definitions) {
      if (!c?.parent || !['expense','income'].includes(c.flow)) continue;
      const key = c.flow+'|'+c.parent;
      if (!legacyGroups.has(key)) legacyGroups.set(key,new Set());
      legacyGroups.get(key).add(c.label);
    }
    // Categories whose legacy parent must survive as compat metadata, and
    // whether ANY legacy parent text must remain searchable.
    const keepParentKeys = new Set();
    let keepAllParents = false;
    const markKeep = (flow,parent) => {
      if (flow && parent) keepParentKeys.add(flow+'|'+parent);
      else keepAllParents = true;
    };
    function groupMembers(flow,parent) {
      const members = legacyGroups.get(flow+'|'+parent);
      if (!members) return null;
      // Migrated member labels: kept labels stay, renamed labels use their
      // migration target. Deduped; insertion order of the old definitions.
      return [...new Set([...members].map(label => destination(flow,label) || label))];
    }
    // A member label that also exists in another flow makes a bare-label set
    // ambiguous (validate allows same label in different flows). The final
    // contract carries an explicit flows dimension instead of keeping the
    // legacy condition: {field:'categoryAny', op, values, flows} matches
    // (flow ∈ flows) AND (label ∈ values), so cross-flow names never mix.
    // categoryAny clause contract (consumed by ledger-rules filter/clauseMatch):
    //   {field:'categoryAny', op:'in'|'notIn', values:[label…], flows:[flow…]}
    // 'in' = row's flow ∈ flows AND label ∈ values (OR within the clause);
    // 'notIn' = NOT of that (De Morgan of the legacy parent 'not'). The clause
    // participates in the query's existing AND/OR logic like any other clause.
    // When a member label also exists in another flow (cross-flow same name),
    // the bare-label set would be ambiguous — such groups conservatively keep
    // the legacy condition + compat metadata instead (never mix flows).
    // Single-member/single-flow sets stay plain category clauses (eq / not).
    const labelFlows = new Map();
    for (const c of catalog) {
      if (!['expense','income'].includes(c.flow)) continue;
      if (!labelFlows.has(c.label)) labelFlows.set(c.label,new Set());
      labelFlows.get(c.label).add(c.flow);
    }
    const crossFlow = labels => labels.some(label => (labelFlows.get(label)?.size || 0) > 1);
    const anyClause = (labels,op,flows) => labels.length === 1 && flows.length === 1
      ? {field:'category',op:op==='notIn'?'not':'eq',value:labels[0]}
      : {field:'categoryAny',op,values:labels,flows};
    function migrateParentClause(clause,filterFlow) {
      const value = String(clause.value).trim();
      const flows = filterFlow && filterFlow !== 'all' && Object.hasOwn(standardFallback,filterFlow) ? [filterFlow]
        : [...new Set([...legacyGroups.keys()].filter(k => k.slice(k.indexOf('|')+1) === value).map(k => k.slice(0,k.indexOf('|'))))];
      const op = clause.op || 'contains';
      const labels = [...new Set(flows.flatMap(f => groupMembers(f,value) || []))];
      if (!labels.length) { flows.forEach(f => markKeep(f,value)); markKeep(null,null); return null; }
      if (crossFlow(labels)) { flows.forEach(f => markKeep(f,value)); return null; }
      // Old parent-text semantics (pre-single-tier parentOf): a category with
      // a known parent resolved that parent; otherwise the label itself was
      // the fallback text. Config defaults historically carried parent===label,
      // so their old text equals the label. Overlap checks use that rule.
      const storedByKey = new Map(definitions.map(c => [c.flow+'|'+c.label,c]));
      const oldParentText = c => storedByKey.get(c.flow+'|'+c.label)?.parent || c.label;
      if (op === 'eq') return [anyClause(labels,'in',flows)];
      if (op === 'not') {
        // 'not' excluded rows whose old parent text contained the value. The
        // exact member set is equivalent only when no OTHER row's old parent
        // text also contains it (registered non-members or unregistered
        // labels) — otherwise keep the legacy condition + metadata.
        const memberKeys = new Set(flows.flatMap(f => [...(legacyGroups.get(f+'|'+value) || [])].map(label => f+'|'+label)));
        const exact = flows.every(f => legacyGroups.has(f+'|'+value));
        const otherHit = catalog.some(c => ['expense','income'].includes(c.flow) && !memberKeys.has(c.flow+'|'+c.label) && oldParentText(c).toLowerCase().includes(value.toLowerCase()));
        if (exact && !otherHit) return [anyClause(labels,'notIn',flows)];
        flows.forEach(f => markKeep(f,value)); markKeep(null,null);
        return null;
      }
      // contains: the migrated set must equal ALL rows whose old parent text
      // contains the value (partial text may span several groups and
      // unregistered labels). Anything less keeps the legacy condition.
      const memberKeys = new Set(flows.flatMap(f => [...(legacyGroups.get(f+'|'+value) || [])].map(label => f+'|'+label)));
      const allHits = catalog.filter(c => ['expense','income'].includes(c.flow) && oldParentText(c).toLowerCase().includes(value.toLowerCase()));
      const exactSubset = allHits.every(c => memberKeys.has(c.flow+'|'+c.label));
      if (exactSubset && flows.some(f => legacyGroups.has(f+'|'+value))) return [anyClause(labels,'in',flows)];
      flows.forEach(f => markKeep(f,value)); markKeep(null,null);
      return null;
    }
    if (Array.isArray(ledger.queries)) next.queries=ledger.queries.map(q=>{
      if (!q?.filters) return q;
      const filters={...q.filters};
      const sep=String(filters.category || '').indexOf('|');
      if (sep>0) {
        const flow=filters.category.slice(0,sep);
        if (Object.hasOwn(standardFallback,flow))
          filters.category=flow+'|'+(destination(flow,filters.category.slice(sep+1)) || standardFallback[flow]);
      }
      // Top-level legacy parent filter → exact category set (AND with the rest).
      if (filters.parent && filters.parent !== 'all') {
        const psep=String(filters.parent).indexOf('|'), pflow=filters.parent.slice(0,psep), pname=filters.parent.slice(psep+1);
        const members = psep>0 && Object.hasOwn(standardFallback,pflow) ? groupMembers(pflow,pname) : null;
        if (members && !crossFlow(members)) {
          if (members.length === 1 && (!filters.category || filters.category === 'all' || filters.category === pflow+'|'+members[0])) {
            filters.category = pflow+'|'+members[0];
            delete filters.parent;
          } else {
            filters.clauses = [...(Array.isArray(filters.clauses)?filters.clauses:[]), anyClause(members,'in',[pflow])];
            delete filters.parent;
          }
        } else {
          // Unknown group: keep filters.parent verbatim and preserve the
          // metadata it resolves against.
          markKeep(pflow,pname);
          markKeep(null,null);
        }
      }
      // Search text may have matched through a legacy parent name; keep the
      // parent metadata searchable whenever a query uses free-text search.
      if (filters.search && String(filters.search).trim()) markKeep(null,null);
      if (Array.isArray(filters.clauses)) {
        const expanded = [];
        for (const c of filters.clauses) {
          if (c?.field === 'parent' && c.value) {
            const replacement = migrateParentClause(c,filters.flow);
            if (replacement) { expanded.push(...replacement); continue; }
            expanded.push(c); continue;
          }
          if (c?.field !== 'category' && (c?.op === 'contains' || c?.op === 'not') && c?.value) markKeep(null,null);
          if (c?.field!=='category' || c.op!=='eq') { expanded.push(c); continue; }
          const flow=filters.flow;
          const value=Object.hasOwn(standardFallback,flow)?destination(flow,c.value)||standardFallback[flow]:untyped(c.value);
          if (value) { expanded.push({...c,value}); continue; }
          // A saved filter can outlive the last transaction that used this category.
          const flows = new Set(ledger.transactions.filter(t=>t.category===c.value).map(t=>t.flow));
          if (flows.size===1) { expanded.push({...c,value:standardFallback[[...flows][0]] || c.value}); continue; }
          expanded.push(c);
        }
        filters.clauses = expanded;
      }
      return {...q,filters};
    });
    // Apply the compat-metadata exemptions: categories involved in unmigrated
    // legacy predicates keep their parent; when free text is involved every
    // legacy parent stays. Transactions keep their parent only when their own
    // category has no registered definition (the legacy parentOf fallback
    // read t.parent for unregistered labels).
    // Existing account sharings (account_sharings.filter_json) are stored
    // OUTSIDE the ledger and never pass through this projection; their legacy
    // parent/search predicates resolve against the projected categories. Keep
    // ALL legacy parents as inert compat metadata whenever any exists — the
    // single-tier UI ignores the field, and old sharings keep their exact
    // scope (never widened, never emptied).
    if (definitions.some(c => c?.parent)) keepAllParents = true;
    if (keepAllParents || keepParentKeys.size) {
      next.categories = next.categories.map(c => {
        const original = stored.get(c.flow+'|'+c.label);
        if (!original?.parent) return c;
        if (keepAllParents || keepParentKeys.has(c.flow+'|'+original.parent)) return {...c, parent:original.parent};
        return c;
      });
      const registeredKeys = new Set(next.categories.map(c => c.flow+'|'+c.label));
      const catalogKeys = new Set(catalog.map(c => c.flow+'|'+c.label));
      const originalById = new Map(ledger.transactions.map(t => [t.id,t]));
      next.transactions = next.transactions.map(t => {
        // Only expense/income rows ever resolved a legacy parent; transfer and
        // balance rows are parent-free by contract. A row whose (possibly
        // remapped) category is a known catalog definition resolves through
        // the category table — no row-level parent needed. Only genuinely
        // unregistered labels keep the legacy fallback text.
        if (!['expense','income'].includes(t.flow)) return t;
        const original = originalById.get(t.id);
        if (!original?.parent || registeredKeys.has(t.flow+'|'+t.category) || catalogKeys.has(t.flow+'|'+t.category)) return t;
        return {...t, parent:original.parent};
      });
    }
    return next;
  }

  function automaticConfirmation(prediction, threshold) {
    return prediction?.userRule===true||(prediction?.confirmed!==false&&prediction?.reviewType==null&&prediction?.needsReview!==true&&Number(prediction?.confidence)>=threshold);
  }

  function explicitConfirmation(status, prediction, threshold) {
    const value=String(status||'').trim();
    if(value==='待确认')return false;
    // 导入源自己标为已确认时不越过退款/基金等暂缓；用户规则仍可自动确认。
    if(value==='已确认')return prediction?.userRule===true||automaticConfirmation(prediction,threshold);
    return automaticConfirmation(prediction,threshold);
  }

  const api={statementCurrency,statementDirection,statementAmount,standardFallback,currentLedger,compatibleCategories,automaticConfirmation,explicitConfirmation};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else (typeof window==='undefined'?globalThis:window).QingZhangClassifierRuntime=api;
})();
