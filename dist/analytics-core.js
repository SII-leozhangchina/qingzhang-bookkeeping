(function(root) {
  'use strict';
  const L=root.QingZhangLedger;
  const days=(from,to)=>Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
  function chartWindow(settings={},asOf=L.today()) {
    if(!L.validDate(asOf))return {error:'当前日期无效。'};
    if(settings.mode==='custom'){
      const {from,to}=settings;
      if(!L.validDate(from)||!L.validDate(to))return {error:'请选择图表的开始和结束日期。'};
      if(from>to)return {error:'图表开始日期不能晚于结束日期。'};
      if(to>asOf)return {error:'图表结束日期不能晚于今天。'};
      return {from,to,days:days(from,to)};
    }
    const count=settings.days??15;
    if(!Number.isInteger(count)||count<1||count>3660)return {error:'显示天数需为 1 至 3660 的整数。'};
    return {from:L.dayOffset(asOf,1-count),to:asOf,days:count};
  }
  function chartFilters(filters,window) {
    return {...filters,from:window.from,to:window.to};
  }
  function period(anchor,unit='month') {
    if(!L.validDate(anchor))return null;
    if(unit==='week'){
      const start=L.dayOffset(anchor,-((new Date(anchor+'T12:00:00Z').getUTCDay()+6)%7));
      return {from:start,to:L.dayOffset(start,6)};
    }
    const [y,m]=anchor.split('-').map(Number);
    return {from:anchor.slice(0,7)+'-01',to:L.localDate(new Date(y,m,0))};
  }
  function comparisonPeriods(anchor,unit='month',asOf=L.today()) {
    const current=period(anchor,unit);
    if(!current||!L.validDate(asOf))return null;
    const previous=period(L.dayOffset(current.from,-1),unit);
    const partial=current.from<=asOf&&asOf<current.to;
    if(partial){
      current.to=asOf;
      const elapsed=days(current.from,current.to);
      previous.to=L.dayOffset(previous.from,Math.min(elapsed,days(previous.from,previous.to))-1);
    }
    return {current,previous,partial};
  }
  function groupComparison(transactions,filters,categories,periods,dimension='parent',flow='expense') {
    if(!periods)return [];
    const current=L.group(L.filter(transactions,{...filters,...periods.current},categories),dimension,flow,categories);
    const previous=L.group(L.filter(transactions,{...filters,...periods.previous},categories),dimension,flow,categories);
    const entries=new Map(previous.map(g=>[g.name,{name:g.name,previous:g.amount,previousCount:g.count,current:0,count:0}]));
    for(const g of current)entries.set(g.name,{...(entries.get(g.name)||{name:g.name,previous:0,previousCount:0}),current:g.amount,count:g.count});
    return [...entries.values()].map(g=>({...g,delta:L.sum([g.current,-g.previous]),percent:g.previous?(g.current-g.previous)/Math.abs(g.previous)*100:null}))
      .sort((a,b)=>b.current-a.current||b.previous-a.previous||a.name.localeCompare(b.name,'zh-CN'));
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
  root.QingZhangAnalyticsCore={chartWindow,chartFilters,period,comparisonPeriods,groupComparison,assetTrend};
})(typeof window==='undefined'?globalThis:window);
