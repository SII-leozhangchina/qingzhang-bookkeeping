(function(root) {
  'use strict';
  const L=root.QingZhangLedger,A=root.QingZhangAnalyticsCore;
  const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const english=()=>root.QingZhangI18n?.lang()==='en';
  const label=(zh,en)=>english()?en:zh;
  const formats = new Map();
  function money(n,c) {
    const locale=label('zh-CN','en-US'), currency=/^[A-Z]{3}$/.test(c)?c:'CNY', key=locale+currency;
    if(!formats.has(key)) formats.set(key,new Intl.NumberFormat(locale,{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2}));
    return formats.get(key).format(n);
  }
  const names={expense:'支出',income:'资金流入',net:'净流量',assets:'总资产',debt:'总负债'};
  const metricName=metric=>english()?({expense:'Expenses',income:'Money in',net:'Net flow',assets:'Assets',debt:'Liabilities'})[metric]:names[metric];
  const unitName=unit=>root.QingZhangI18n?.t('insights.unit.'+unit) || ({day:'按日',week:'按周',month:'按月',year:'按年'})[unit];
  const periodLabel=p=>p.from===p.to?p.from:p.from+' — '+p.to;
  const tooManyMessage=()=>label('此粒度超过一万个时间桶，请缩短日期范围或选择较粗粒度。','This interval exceeds 10,000 periods. Shorten the date range or choose a coarser granularity.');
  // 收支口径：income 指标是资金流入（Money in，含退款）；退款是独立 income
  // 分类「退款」，单列展示，不并入普通收入。趋势桶仍只有 income/expense 两列，
  // 展示层把 income 拆成 普通收入 + 退款，二者之和恒等于 Money in，不双记。
  const REFUND_CATEGORY='退款';
  const isRefund=row=>L.flowOf(row)==='income'&&row.category===REFUND_CATEGORY;
  function flowBreakdown(rows,from,to) {
    const map=new Map();
    for(const row of rows){
      if(!isRefund(row)||row.date<from||row.date>to)continue;
      map.set(row.date,L.sum([map.get(row.date)||0,row.amount]));
    }
    return map;
  }
  let flowRefunds=new Map();
  function trendTable(points,currency,drilldown=false,refunds=null) {
    // instanceof 跨 vm/Realm 会失效，按鸭子类型识别 Map。
    const refundAt=p=>refunds?(typeof refunds.get==='function'?refunds.get(p.from)||0:refunds[p.from]||0):0;
    const headers=[label('期间','Period'),label('资金流入','Money in'),label('普通收入','Regular income'),label('退款','Refunds'),metricName('expense'),metricName('net')];
    const body=points.map((p,i)=>{
      const period=esc(periodLabel(p));
      const cell=drilldown?`<button type="button" class="text-link" data-flow-row="${i}">${period}</button>`:period;
      const refund=refundAt(p),regular=L.sum([p.income,-refund]);
      return `<tr><td>${cell}</td><td>${money(p.income,currency)}</td><td>${money(regular,currency)}</td><td>${money(refund,currency)}</td><td>${money(p.expense,currency)}</td><td>${money(p.net,currency)}</td></tr>`;
    }).join('');
    return `<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  }
  const short=date=>date.length===10?date.slice(5).replace('-','/'):date;
  let context,flowMetric='expense',assetMetric='net',comparisonUnit='month',anchor='',rangeKey='',comparison=null;
  const chartSelections={flow:null,asset:null};
  const baseWindowKey='qingzhang-chart-window-v1';
  let windowKey=baseWindowKey;
  let windowSettings={mode:'rolling',days:15},activeWindow=null,flowSeries=null,assetPoints=[];
  function readWindow() {
    windowSettings={mode:'rolling',days:15};
    try{
      const saved=JSON.parse(localStorage.getItem(windowKey));
      if(saved&&['rolling','custom'].includes(saved.mode)&&!A.chartWindow(saved).error)windowSettings=saved;
    }catch{/* A missing or unreadable preference uses the default window. */}

  }
  readWindow();
  function saveWindow() {
    if(A.chartWindow(windowSettings).error)return;
    try{localStorage.setItem(windowKey,JSON.stringify(windowSettings));}catch{/* Chart controls still work when preference storage is unavailable. */}
  }
  function renderWindow() {
    const detail=$('#assetBalances');if(detail)detail.textContent='';
    const range=A.chartWindow(windowSettings,L.today(),english());activeWindow=range.error?null:range;
    const preset=windowSettings.mode==='custom'?'custom':windowSettings.customDays?'days':String(windowSettings.days);
    $('#chartWindowPreset').value=preset;
    $('#chartWindowDaysField').classList.toggle('hidden',preset!=='days');
    if(document.activeElement!==$('#chartWindowDays'))$('#chartWindowDays').value=windowSettings.days??15;
    $('#chartWindowFrom').max=L.today();$('#chartWindowTo').max=L.today();
    $('#chartWindowFrom').value=windowSettings.mode==='custom'?windowSettings.from||'':range.from||'';
    $('#chartWindowTo').value=windowSettings.mode==='custom'?windowSettings.to||'':range.to||'';
    $('#chartWindowError').textContent=range.error||'';
    $('#chartWindowError').classList.toggle('hidden',!range.error);
    $('#chartWindowSummary').textContent=range.error?'':`${range.from} — ${range.to} · ${label('共 '+range.days+' 天',range.days+' days')}${windowSettings.mode==='rolling'?label(' · 包含今天，每天自动更新日期',' · Through today'):''}`;
    $('#chartWindowFrom').setAttribute('aria-invalid',String(!!range.error));
    $('#chartWindowTo').setAttribute('aria-invalid',String(!!range.error));
    if(context){
      const filters=activeWindow?A.chartFilters(context.filters,activeWindow):null;
      const rows=filters?L.filter(context.state.transactions,filters,context.categories):[];
      flowSeries=filters?A.flowTrend(rows,activeWindow.from,activeWindow.to,context.unit || $('#analysisUnit').value):null;
      flowRefunds=flowSeries&&!flowSeries.error?flowBreakdown(rows,flowSeries.from,flowSeries.to):new Map();
    }
    renderFlow();renderAssets();
  }

  function flowTransactions(index) {
    const bin=flowSeries?.points[index];if(!bin)return;
    const f={...context.filters,from:bin.from,to:bin.to};
    if(flowMetric!=='net')f.flow=flowMetric;
    context.onTransactions(f);
  }
  function renderChart({kind,selector,readout,points,metric,color,style='line',average=null,onOpen}) {
    const host=$(selector),selection=$(readout),currency=context.currency;
    if(!points.length){host.innerHTML=`<div class="chart-empty">${kind==='flow' && flowSeries?.tooMany ? tooManyMessage() : activeWindow?label('当前范围暂无数据','No data in this range'):label('请先设置有效的图表日期范围','Select a valid chart date range')}</div>`;selection.textContent=label('暂无数据','No data');selection.disabled=true;chartSelections[kind]=null;return;}
    const width=Math.max(360,Math.min(680,Math.round(host.getBoundingClientRect().width))),height=260,left=64,right=20,top=18,bottom=36,plotW=width-left-right,plotH=height-top-bottom;
    const lo=points.reduce((min,p)=>Math.min(min,p[metric]),0),hi=points.reduce((max,p)=>Math.max(max,p[metric]),0);
    const pad=(hi-lo||1)*.12,min=lo<0?lo-pad:0,max=hi>0?hi+pad:lo<0?0:1;
    const x=i=>left+(i+.5)*plotW/points.length,y=v=>top+(max-v)/(max-min)*plotH,zero=y(0);
    const labels=[0,Math.floor((points.length-1)/2),points.length-1].filter((v,i,a)=>a.indexOf(v)===i);
    const compact=v=>!english()&&Math.abs(v)>=10000?(v/10000).toFixed(1)+'万':Math.abs(v)>=1000?(v/1000).toFixed(1)+'k':new Intl.NumberFormat(label('zh-CN','en-US'),{maximumFractionDigits:2}).format(v);
    const grid=Array.from({length:5},(_,i)=>{const v=max-(max-min)*i/4,py=y(v);return `<line class="chart-grid" x1="${left}" x2="${width-right}" y1="${py}" y2="${py}"/><text class="chart-axis" x="${left-10}" y="${py+4}" text-anchor="end">${esc(compact(v))}</text>`;}).join('');
    const path=points.map((p,i)=>`${x(i)},${y(p[metric])}`).join(' ');
    const shape=style==='bar'?points.map((p,i)=>{const py=y(p[metric]),barW=Math.max(.5,Math.min(24,plotW/points.length*.52));return `<rect class="chart-bar-track" x="${x(i)-barW/2}" y="${top}" width="${barW}" height="${plotH}" rx="${Math.min(4,barW/2)}"/><rect class="chart-value-bar" data-chart-bar="${i}" x="${x(i)-barW/2}" y="${Math.min(zero,py)}" width="${barW}" height="${Math.max(p[metric]===0?0:1,Math.abs(zero-py))}" rx="${Math.min(3,barW/2)}" fill="${color}"/>`;}).join(''):
      `<defs><linearGradient id="${kind}Area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".28"/><stop offset="100%" stop-color="${color}" stop-opacity=".025"/></linearGradient></defs><polygon points="${x(0)},${zero} ${path} ${x(points.length-1)},${zero}" fill="url(#${kind}Area)"/><polyline points="${path}" stroke="${color}" stroke-width="2.8" stroke-linejoin="round" fill="none"/>`;
    host.innerHTML=`<svg class="scrub-chart" viewBox="0 0 ${width} ${height}" role="slider" tabindex="0" aria-label="${label((kind==='asset'?'资产':'收支')+'图表日期，使用左右方向键选择，回车查看详情',(kind==='asset'?'Asset':'Cash flow')+' chart. Use arrow keys to select a date and Enter for details.')}" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="1"><g>${grid}</g>${shape}<line class="chart-zero" x1="${left}" x2="${width-right}" y1="${zero}" y2="${zero}"/>${average!==null?`<line class="chart-average" x1="${left}" x2="${width-right}" y1="${y(average)}" y2="${y(average)}" stroke="${color}"/>`:''}${labels.map(i=>`<text class="chart-axis" x="${x(i)}" y="${height-10}" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}">${esc(short(points[i].date))}</text>`).join('')}<line data-crosshair x1="0" x2="0" y1="${top}" y2="${height-bottom}" stroke="${color}" stroke-dasharray="4 5" opacity=".6"/><circle data-marker r="5" fill="white" stroke="${color}" stroke-width="3"/><rect x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="transparent"/></svg>`;
    const svg=host.querySelector('svg'),marker=svg.querySelector('[data-marker]'),crosshair=svg.querySelector('[data-crosshair]');
    let index=points.findIndex(p=>p.date===chartSelections[kind]);
    if(index<0)index=points.length-1;
    function select(next){
      index=Math.max(0,Math.min(points.length-1,next));const point=points[index];chartSelections[kind]=point.date;
      marker.setAttribute('cx',x(index));marker.setAttribute('cy',y(point[metric]));
      crosshair.setAttribute('x1',x(index));crosshair.setAttribute('x2',x(index));
      svg.querySelectorAll('[data-chart-bar]').forEach(el=>el.classList.toggle('is-selected',Number(el.dataset.chartBar)===index));
      const date=kind==='flow'?periodLabel(point):point.date;
      svg.setAttribute('aria-valuenow',index+1);svg.setAttribute('aria-valuetext',`${date} ${money(point[metric],currency)}`);
      selection.textContent=`${date}  ${money(point[metric],currency)}  →`;
      selection.disabled=false;selection.onclick=()=>onOpen(index);
    }
    const selectPointer=event=>{const rect=svg.getBoundingClientRect(),px=(event.clientX-rect.left)/rect.width*width;select(Math.floor((px-left)/plotW*points.length));};
    svg.addEventListener('pointerdown',event=>{svg.setPointerCapture(event.pointerId);selectPointer(event);});
    svg.addEventListener('pointermove',selectPointer);
    svg.addEventListener('click',selectPointer);
    svg.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End','Enter',' '].includes(event.key)){event.preventDefault();if(event.key==='Enter'||event.key===' ')onOpen(index);else select(event.key==='Home'?0:event.key==='End'?points.length-1:index+(event.key==='ArrowLeft'?-1:1));}});
    select(index);
  }
  function renderFlow() {
    if(!context)return;
    const points=flowSeries?.points || [];
    const allowed=context.filters.flow;
    const constrained=context.scoped && allowed && allowed!=='all';
    if(constrained && flowMetric!=='net' && flowMetric!==allowed)flowMetric=['expense','income'].includes(allowed)?allowed:'net';
    if(context.scoped)$$('[data-flow-metric]').forEach(el=>el.disabled=Boolean(constrained&&el.dataset.flowMetric!==allowed&&el.dataset.flowMetric!=='net'));
    $('#flowChartTitle').textContent=metricName(flowMetric)+label('统计图',' trend')+(flowSeries?' · '+unitName(flowSeries.unit):'');
    const average=points.length?L.sum(points.map(p=>p[flowMetric]))/points.length:0;
    $('#flowAverage').textContent=points.length?`${label('每期平均','Average per period')} ${money(average,context.currency)}`:'';
    $$('[data-flow-metric]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.flowMetric===flowMetric)));
    $('#flowSelectionHint').textContent=label('移动或拖动选日期，点金额查看交易','Select a date, then the amount to view transactions.');
    renderChart({kind:'flow',selector:'#trendChart',readout:'#flowSelection',points,metric:flowMetric,color:flowMetric==='expense'?'#c67f63':flowMetric==='income'?'#668e6d':'#7887b0',style:$('#analysisChart').value,average,onOpen:flowTransactions});
    $('#flowDataTable').innerHTML=trendTable(points,context.currency,true,flowRefunds);
  }
  function renderAssets() {
    if(!context)return;
    const {state,filters,currency}=context;
    // Asset values describe complete accounts; merchant/category/tag filters must not
    // silently turn a partial set of cash movements into an apparent account balance.
    const accounts=filters.account&&filters.account!=='all'?state.accounts.filter(a=>a.name===filters.account):state.accounts;
    const points=activeWindow?A.assetTrend(accounts,context.balanceTransactions || state.transactions,activeWindow.from,activeWindow.to,currency):[];
    assetPoints=points;
    $('#assetChartTitle').textContent=(assetMetric==='net'?label('净资产','Net worth'):metricName(assetMetric))+label('趋势图',' trend');
    $('.asset-currency').textContent=currency;
    $$('[data-asset-metric]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.assetMetric===assetMetric)));
    $('#assetChartNote').textContent=`${context.scopeName || (filters.account&&filters.account!=='all'?filters.account:label('全部账户（含归档）','All accounts (including archived)'))} · ${currency} · ${label('按每日余额计算，正余额为资产、负余额为负债。忽略分类、标签等流水筛选，余额截至今天。','Daily balances through today, across all categories and tags. Positive balances are assets and negative balances are liabilities.')}`;
    renderChart({kind:'asset',selector:'#assetTrendChart',readout:'#assetSelection',points,metric:assetMetric,color:assetMetric==='debt'?'#bd826b':'#b29a46',onOpen:i=>context.onAssets(points[i].date)});
    $('#assetDataTable').innerHTML=`<table><thead><tr><th>${label('日期','Date')}</th><th>${label('净资产','Net worth')}</th><th>${metricName('assets')}</th><th>${metricName('debt')}</th></tr></thead><tbody>`+points.map(p=>`<tr><td><button type="button" class="text-link" data-asset-date="${p.date}">${p.date}</button></td><td>${money(p.net,currency)}</td><td>${money(p.assets,currency)}</td><td>${money(p.debt,currency)}</td></tr>`).join('')+'</tbody></table>';
  }
  function openComparison(index,previous=false) {
    const group=comparison?.groups[index];if(!group)return;
    const {dimension,flow,filters}=context,f={...filters,...comparison.periods[previous?'previous':'current'],flow};
    // 分类单层化：compareFlows 已把旧 'parent' 维度退化为具体分类聚合，
    // 下钻一律产 category 过滤键（flow|具体分类名），不再产 parent 层级键。
    if(dimension==='parent'||dimension==='category'||dimension==null)f.category=`${flow}|${group.name}`;
    else if(dimension==='tags')f.tag=group.name==='无标签'?'__untagged__':group.name;
    else if(dimension==='merchant')f.clauses=[...(f.clauses||[]),{field:'merchant',op:'eq',value:group.name}];
    else f[dimension]=group.name;
    context.onTransactions(f);
  }
  function renderComparison() {
    if(!context)return;
    const {state,filters,categories,dimension,flow,currency}=context;
    const periods=A.comparisonPeriods(anchor,comparisonUnit);
    const groups=A.groupComparison(state.transactions,filters,categories,periods,dimension,flow);
    const total=periods?L.summary(L.filter(state.transactions,{...filters,...periods.current},categories))[flow]:0;
    comparison={unit:comparisonUnit,periods,groups};
    const currentLabel=comparisonUnit==='week'?'所选周':'所选月',previousLabel=comparisonUnit==='week'?'前一周':'前一个月';
    $('#comparisonAnchorLabel').textContent=comparisonUnit==='week'?'选择要对比的周':'选择要对比的月份';
    $('#comparisonAnchor').setAttribute('aria-label',comparisonUnit==='week'?'选择日期，对比所在周与前一周':'选择日期，对比所在月份与上个月');
    $('#comparisonAnchor').value=anchor;$('#comparisonAnchor').max=L.today();
    $$('[data-comparison-unit]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.comparisonUnit===comparisonUnit)));
    $('#comparisonNext').disabled=!periods||A.period(L.dayOffset(A.period(anchor,comparisonUnit).to,1),comparisonUnit).from>L.today();
    $('#categoryComparisonRange').textContent=periods?`${currentLabel} ${periods.current.from} — ${periods.current.to} ｜ ${previousLabel} ${periods.previous.from} — ${periods.previous.to}${periods.partial?' · 当前周期未结束，按相同进度比较':''}`:'请选择有效日期';
    $('#dimensionNote').textContent=`${groups.length} 项 · ${names[flow]}${dimension==='tags'?' · 多标签分别计入':''}${flow==='income'?' · '+label('退款单列，不计入普通收入','Refunds listed separately, excluded from regular income'):''}`;
    $('#categoryDetails').innerHTML=groups.length?window.QingZhangProductUI.comparisonTable(groups,comparisonUnit,currency,total):`<div class="empty">${currentLabel}和${previousLabel}都没有符合条件的收支记录。</div>`;
  }
  function renderCharts(next) {
    const key=next.userId ? baseWindowKey+':'+next.userId : baseWindowKey;
    if(windowKey!==key){windowKey=key;readWindow();chartSelections.flow=null;chartSelections.asset=null;}
    context=next;
    renderWindow();
  }
  function render(next) {
    context=next;
    const key=JSON.stringify([next.filters.from,next.filters.to]);
    if(key!==rangeKey||!anchor){anchor=next.filters.to&&L.validDate(next.filters.to)?next.filters.to:L.today();if(anchor>L.today())anchor=L.today();rangeKey=key;}
    renderWindow();renderComparison();
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button)return;
    const d=button.dataset;
    if(d.flowMetric){flowMetric=d.flowMetric;renderFlow();}
    if(d.assetMetric){assetMetric=d.assetMetric;renderAssets();}
    if(d.comparisonUnit){comparisonUnit=d.comparisonUnit;renderComparison();}
    if('compareRow'in d)openComparison(Number(d.compareRow),d.comparePrevious==='true');
    if('flowRow'in d)flowTransactions(Number(d.flowRow));
    if(d.assetDate)context?.onAssets(d.assetDate);
    if(button.id==='chartWindowReset'){windowSettings={mode:'rolling',days:15};saveWindow();renderWindow();}
    if(button.id==='comparisonPrev'||button.id==='comparisonNext'){
      const p=A.period(anchor,comparisonUnit);if(p){anchor=L.dayOffset(button.id==='comparisonPrev'?p.from:p.to,button.id==='comparisonPrev'?-1:1);renderComparison();}
    }
  });
  document.addEventListener('change',event=>{
    if(event.target.id==='comparisonAnchor'){const date=event.target.value;anchor=L.validDate(date)&&date<=L.today()?date:L.today();renderComparison();}
    const id=event.target.id;
    if(id==='chartWindowPreset'){
      const value=event.target.value;
      windowSettings=value==='custom'?{mode:'custom',from:activeWindow?.from||L.dayOffset(L.today(),-14),to:activeWindow?.to||L.today()}:value==='days'?{mode:'rolling',days:windowSettings.days||15,customDays:true}:{mode:'rolling',days:Number(value)};
    }else if(id==='chartWindowDays')windowSettings={mode:'rolling',days:Number(event.target.value),customDays:true};
    else if(id==='chartWindowFrom'||id==='chartWindowTo')windowSettings={mode:'custom',from:$('#chartWindowFrom').value,to:$('#chartWindowTo').value};
    else return;
    saveWindow();renderWindow();
  });
  document.addEventListener('input',event=>{
    if(event.target.id!=='chartWindowDays')return;
    windowSettings={mode:'rolling',days:Number(event.target.value),customDays:true};
    saveWindow();renderWindow();
  });
  let resizeTimer;
  root.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(context && $('#trendChart')?.getClientRects().length){renderFlow();renderAssets();}},120);});
  // 导出与 trendTable 同一拆列口径：每桶 [期间开始, 期间结束, 资金流入,
  // 普通收入, 退款, 支出, 净流量]（金额元，币种由调用方补列）。普通收入 =
  // Money in − 退款，不双记；未传 refunds 时退款列为 0（三列旧调用兼容）。
  const trendColumnsLabel=()=>[label('期间开始','Period start'),label('期间结束','Period end'),label('资金流入','Money in'),label('普通收入','Regular income'),label('退款','Refunds'),label('支出','Expenses'),label('净流量','Net flow')];
  function trendColumns(points,refunds=null) {
    const refundAt=p=>refunds?(typeof refunds.get==='function'?refunds.get(p.from)||0:refunds[p.from]||0):0;
    return points.map(p=>{const refund=refundAt(p);return [p.from,p.to,p.income,L.sum([p.income,-refund]),refund,p.expense,p.net];});
  }
  root.QingZhangAnalytics={render,renderCharts,clearCharts:()=>{context=null;activeWindow=null;flowSeries=null;assetPoints=[];flowRefunds=new Map();},getComparison:()=>comparison,trendTable,trendColumns,trendColumnsLabel,tooManyMessage,getChartData:()=>({window:activeWindow,unit:flowSeries?.unit,tooMany:flowSeries?.tooMany,trend:flowSeries?.points || [],refunds:flowRefunds,trendColumns:trendColumns(flowSeries?.points || [],flowRefunds),assets:assetPoints})};
})(window);
