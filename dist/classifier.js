(() => {
  'use strict';
  // Browser implementation of the lightweight rules in bill-classifier/classify_bill_light.py.
  // 2026-11 分类终稿：10 支出 + 5 收入。旧分类名通过 legacyCategoryMap 兼容。
  const EXTRA = {
    '餐饮':['餐饮美食','一餐','美食','小杨生煎','萨莉亚','肯德基','麦当劳','汉堡王','麻辣烫','螺蛳粉','coffee','manner','果优鲜','油桃','蟠桃'],
    '购物':['日用百货','充电宝'],
    '交通出行':['爱车养车','充电订单','停车场'],
    '居家账单':[],
    '娱乐休闲':['体育系','体育场','场地费'],
    '医疗个护':[],
    '人情往来':[],
    '教育学习':['连续包月学习','自动续费课程'],
    '宠物':[],
    '其他支出':[],
    '投资租金':['收益发放','余额宝收益']
  };
  // 中性订阅词：单独出现不足以确定类别（连续包月/自动续费），只在伴随学习词时由教育学习吸收，
  // 伴随娱乐词时由娱乐休闲 keywords 吸收；两边都不加基础分。
  const NEUTRAL_SUBSCRIBE = ['连续包月','自动续费','充值'];
  const HINTS = {'餐饮美食':'餐饮','日用百货':'购物','爱车养车':'交通出行','信用借还':'其他支出'};
  // 宠物优先：宠物场景关键词命中时优先于医疗/餐饮/购物（宠物医院≠人医院）。
  const PET_PRIORITY = ['宠物医院','宠物店','宠物用品','兽医','猫粮','狗粮','猫砂','宠物洗澡','宠物寄养'];
  const norm = value => String(value ?? '').replace(/^`+/,'').replace(/\u3000/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
  const truthy = value => /^(是|需要|true|yes|1|y)$/i.test(String(value || '').trim());
  const recordText = input => {
    const rawValues=Object.values(input.raw||{}).filter(value=>typeof value==='string'||typeof value==='number');
    const tags=Array.isArray(input.tags)?input.tags:[];
    return norm([input.merchant,input.note,input.description,input.product,input.remark,input.location,
      input.rawCategory,input.type,input.direction,input.status,input.account,input.targetAccount,
      input.source,input.date,input.time,input.currency,input.amount,...tags,...rawValues]
      .filter(value=>value!==undefined&&value!==null&&value!=='').join(' '));
  };
  function create(config, defaultOverrides = {}) {
    const categories = window.QingZhangClassifierRuntime
      ? window.QingZhangClassifierRuntime.compatibleCategories(config, config.ledgerCategories || [])
      : (config.categories || []);
    const legacyMap = config.legacyCategoryMap || {};
    const deferred = (flow, reason, reviewType, originalCategory) => ({
      category:fallback(flow),flow,confidence:.3,confirmed:false,needsReview:true,reviewType,reason,
      ...(originalCategory?{originalCategory}:{}),
    });
    const hasBusinessType = (input,label) => [input.importedCategory,input.rawCategory,input.type]
      .some(value=>String(value||'').trim()===label);
    const mapLegacy = label => {
      if (categories.some(c=>c.label===label)) return label;
      const hit = Object.hasOwn(legacyMap,label)?legacyMap[label]:undefined;
      return hit === undefined ? label : (hit ?? label); // null = 暂缓（基金），原样保留
    };
    const byLabel = new Map(categories.map(item => [item.label, item]));
    const fallback = flow => {
      const configured = config.fallbackByFlow?.[flow] || config.fallbackCategory;
      if (byLabel.get(configured)?.flow === flow) return configured;
      return ({income:'其他收入',expense:'其他支出',transfer:'转账',balance:'余额调整'})[flow];
    };
    function transactionText(input) {
      return norm([input.type || input.rawCategory,input.merchant,input.product || input.description,input.direction,input.status,input.remark].filter(Boolean).join(' '));
    }
    function flowOf(input) {
      const explicit = window.QingZhangClassifierRuntime?.statementDirection(input.direction);
      if (explicit) return explicit;
      const direction = norm(input.direction);
      if (['income','expense','transfer','balance'].includes(direction)) return direction;
      if (direction === '收入') return 'income';
      if (direction === '支出') return 'expense';
      if (direction === '转账' || input.targetAccount || input.type === '账户互转') return 'transfer';
      return Number(input.amount)>0 ? 'income' : 'expense';
    }
    // 个人规则启停（账本顶层 disabledRules，经 config 传入；缺席 = 全部启用）。
    // 单一权威过滤点：classify 入口处过滤一次，所有调用方（CSV 导入/账单
    // staged/待核对预测）自动同口径；停用只影响新预测，不改已有交易。
    const disabledRuleBuckets = config.disabledRules || {};
    const ruleEnabled = (bucket, key) => {
      const marks = disabledRuleBuckets[bucket];
      return !(marks && Object.prototype.propertyIsEnumerable.call(marks, key) && marks[key] === true);
    };
    const enabledRules = rules => Object.fromEntries(Object.entries(rules || {}).filter(([key]) => ruleEnabled('keyword', key)));
    const enabledExactRules = rules => Object.fromEntries(Object.entries(rules || {}).filter(([key]) => ruleEnabled('merchant', key)));
    function classify(input, learned = {}, exactRules = {}) {
      learned = enabledRules(learned); exactRules = enabledExactRules(exactRules);
      const role=String(input.role||input.statementLine?.role||'');
      const direction=norm(input.direction);
      const importedRaw=String(input.importedCategory||'').trim();
      const merchant=norm(input.merchant);
      const internalTransfer=direction==='transfer'||direction==='转账';
      const semanticFlow=role==='refund'?'income':role==='repayment'||role==='installmentPrincipal'?'transfer':null;
      const flow=internalTransfer?'transfer':semanticFlow||flowOf(input);
      const imported = mapLegacy(importedRaw);
      const allowed=new Set(categories.filter(c=>c.flow===flow).map(c=>c.label));
      const mapAllowed = category => {
        const mapped = mapLegacy(category);
        return allowed.has(mapped) ? mapped : null;
      };
      const text=transactionText(input);
      const isRefund=role==='refund'||(!byLabel.get('退款')?.custom&&hasBusinessType(input,'退款'))||['退款','退货','退款成功','退货成功','已退款'].some(keyword=>text.includes(keyword));
      if(isRefund&&flow==='income') {
        const linked=Boolean(input.refundOf||input.refundTransactionId||input.originalTransactionId||input.originalEntryId||input.linkedTransactionId||input.matchedRefund||input.refundLinked);
        // 退款 is a visible single-tier income category (the runtime catalog
        // guarantees it). Reconciliation semantics unchanged: linked/unmatched,
        // confidence .95/.5, never auto-confirmed; still ahead of exact/learned.
        return {category:'退款',flow,kind:'refund',reviewType:'refund',refundStatus:linked?'linked':'unmatched',originalCategory:importedRaw||undefined,confidence:linked?.95:.5,confirmed:false,needsReview:!linked,reason:linked?'已关联原消费的退款':'退款待关联原消费，不计为普通收入'};
      }
      const exact=Object.entries(exactRules).find(([name,category])=>norm(name)===merchant&&mapAllowed(category));
      if(exact)return {category:mapAllowed(exact[1]),flow,confidence:.995,confirmed:true,needsReview:false,reason:'你确认的商铺规则',userRule:true,sourceCategory:exact[1]};
      const findKeyword=(rules,text)=>Object.entries(rules)
        .map(([keyword,category])=>[keyword,mapAllowed(category)]).filter(([,category])=>category)
        .filter(([keyword])=>norm(keyword)&&text.includes(norm(keyword)))
        .sort((a,b)=>norm(b[0]).length-norm(a[0]).length)[0];
      const learnedMatch=findKeyword(learned,recordText(input));
      if(learnedMatch)return {category:learnedMatch[1],flow,confidence:.995,confirmed:true,needsReview:false,reason:'你确认的关键词规则',userRule:true,sourceCategory:learnedMatch[1]};
      const fundHint=hasBusinessType(input,'基金定投')||hasBusinessType(input,'基金赎回')||['基金定投','基金赎回'].includes(importedRaw)||/\b(fund|funds|etf|lof)\b/.test(text);
      if(fundHint||text.includes('基金'))return deferred(flow,'基金交易需核对资金性质，暂缓普通分类','fund',importedRaw);
      const mortgage=text.includes('房贷')||text.includes('住房贷款')||hasBusinessType(input,'房贷');
      if(mortgage)return deferred(flow,'房贷需区分本金与利息，暂不按普通居住支出自动确认','mortgage',importedRaw);
      if (flow==='transfer') return {category:'转账',flow,confidence:.99,confirmed:true,reason:'账单标记为转账'};
      const mixedLegacy = !byLabel.get(importedRaw)?.custom && ['会员订阅','聚会支出','租金贷款'].includes(importedRaw);
      if(mixedLegacy&&flow==='expense') {
        const textWithoutHint=transactionText({...input,type:'',rawCategory:''});
        if(importedRaw==='租金贷款'&&!/房租|租金|宿舍费|住宿费/.test(textWithoutHint))return deferred(flow,'旧租金贷款分类包含房租与房贷，缺少可区分信息','legacy-mixed',importedRaw);
        if(importedRaw==='聚会支出'&&!/聚餐|餐饮|宴席|请客|宴请|招待|随份子/.test(textWithoutHint))return deferred(flow,'旧聚会支出分类混合共同活动与餐饮，需核对具体用途','legacy-mixed',importedRaw);
        if(importedRaw==='会员订阅'&&!/网课|课程|培训|学习|知识付费|视频|音乐|游戏|网盘|娱乐/.test(textWithoutHint))return deferred(flow,'旧会员订阅分类包含学习与娱乐，缺少可区分信息','legacy-mixed',importedRaw);
      }
      if (byLabel.get(imported)?.flow === flow&&!mixedLegacy&&!byLabel.get(imported).hidden) {
        const needsReview = truthy(input.needsReview);
        return {category:imported,flow,confidence:needsReview?.5:.99,confirmed:!needsReview,needsReview,reason:'已读取 bill-classifier 的统一分类',sourceCategory:importedRaw};
      }
      const matched=findKeyword(defaultOverrides,merchant);
      if(matched)return {category:matched[1],flow,confidence:.995,confirmed:true,reason:'商户覆盖规则'};
      if(categories.find(c=>c.flow===flow&&c.label===matched?.[1])?.hidden)return {category:fallback(flow),flow,confidence:.25,confirmed:false,needsReview:true,reason:'匹配的分类已隐藏，请核对'};
      const fixed=(config.merchantRules||[]).find(rule=>norm(rule.contains)&&text.includes(norm(rule.contains))&&mapAllowed(rule.category));
      if (fixed){const mapped=mapAllowed(fixed.category);if(!categories.find(c=>c.flow===flow&&c.label===mapped)?.hidden)return {category:mapped,flow,confidence:text.includes('群收款')?Math.min(Number(fixed.confidence??.95),.58):Number(fixed.confidence??.95),reason:'商户规则'};}
      const hint=HINTS[norm(input.type || input.rawCategory)];
      // 宠物优先判定：明确宠物场景时直接归宠物，覆盖医疗/餐饮/购物关键词。
      if (flow==='expense' && allowed.has('宠物')) {
        const petHit = PET_PRIORITY.find(k=>text.includes(norm(k)));
        if (petHit) return {category:'宠物',flow,confidence:.96,reason:`宠物优先关键词：${petHit}`};
      }
      const scored=categories.filter(c=>c.flow===flow&&!c.hidden).map(c=>{
        const matches=[...(c.keywords||[]),...(EXTRA[c.label]||[])].filter(word=>norm(word)&&text.includes(norm(word)));
        const score=matches.reduce((n,word)=>n+Math.min(4,1.5+norm(word).length*.25),0)+(hint===c.label?2.4:0);
        return {category:c.label,score,matches,specificity:Math.max(0,...matches.map(x=>norm(x).length))};
      }).sort((a,b)=>b.score-a.score);
      const top=scored[0],second=scored[1];
      if(!top||!top.score)return {category:fallback(flow),flow,confidence:.25,confirmed:false,needsReview:truthy(input.needsReview),reason:'无关键词',...(importedRaw?{sourceCategory:importedRaw}: {})};
      let confidence=Math.min(.96,.80+top.score*.035);
      if(second?.score>0&&top.score-second.score<1.2&&top.specificity<second.specificity+2)confidence-=.18;
      if(text.includes('群收款')||text.includes('二维码收款')||norm(merchant)==='京东自营')confidence=Math.min(confidence,.58);
      if(hint&&!top.matches.length)confidence=Math.min(confidence,.80);
      const needsReview=truthy(input.needsReview);
      if(needsReview)confidence=Math.min(confidence,.5);
      return {category:top.category,flow,confidence:Math.max(.30,confidence),confirmed:!needsReview,needsReview,reason:top.matches.length?`匹配关键词：${[...new Set(top.matches)].slice(0,3).join('、')}`:'根据原账单分类推测',...(mixedLegacy?{sourceCategory:importedRaw}: {})};
    }
    // 置信度阈值：账本 classifierSettings.threshold（经 config 传入）优先；
    // 缺席/null/坏形态回落历史默认 .82（旧账本零迁移，行为与既往完全一致）。
    // 退款强制审查/基金房贷 deferred/userRule 无条件确认等语义不受阈值影响
    //（automaticConfirmation 消费本值，判定顺序不变）。
    const rawThreshold = config.classifierSettings?.threshold;
    const configuredThreshold = typeof rawThreshold === 'number' ? rawThreshold : NaN;
    const threshold = Number.isFinite(configuredThreshold) && configuredThreshold >= .5 && configuredThreshold <= .95 ? configuredThreshold : .82;
    return {categories,byLabel,classify,flowOf,fallback,threshold,norm,recordText,mapLegacy};
  }
  window.QingZhangClassifier={create};
})();
