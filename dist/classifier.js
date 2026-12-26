(() => {
  'use strict';
  // Browser implementation of the lightweight rules in bill-classifier/classify_bill_light.py.
  // 2026-11 分类终稿：10 支出 + 5 收入。旧分类名通过 legacyCategoryMap 兼容。
  const EXTRA = {
    '餐饮':['餐饮美食','一餐','美食','小杨生煎','萨莉亚','肯德基','麦当劳','汉堡王','麻辣烫','螺蛳粉','米线','过桥米线','米粉','河粉','肠粉','酸辣粉','卤肉饭','煲仔饭','盖浇饭','黄焖鸡','沙县','麻辣香锅','冒菜','串串','烤鱼','烤肉','茶餐厅','酒楼','居酒屋','烘焙','霸王茶姬','古茗','茶百道','奈雪','库迪','cotti','美团平台','美团订单','大众点评','coffee','manner','starbucks','kfc','mcdonald','subway','pizza','burger','restaurant','bakery','bistro','cafe','diner','dining','ramen','noodle','grabfood','gofood','shopeefood','ubereats','doordash','deliveroo','foodpanda','kopi','warung','果优鲜','油桃','蟠桃'],
    '购物':['日用百货','充电宝','超市','便利店','百货','沃尔玛','山姆','大润发','永辉','屈臣氏','7-eleven','supermarket','grocery','minimarket','indomaret','alfamart','uniqlo','ikea','apparel','clothing','electronics'],
    '交通出行':['爱车养车','充电订单','停车场','打车','共享单车','青桔','美团单车','中石化','中石油','加油站','uber','lyft','grab','gojek','taxi','metro','subway transit','mrt','lrt','airline','flight','parking','toll','fuel','petrol','shell'],
    '居家账单':['房东','物业','物业费','供暖','暖气费','国家电网','南方电网','自来水','燃气费','rent','landlord','electricity','water bill','gas bill','broadband','internet bill','telecom','telkomsel','indihome','pln','laundry'],
    '娱乐休闲':['体育系','体育场','场地费','剧本杀','密室','滑雪','雪票','温泉','网鱼','ktv','netflix','spotify','youtube premium','disney','cinema','movie','hotel','airbnb','agoda','booking.com','traveloka','steam','playstation','nintendo'],
    '医疗个护':['大药房','口腔','牙科','眼科','pharmacy','apotek','clinic','hospital','dental','dentist','doctor','medical','salon','barber'],
    '人情往来':['亲属卡','赞赏码','分分捐','基金会','charity','donation','gift'],
    '教育学习':['连续包月学习','自动续费课程','tuition','coursera','udemy','bookstore','textbook'],
    '宠物':['petshop','pet clinic','vet','veterinary','cat food','dog food'],
    '其他支出':['service fee','bank fee','admin fee','tax','insurance'],
    '工资劳务':['代发工资','劳务费','salary','payroll','wage','stipend','bonus','freelance','client co'],
    '投资租金':['收益发放','余额宝收益','dividend','interest earned','rental income'],
    '礼金补助':['微信红包','赞赏作者','奖学金','助学金','补贴','补助','cashback','allowance','red packet']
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
    const businessCategories = window.QingZhangClassifierRuntime?.byBusinessLabel || new Map();
    const transferByKeyword = [...businessCategories.values()].filter(category=>category.flow==='transfer')
      .flatMap(category=>(category.keywords||[]).map(keyword=>({keyword: norm(keyword),category})))
      .sort((a,b)=>b.keyword.length-a.keyword.length);
    const deferred = (flow, reason, reviewType, originalCategory) => ({
      category:fallback(flow),flow,confidence:.3,confirmed:false,needsReview:true,reviewType,reason,
      ...(originalCategory?{originalCategory}:{}),
    });
    const hasBusinessType = (input,label) => [input.importedCategory,input.rawCategory,input.type]
      .some(value=>String(value||'').trim()===label);
    const mapLegacy = label => {
      const hit = legacyMap[label];
      return hit === undefined ? label : (hit ?? label); // null = 暂缓（基金），原样保留
    };
    const byLabel = new Map(categories.map(item => [item.label, item]));
    const fallback = flow => config.fallbackByFlow?.[flow] || config.fallbackCategory || '其他支出';
    const emptySet = new Set();
    const allowedByFlow = new Map();
    const hiddenByFlowLabel = new Set();
    const visibleByFlow = new Map();
    for (const c of categories) {
      if (!allowedByFlow.has(c.flow)) allowedByFlow.set(c.flow, new Set());
      allowedByFlow.get(c.flow).add(c.label);
      if (c.hidden) {
        hiddenByFlowLabel.add(`${c.flow}|${c.label}`);
        continue;
      }
      if (!visibleByFlow.has(c.flow)) visibleByFlow.set(c.flow, []);
      const words = [...(c.keywords || []), ...(EXTRA[c.label] || [])]
        .map(word => {
          const normalized = norm(word);
          return normalized ? { word, norm: normalized, len: normalized.length, weight: Math.min(4, 1.5 + normalized.length * 0.25) } : null;
        })
        .filter(Boolean);
      visibleByFlow.get(c.flow).push({ label: c.label, words });
    }
    const preppedOverrides = Object.entries(defaultOverrides)
      .map(([keyword, category]) => ({ keyword, normKey: norm(keyword), mapped: mapLegacy(category) }))
      .filter(item => item.normKey)
      .sort((a, b) => b.normKey.length - a.normKey.length);
    const preppedMerchantRules = (config.merchantRules || [])
      .map(rule => ({ containsNorm: norm(rule.contains), mapped: mapLegacy(rule.category), confidence: Number(rule.confidence ?? .95) }))
      .filter(rule => rule.containsNorm);
    const petPriorityNorm = PET_PRIORITY.map(k => ({ raw: k, norm: norm(k) }));
    function transactionText(input) {
      return norm([input.type || input.rawCategory,input.merchant,input.account,input.product || input.description,input.direction,input.status,input.remark].filter(Boolean).join(' '));
    }
    function flowOf(input) {
      const importedRaw = String(input.importedCategory || '').trim();
      if (businessCategories.has(importedRaw)) return businessCategories.get(importedRaw).flow;
      const imported = byLabel.get(mapLegacy(importedRaw));
      if (imported) return imported.flow;
      const direction = norm(input.direction);
      const type = norm(input.type || input.rawCategory).replace(/\s/g,'');
      if (['income','expense','transfer'].includes(direction)) return direction;
      if (direction==='转账' || type==='账户互转') return 'transfer';
      if (['转入零钱通-来自零钱','零钱通转出-到零钱'].includes(type) && ['', '/', '不计收支', '中性交易', '中性'].includes(direction)) return 'transfer';
      const text = transactionText(input);
      const isRefundOrInterest = text.includes('退款') || text.includes('退货') || ['收益发放','利息收入','结息','存款利息'].some(x=>text.includes(x));
      if (['/', '不计收支', '中性交易', '中性'].includes(direction)) return isRefundOrInterest ? 'income' : 'transfer';
      const bodyText = norm([input.type || input.rawCategory,input.merchant,input.account,input.product || input.description,input.remark].filter(Boolean).join(' '));
      if (direction.includes('收入') || ['收','+'].includes(direction)) {
        if (isRefundOrInterest) return 'income';
        const inboundTransfer = transferByKeyword.find(item=>item.keyword&&['借入','收债','报销'].includes(item.category.label)&&bodyText.includes(item.keyword));
        return inboundTransfer ? 'transfer' : 'income';
      }
      if (direction.includes('支出') || ['支','-'].includes(direction)) {
        const outboundTransfer = transferByKeyword.find(item=>item.keyword&&(item.keyword!=='充值'||type!=='商户消费')&&bodyText.includes(item.keyword));
        return outboundTransfer ? 'transfer' : 'expense';
      }
      const transferMatch = transferByKeyword.find(item=>item.keyword&&text.includes(item.keyword));
      // 旧账单没有 direction 时仍按原业务类型识别；显式 direction 保留导入调用方的优先级。
      if (transferMatch) return 'transfer';
      if (isRefundOrInterest) return 'income';
      if (['转入','收款','借入','收回借款','收债','报销','存入','存款','到账'].some(x=>text.includes(x))) return 'income';
      if (['转出','付款','还款','借出','偿还借款','垫付','提现','取款','充值'].some(x=>text.includes(x))) return 'expense';
      return Number(input.amount)>0 ? 'income' : 'expense';
    }
    function classify(input, learned = {}, exactRules = {}) {
      const role=String(input.role||input.statementLine?.role||'');
      const direction=norm(input.direction);
      const importedRaw=String(input.importedCategory||'').trim();
      const merchant=norm(input.merchant);
      const internalTransfer=direction==='transfer'||direction==='转账';
      const semanticFlow=role==='refund'?'income':role==='repayment'||role==='installmentPrincipal'?'transfer':null;
      const flow=internalTransfer?'transfer':semanticFlow||flowOf(input);
      const imported = mapLegacy(importedRaw);
      const allowed=allowedByFlow.get(flow)||emptySet;
      const mapAllowed = category => {
        const mapped = mapLegacy(category);
        return allowed.has(mapped) ? mapped : null;
      };
      const exactEntries=exactRules?Object.entries(exactRules):[];
      if(exactEntries.length){
        const exact=exactEntries.find(([name,category])=>norm(name)===merchant&&mapAllowed(category));
        if(exact)return {category:mapAllowed(exact[1]),flow,confidence:.995,confirmed:true,needsReview:false,reason:'你确认的商铺规则',userRule:true,ruleKey:norm(exact[0]),ruleKind:'merchant',sourceCategory:exact[1]};
      }
      const learnedEntries=learned?Object.entries(learned):[];
      if(learnedEntries.length){
        const fullText=recordText(input);
        const learnedMatch=learnedEntries
          .map(([keyword,category])=>[keyword,mapAllowed(category)]).filter(([,category])=>category)
          .filter(([keyword])=>{const k=norm(keyword);return k&&fullText.includes(k);})
          .sort((a,b)=>norm(b[0]).length-norm(a[0]).length)[0];
        if(learnedMatch)return {category:learnedMatch[1],flow,confidence:.995,confirmed:true,needsReview:false,reason:'你确认的关键词规则',userRule:true,ruleKey:norm(learnedMatch[0]),ruleKind:'keyword',sourceCategory:learnedMatch[1]};
      }
      const text=transactionText(input);
      const isRefund=role==='refund'||hasBusinessType(input,'退款')||['退款','退货','退款成功','退货成功','已退款'].some(keyword=>text.includes(keyword));
      if(isRefund) {
        const linked=Boolean(input.refundOf||input.refundTransactionId||input.originalTransactionId||input.originalEntryId||input.linkedTransactionId||input.matchedRefund||input.refundLinked);
        return {category:'退款',flow,kind:'refund',reviewType:'refund',refundStatus:linked?'linked':'unmatched',originalCategory:importedRaw||undefined,confidence:linked?.95:.5,confirmed:false,needsReview:!linked,reason:linked?'已关联原消费的退款':'退款待关联原消费，不计为普通收入'};
      }
      const charityFoundation=/基金会|公益基金|慈善基金|爱心基金|救助基金|青少年发展基金|妇女儿童基金|foundation|charity\s+fund/i.test(text);
      const fundHint=!charityFoundation&&(hasBusinessType(input,'基金定投')||hasBusinessType(input,'基金赎回')||['基金定投','基金赎回'].includes(importedRaw)||/\b(fund|funds|etf|lof)\b/.test(text));
      if(fundHint||(!charityFoundation&&text.includes('基金')))return deferred(flow,'基金交易需核对资金性质，暂缓普通分类','fund',importedRaw);
      const mortgage=text.includes('房贷')||text.includes('住房贷款')||hasBusinessType(input,'房贷');
      if(mortgage)return deferred(flow,'房贷需区分本金与利息，暂不按普通居住支出自动确认','mortgage',importedRaw);
      const explicitTransfer=internalTransfer||norm(input.type||input.rawCategory).replace(/\s/g,'')==='账户互转'||businessCategories.has(importedRaw)||role==='repayment'||role==='installmentPrincipal';
      const transferMatch=transferByKeyword.find(item=>item.keyword&&text.includes(item.keyword))?.category;
      if(flow==='transfer'&&(explicitTransfer||transferMatch)) {
        const category=businessCategories.get(importedRaw)||transferMatch;
        return {category:category?.label||fallback('transfer'),flow:'transfer',confidence:.995,confirmed:true,reason:category?`保留转账业务语义：${category.label}`:'账户内划转',sourceCategory:category?.label||importedRaw};
      }
      const mixedLegacy = importedRaw==='会员订阅'||importedRaw==='聚会支出'||importedRaw==='租金贷款';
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
      if (flow==='transfer') {
        const matched=businessCategories.size
          ? transferByKeyword.find(item=>item.keyword&&text.includes(item.keyword))?.category
          : undefined;
        return {category:matched?.label||fallback('transfer'),flow,confidence:.995,confirmed:true,reason:matched?`保留转账业务语义：${matched.label}`:'账户内划转',sourceCategory:importedRaw||matched?.label};
      }
      for (let i = 0; i < preppedOverrides.length; i += 1) {
        const item = preppedOverrides[i];
        if (allowed.has(item.mapped) && merchant.includes(item.normKey)) {
          return {category:item.mapped,flow,confidence:.995,confirmed:true,reason:'商户覆盖规则'};
        }
      }
      let fixed = null;
      for (let i = 0; i < preppedMerchantRules.length; i += 1) {
        const rule = preppedMerchantRules[i];
        if (text.includes(rule.containsNorm) && allowed.has(rule.mapped)) { fixed = rule; break; }
      }
      if (fixed && !hiddenByFlowLabel.has(`${flow}|${fixed.mapped}`)) {
        return {category:fixed.mapped,flow,confidence:text.includes('群收款')?Math.min(fixed.confidence,.58):fixed.confidence,reason:'商户规则'};
      }
      const hint=HINTS[norm(input.type || input.rawCategory)];
      // 宠物优先判定：明确宠物场景时直接归宠物，覆盖医疗/餐饮/购物关键词。
      if (flow==='expense' && allowed.has('宠物')) {
        const petHit = petPriorityNorm.find(k=>text.includes(k.norm));
        if (petHit) return {category:'宠物',flow,confidence:.96,reason:`宠物优先关键词：${petHit.raw}`};
      }
      const visible=visibleByFlow.get(flow)||[];
      let top=null;
      let second=null;
      for (let i = 0; i < visible.length; i += 1) {
        const item = visible[i];
        const matches = [];
        let score = hint === item.label ? 2.4 : 0;
        let specificity = 0;
        const words = item.words;
        for (let j = 0; j < words.length; j += 1) {
          const entry = words[j];
          if (text.includes(entry.norm)) {
            matches.push(entry.word);
            score += entry.weight;
            if (entry.len > specificity) specificity = entry.len;
          }
        }
        const candidate = { category: item.label, score, matches, specificity };
        if (!top || candidate.score > top.score) { second = top; top = candidate; }
        else if (!second || candidate.score > second.score) { second = candidate; }
      }
      if(!top||!top.score)return {category:fallback(flow),flow,confidence:.25,confirmed:false,needsReview:truthy(input.needsReview),reason:'无关键词',...(importedRaw?{sourceCategory:importedRaw}: {})};
      let confidence=Math.min(.96,.80+top.score*.035);
      if(second?.score>0&&top.score-second.score<1.2&&top.specificity<second.specificity+2)confidence-=.18;
      const merchantHasKeyword=top.matches.some(w=>merchant.includes(norm(w)));
      if(text.includes('群收款')||(text.includes('二维码收款')&&!merchantHasKeyword)||merchant==='京东自营')confidence=Math.min(confidence,.58);
      if(hint&&!top.matches.length)confidence=Math.min(confidence,.80);
      const needsReview=truthy(input.needsReview);
      if(needsReview)confidence=Math.min(confidence,.5);
      return {category:top.category,flow,confidence:Math.max(.30,confidence),confirmed:!needsReview,needsReview,reason:top.matches.length?`匹配关键词：${[...new Set(top.matches)].slice(0,3).join('、')}`:'根据原账单分类推测',...(mixedLegacy?{sourceCategory:importedRaw}: {})};
    }
    return {categories,byLabel,classify,flowOf,fallback,threshold:.82,norm,recordText,mapLegacy};
  }
  window.QingZhangClassifier={create};
})();
