(() => {
  'use strict';

  // 15 个展示分类之外，业务类型仍使用原来的稳定名称。这里不保存账本，也不改历史交易。
  const BUSINESS_CATEGORIES = [
    {label:'退款',flow:'income',parent:'其他杂项',keywords:['退款','退货']},
    {label:'银行转账',flow:'transfer',parent:'一般转账',keywords:['银行转账','银行卡转账','账户转账']},
    {label:'借入',flow:'transfer',parent:'贷款债务',keywords:['借入','借款到账']},
    {label:'垫付支出',flow:'transfer',parent:'其他杂项',keywords:['垫付','代付']},
    {label:'信用卡还款',flow:'transfer',parent:'一般转账',keywords:['信用卡还款','还信用卡']},
    {label:'借出',flow:'transfer',parent:'贷款债务',keywords:['借出','借给']},
    {label:'报销',flow:'transfer',parent:'其他杂项',keywords:['报销','费用报销']},
    {label:'存款取款',flow:'transfer',parent:'一般转账',keywords:['存款','取款','提现','充值','零钱提现']},
    {label:'还款',flow:'transfer',parent:'贷款债务',keywords:['还款','偿还借款']},
    {label:'其他转账',flow:'transfer',parent:'其他杂项',keywords:[]},
    {label:'收债',flow:'transfer',parent:'贷款债务',keywords:['收债','收回借款']},
  ];
  const byBusinessLabel = new Map(BUSINESS_CATEGORIES.map(category => [category.label,category]));

  function compatibleCategories(config, ledgerCategories, usedLabels=new Set()) {
    const legacyMap=config.legacyCategoryMap||{};
    const source=Array.isArray(ledgerCategories)?ledgerCategories:[];
    const isCurrentTaxonomy=source.length>0&&source.every(stored=>(config.categories||[]).some(category=>category.label===stored.label&&category.flow===stored.flow)&&!(config.legacyCategoryMap&&Object.prototype.hasOwnProperty.call(config.legacyCategoryMap,stored.label)));
    const result=[];
    const index=new Map();
    const add=category=>{
      if(!category||typeof category.label!=='string'||!['income','expense','transfer'].includes(category.flow))return;
      const key=`${category.flow}|${category.label}`;
      if(index.has(key))return;
      index.set(key,result.length);
      result.push({...category,keywords:[...(category.keywords||[])]});
    };
    for(const configured of config.categories||[]) {
      const stored=source.find(category=>category.label===configured.label&&category.flow===configured.flow);
      // 旧账本条目 hidden 会传播到合成视图：新分类的旧名（如 购物←衣服/饰品/…）
      // 只要全部旧条目都 hidden，合成的分类就隐藏；任一恢复则显示。
      const legacySiblings=source.filter(category=>legacyMap[category.label]===configured.label&&category.flow===configured.flow);
      const legacyHidden=legacySiblings.length>0&&legacySiblings.every(category=>category.hidden);
      // 用户在当前分类上保存的关键词和 hidden 状态优先；配置仍补齐名称等未编辑属性。
      // hidden 不删除用户规则目标。旧名 keywords 聚合仅在同名条目未自定义 keywords 时进行，
      // 用户保存过的 keywords 不被旧名关键词覆盖。
      const storedHasKeywords=stored&&Array.isArray(stored.keywords)&&stored.keywords.length>0;
      add({...configured,...(stored||{}),hidden:stored?stored.hidden:legacyHidden,keywords:storedHasKeywords?stored.keywords:[...new Set([...(configured.keywords||[]),...legacySiblings.flatMap(category=>category.keywords||[])])]});
    }
    for(const stored of source) {
      if(isCurrentTaxonomy)continue;
      const hasMapping=Object.prototype.hasOwnProperty.call(legacyMap,stored.label);
      const mapped=hasMapping?legacyMap[stored.label]:undefined;
      if(hasMapping&&mapped) {
        const target=result.find(category=>category.label===mapped&&category.flow===stored.flow);
        if(target) {
          // 旧账本的食品等分类只补充关键词，不覆盖新名称、flow 或当前显示状态。
          target.keywords=[...new Set([...(target.keywords||[]),...(stored.keywords||[])])];
          continue;
        }
      }
      if(hasMapping&&!mapped&&stored.flow!=='transfer') {
        // null = 暂缓项（聚会支出/会员订阅/租金贷款/基金定投等混合类）。
        // 分类器不能自动映射，但 UI 也不应把它们当活跃普通分类展示：
        // 无交易引用时直接不进展示视图；有交易引用时保留（历史交易需可解析）。
        const usedByTx = usedLabels.has(`${stored.flow}|${stored.label}`);
        if(!usedByTx) continue;
      }
      // 没有可靠映射的旧类、自定义类和转账类原样进入运行时视图。
      add(stored);
    }
    for(const category of BUSINESS_CATEGORIES)if(!index.has(`${category.flow}|${category.label}`))add(category);
    return result;
  }

  function categoryForResult(result, ledgerCategories, legacyMap={}) {
    const categories=Array.isArray(ledgerCategories)?ledgerCategories:[];
    if(result?.userRule)return result.category;
    if(categories.some(category=>category.label===result?.category&&category.flow===result?.flow&&!category.hidden))return result.category;
    const mapped=Object.prototype.hasOwnProperty.call(legacyMap,result?.category)?legacyMap[result.category]:undefined;
    if(mapped&&categories.some(category=>category.label===mapped&&category.flow===result?.flow))return mapped;
    return result?.category;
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

  const api={BUSINESS_CATEGORIES,byBusinessLabel,compatibleCategories,categoryForResult,automaticConfirmation,explicitConfirmation};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else (typeof window==='undefined'?globalThis:window).QingZhangClassifierRuntime=api;
})();
