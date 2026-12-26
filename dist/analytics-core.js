(function(root) {
  'use strict';
  const L=root.QingZhangLedger;
  const days=(from,to)=>Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
  function chartWindow(settings={},asOf=L.today(),english=false) {
    if(!L.validDate(asOf))return {error:english?'Invalid current date.':'当前日期无效。'};
    if(settings.mode==='custom'){
      const {from,to}=settings;
      if(!L.validDate(from)||!L.validDate(to))return {error:english?'Select the start and end dates.':'请选择图表的开始和结束日期。'};
      if(from>to)return {error:english?'The start date must be on or before the end date.':'图表开始日期不能晚于结束日期。'};
      if(to>asOf)return {error:english?'The end date must be on or before today.':'图表结束日期不能晚于今天。'};
      return {from,to,days:days(from,to)};
    }
    const count=settings.days??15;
    if(!Number.isInteger(count)||count<1||count>3660)return {error:english?'Enter a whole number between 1 and 3660.':'显示天数需为 1 至 3660 的整数。'};
    return {from:L.dayOffset(asOf,1-count),to:asOf,days:count};
  }
  function chartFilters(filters,window) {
    return {...filters,from:window.from,to:window.to};
  }
  // Both Insights views use calendar buckets. The rows already carry the view's
  // account, currency and transaction filters. Open ends follow those rows.
  function flowTrend(rows, from, to, requestedUnit='auto') {
    const series = { from, to, unit:requestedUnit, points:[] };
    if ((from && !L.validDate(from)) || (to && !L.validDate(to))) return series;
    if (!from || !to) {
      for (const row of rows) {
        if ((from && row.date < from) || (to && row.date > to) || !L.validDate(row.date)) continue;
        if (!from && (!series.from || row.date < series.from)) series.from = row.date;
        if (!to && (!series.to || row.date > series.to)) series.to = row.date;
      }
      series.from ||= series.to;
      series.to ||= series.from;
    }
    if (!series.from || !series.to || series.from > series.to) return series;
    const span = days(series.from, series.to);
    const unit = ['day','week','month','year'].includes(requestedUnit) ? requestedUnit
      : span <= 31 ? 'day' : span <= 180 ? 'week' : span <= 1096 ? 'month' : 'year';
    series.unit = unit;
    const dayMs = 86400000, start = Date.parse(series.from), end = Date.parse(series.to);
    const cursor = new Date(start);
    if (unit === 'week') cursor.setUTCDate(cursor.getUTCDate() - (cursor.getUTCDay()+6)%7);
    if (unit === 'month' || unit === 'year') cursor.setUTCDate(1);
    if (unit === 'year') cursor.setUTCMonth(0);
    const iso = ms => new Date(ms).toISOString().slice(0,10);
    const key = date => unit === 'year' ? date.slice(0,4) : unit === 'month' ? date.slice(0,7)
      : unit === 'week' ? iso(Math.max(start, Date.parse(date) - ((new Date(date).getUTCDay()+6)%7)*dayMs)) : date;
    const buckets = new Map();
    while (cursor.getTime() <= end) {
      // Keep manual daily views usable even for a multi-year ledger. Extremely
      // large tables require an explicit coarser choice, never a silent switch.
      if (buckets.size >= 10000) return {...series, tooMany:true};
      const first = iso(Math.max(start, cursor.getTime()));
      if (unit === 'year') cursor.setUTCFullYear(cursor.getUTCFullYear()+1);
      else if (unit === 'month') cursor.setUTCMonth(cursor.getUTCMonth()+1);
      else cursor.setUTCDate(cursor.getUTCDate() + (unit === 'week' ? 7 : 1));
      const date = key(first);
      buckets.set(date, {date, from:first, to:iso(Math.min(end, cursor.getTime()-dayMs)), income:0, expense:0});
    }
    for (const row of rows) {
      if (row.date < series.from || row.date > series.to) continue;
      const bucket = buckets.get(key(row.date)), flow = L.flowOf(row);
      if (flow === 'income') bucket.income += L.cents(row.amount);
      if (flow === 'expense') bucket.expense -= L.cents(row.amount);
    }
    series.points = Array.from(buckets.values(), p => ({
      ...p, income:p.income/100, expense:p.expense/100, net:(p.income-p.expense)/100
    }));
    return series;
  }
  function period(anchor,unit='month') {
    if(!L.validDate(anchor))return null;
    if(unit==='week'){
      const start=L.dayOffset(anchor,-((new Date(anchor+'T12:00:00Z').getUTCDay()+6)%7));
      return L.validDate(start)?{from:start,to:L.dayOffset(start,6)}:null;
    }
    if(unit==='year')return {from:anchor.slice(0,4)+'-01-01',to:anchor.slice(0,4)+'-12-31'};
    const end=new Date(anchor+'T12:00:00Z');
    end.setUTCMonth(end.getUTCMonth()+1,0);
    return {from:anchor.slice(0,7)+'-01',to:end.toISOString().slice(0,10)};
  }
  function selectedComparisonPeriods(preset,from,to) {
    if(preset==='all'||!L.validDate(from)||!L.validDate(to)||from>to)return null;
    const current={from,to};
    if(preset==='custom'||preset==='30days'){
      const previous=L.previousRange(from,to);
      return L.validDate(previous.from)&&L.validDate(previous.to)?{current,previous,partial:false}:null;
    }
    const unit=preset==='lastMonth'?'month':preset;
    if(!['week','month','year'].includes(unit))return null;
    const whole=period(from,unit);
    if(!whole||from!==whole.from||to>whole.to)return null;
    const previous=period(L.dayOffset(from,-1),unit);
    if(!previous)return null;
    const partial=to<whole.to;
    if(partial&&unit==='year'){
      // Match the same month and day even after February in a leap year.
      const anniversary=previous.from.slice(0,4)+to.slice(4);
      previous.to=L.validDate(anniversary)?anniversary:previous.from.slice(0,4)+'-02-28';
    }else if(partial){
      const length=Math.min(days(from,to),days(previous.from,previous.to));
      previous.to=L.dayOffset(previous.from,length-1);
    }
    return {current,previous,partial};
  }
  function comparisonPeriods(anchor,unit='month',asOf=L.today()) {
    const current=period(anchor,unit);
    if(!current||!L.validDate(asOf))return null;
    const to=current.from<=asOf&&asOf<current.to?asOf:current.to;
    return selectedComparisonPeriods(unit,current.from,to);
  }
  // 分类维度单层化：分组即具体分类（原二级名）。旧调用方传入 'parent'（或未传
  // dimension）时一律退化为按具体分类聚合：忽略旧父级、同父级的不同分类不合并，
  // 不报错。其他维度（tags/merchant/account/source…）语义不变。
  const comparisonDimension=dimension=>dimension==null||dimension==='parent'?'category':dimension;
  function compareFlows(transactions,filters,categories,periods,dimension='category',flow='expense') {
    if(!periods)return null;
    dimension=comparisonDimension(dimension);
    const flowRows=range=>L.filter(transactions,{...filters,...range},categories).filter(row=>L.flowOf(row)===flow);
    const rows={current:flowRows(periods.current),previous:flowRows(periods.previous)};
    const current=L.group(rows.current,dimension,flow,categories);
    const previous=L.group(rows.previous,dimension,flow,categories);
    const entries=new Map(previous.map(g=>[g.name,{name:g.name,previous:g.amount,previousCount:g.count,current:0,count:0}]));
    for(const g of current)entries.set(g.name,{...(entries.get(g.name)||{name:g.name,previous:0,previousCount:0}),current:g.amount,count:g.count});
    const groups=[...entries.values()].map(g=>{
      const delta=L.sum([g.current,-g.previous]);
      return {...g,delta,percent:g.previous?delta/Math.abs(g.previous)*100:null};
    })
      .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||b.current-a.current||a.name.localeCompare(b.name,'zh-CN'));
    // A tagged transaction may be present in several groups. Count each source row once here.
    const total=list=>L.sum(list.map(t=>flow==='expense'?-t.amount:t.amount));
    const totals={current:total(rows.current),previous:total(rows.previous)};
    totals.delta=L.sum([totals.current,-totals.previous]);
    return {periods,groups,totals,rows};
  }
  function groupComparison(transactions,filters,categories,periods,dimension='category',flow='expense') {
    const result=compareFlows(transactions,filters,categories,periods,dimension,flow);
    return result?result.groups.sort((a,b)=>b.current-a.current||b.previous-a.previous||a.name.localeCompare(b.name,'zh-CN')):[];
  }
  // Replay changes once, then snapshot each date. Match the account page's balance rules,
  // including undated openings, archived accounts and both sides of currency transfers.
  function assetTrend(accounts,transactions,from,to,currency,asOf=L.today()) {
    if(!L.validDate(from)||!L.validDate(to)||from>to||from>asOf)return [];
    const end=to<asOf?to:asOf;
    const selected=accounts.filter(a=>a.currency===currency);
    if(!selected.length)return [];
    const values=L.balances(selected,transactions,L.dayOffset(from,-1)).map(a=>L.cents(a.balance));
    const events=new Map();
    function add(date,index,amountCents){
      if(index===undefined||date<from||date>end)return;
      if(!events.has(date))events.set(date,[]);
      events.get(date).push([index,amountCents]);
    }
    selected.forEach((a,i)=>{if(a.openingDate)add(a.openingDate,i,L.cents(a.openingBalance));});
    for(const event of L.balanceEvents(selected,transactions))add(event.date,event.index,event.cents);
    const result=[];
    for(let date=from;date<=end;date=L.dayOffset(date,1)){
      for(const [i,amount]of events.get(date)||[])values[i]+=amount;
      const assets=values.reduce((n,v)=>n+Math.max(0,v),0),debt=values.reduce((n,v)=>n+Math.max(0,-v),0);
      result.push({date,assets:assets/100,debt:debt/100,net:(assets-debt)/100});
    }
    return result;
  }
  root.QingZhangAnalyticsCore={chartWindow,chartFilters,flowTrend,period,comparisonPeriods,selectedComparisonPeriods,compareFlows,groupComparison,assetTrend};
})(typeof window==='undefined'?globalThis:window);
