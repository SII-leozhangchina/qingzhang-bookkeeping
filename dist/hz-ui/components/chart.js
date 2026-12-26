// =========================================================
// components/chart.js — 图表渲染原语（hz-ui-app.js:651-901 整块迁入）
//
// 迁移内容（逐字，含 Catmull-Rom 平滑、单序列视图、tooltip 交互）：
//  - HOME_VIEW_META / renderTrendSvg / bindHomeFlowChart。
//
// 测试钉死（tests/coffer-local.test.mjs:790-940 的 chartRenderer）：
//  - 切片起点 `js.indexOf('const HOME_VIEW_META')`、
//    终点 `js.indexOf('\n// =========================================================\n// 0. Home', js.indexOf('function renderTrendSvg('))`
//    —— 切片边界注释 `// 0. Home` 由本文件尾部的同形注释保留：
//    页面装配顺序（readAppSource 按 app → components → pages 拼接）保证
//    components/chart.js 尾注释之后紧跟 pages/home/index.js 的
//    `// 0. Home`（其文件头注释同形），切片终点落位语义与旧闭包一致。
//  - 本块外部依赖：t/T/esc/homeUnitText/window.QingZhangCofferLocal——
//    全部在本文件内以闭包可见面的转发实现（T/t 经 window.QingZhangI18n；
//    homeUnitText 为 hz-ui-app.js:987 同形函数）。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang*。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const homeUnitText = unit => unit === 'day' ? t('home.flow.unit.day') : unit === 'week' ? t('home.flow.unit.week') : t('home.flow.unit.month');

export const HOME_VIEW_META = {
  'money-in': { key:'income', labelKey:'home.view.moneyin', color:'var(--chart-1)', gradient:'qz-home-in-area', marker:'income' },
  'money-out': { key:'expense', labelKey:'home.view.moneyout', color:'var(--chart-2)', gradient:'qz-home-out-area', marker:'expense' },
  'balance': { key:'net', labelKey:'home.view.balance', color:'var(--chart-1)', gradient:'qz-home-balance-area', marker:'balance' },
};
export function renderTrendSvg(points, { height = 200, metric = 'net', showExpense = true, unit = 'month', homeFlow = false, currency = 'CNY', view = '', linear = false, ariaLabel = '', split = false } = {}) {
  // insights 主趋势：上下两张独立缩放的平滑曲线图（收入在上、支出在下）。
  // 仅 split:true 走新双图；home/overview 的既有调用（含默认叠图）行为不变。
  if (split && !homeFlow) return renderTrendSplitSvg(points, { unit, currency, ariaLabel });
  if ((!points?.length || (points.length === 1 && !linear)) && !homeFlow) {
    return points && points.length === 1
      ? `<p class="small hz-muted">${t('home.flow.onlyone', {unit: homeUnitText(unit), date: esc(points[0].date)})}</p>`
      : `<p class="small hz-muted">${t('insights.trend.empty')}</p>`;
  }
  if (homeFlow && (!Array.isArray(points) || !points.length)) return `<p class="small hz-muted">${t('chart.empty.range')}</p>`;
  const W = 600, H = 160;
  const C = window.QingZhangCofferLocal;
  const singleView = homeFlow && HOME_VIEW_META[view] ? view : '';
  // balance 视图：屏幕上的折线/面积/轴刻度统一用累计净额（与悬停 marker 同一口径）。
  // L.trend 每桶自带 net=该桶 income-expense（ledger-core summary），不是累计值，
  // 这里先经 homeBalanceSeries 从范围第一桶起累加；对已累计的输入幂等（累计一次后再累计会变，
  // 但 renderHome/bindHomeFlowChart 只会传原始 trend 桶，bindHomeFlowChart 内部同样转换保持一致）。
  const seriesPoints = singleView === 'balance' ? C.homeBalanceSeries(points) : points;
  const points_ = seriesPoints;
  const values = points_.flatMap(p => showExpense ? [p.income, p.expense] : [p.income]);
  const lo = 0, hi = Math.max(1, ...values);
  const x = i => points_.length === 1 ? W / 2 : (i/(points_.length-1))*W;
  const y = v => H - (v/hi)*(H-8) - 4;
  const geometry = C.homeTrendGeometry(points_, { independent:homeFlow, showExpense, width:W, height:H, series:singleView });
  const yKey = singleView ? 'seriesY' : null;
  const pts = key => points_.map((p, i) => ({ x:geometry.x(i), y: singleView ? geometry.seriesY[i] : geometry[`${key}Y`][i] }));
  // 平滑曲线：Catmull-Rom 转 cubic Bezier（张力 .8，与 d3.curveCatmullRom 对齐），
  // 端点保留原始数据点（marker/十字线仍锚在桶上），拐点视觉圆滑但不过冲数据。
  const smoothPath = key => {
    const nodes = pts(key), commands = [`M${nodes[0].x.toFixed(1)},${nodes[0].y.toFixed(1)}`];
    for (let i = 0; i < nodes.length - 1; i++) {
      const p0 = nodes[i - 1] || nodes[i], p1 = nodes[i], p2 = nodes[i + 1], p3 = nodes[i + 2] || nodes[i + 1];
      const c1x = p1.x + (p2.x - p0.x) / 6 * .8, c1y = p1.y + (p2.y - p0.y) / 6 * .8;
      const c2x = p2.x - (p3.x - p1.x) / 6 * .8, c2y = p2.y - (p3.y - p1.y) / 6 * .8;
      commands.push(`C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`);
    }
    return commands.join(' ');
  };
  const pathOf = key => linear
    ? points_.map((_, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${geometry[`${key}Y`][i].toFixed(1)}`).join(' ')
    : smoothPath(key);
  const expensePath = pathOf('expense');
  // 平滑面积填充：d 沿曲线到末端，再下到零线回起点闭合；polygon 无法表达贝塞尔，改用 path。
  // 单序列视图：面积沿曲线闭合到该视图自己的零线（balance 零线在带中央）。
  const seriesMeta = singleView ? HOME_VIEW_META[singleView] : null;
  const seriesLabel = singleView ? t(seriesMeta.labelKey) : '';
  const areaBaseline = singleView ? geometry.zeroY : geometry.zeroY;
  const seriesAreaPath = singleView
    ? `${pathOf(seriesMeta.key)} L${geometry.x(points_.length-1).toFixed(1)},${areaBaseline} L0,${areaBaseline} Z`
    : null;
  const incomeAreaPath = homeFlow
    ? `${pathOf('income')} L${geometry.x(points.length-1).toFixed(1)},${geometry.zeroY} L0,${geometry.zeroY} Z`
    : `${pathOf('income')} L${W},${H} L0,${H} Z`;
  const gridLines = [0, .25, .5, .75, 1].map(f => `M0 ${(H - f*(H-8) - 4).toFixed(1)}H${W}`).join('');
  const compact = v => v >= 10000 ? (v/10000).toFixed(1)+(T().lang() === 'en' ? 'w' : '万') : v >= 1000 ? (v/1000).toFixed(1)+'k' : String(Math.round(v));
  // 单序列轴刻度：与 homeTrendGeometry 的 seriesY 同一映射。
  // balance：带符号（顶=+bound、中=0、底=-bound）；money-in/out：非负序列仍可能含 0 值桶，
  // 刻度取 [max, mid(max/2), 0]，其中 0 与序列零桶同高（映射后为带中央），不显示无意义的负刻度。
  // 全零序列（seriesMax=0）半刻度 0.5 会四舍五入成与顶刻度相同的 '1'：此时只画顶/零两档，避免重复文字。
  const seriesAxis = singleView ? (() => {
    const bound = geometry.seriesBound;
    const yOf = v => geometry.zeroY - v / (2 * bound) * (H - 8);
    // seriesMax=0（全零序列）时 top 退化为 bound：此时不画半刻度（0.5 四舍五入会与顶刻度同文案），只画顶/零两档。
    const hasData = geometry.seriesMax > 0;
    const top = hasData ? geometry.seriesMax : bound;
    let ticks;
    if (singleView === 'balance') ticks = [[bound, yOf(bound)], [0, yOf(0)], [-bound, yOf(-bound)]];
    else if (hasData) ticks = [[top, yOf(top)], [top / 2, yOf(top / 2)], [0, yOf(0)]];
    else ticks = [[top, yOf(top)], [0, yOf(0)]];
    return `<g aria-hidden="true">${ticks.map(([v, yy]) => `<text x="0" y="${(yy + 4).toFixed(1)}" class="qz-chartaxis" fill="${seriesMeta.color}">${esc(compact(v))}</text>`).join('')}<text x="100%" y="${H}" text-anchor="end" class="qz-chartaxis" fill="${seriesMeta.color}">${esc(seriesLabel)}</text></g>`;
  })() : null;
  const axis = homeFlow
    ? (singleView ? seriesAxis : `<g aria-hidden="true">${[1,.5].map(f => `<text x="0" y="${(H-f*(H-8)-4+(f===1?4:-4)).toFixed(1)}" class="qz-chartaxis${f===.5?' qz-home-axis-mid':''}" fill="var(--inflow)">In ${esc(compact(geometry.incomeMax*f))} · left</text>`).join('')}${[1,.5].map(f => `<text x="${W}" y="${(H-f*(H-8)-4+(f===1?4:-4)).toFixed(1)}" text-anchor="end" class="qz-chartaxis${f===.5?' qz-home-axis-mid':''}" fill="var(--chart-2)">Out ${esc(compact(geometry.expenseMax*f))} · right</text>`).join('')}<text x="0" y="${H}" class="qz-chartaxis">0</text></g>`)
    : [hi, hi/2, 0].map(v => `<text x="0" y="${(y(v)+4).toFixed(1)}" class="qz-chartaxis">${esc(compact(v))}</text>`).join('');
  const labelIndices = points.length <= 8 ? points.map((_,i)=>i) : [0, Math.floor((points.length-1)/2), points.length-1];
  const dateLabel = p => linear ? p.date : p.date.slice(2).replace('-','/');
  const labels = homeFlow
    ? labelIndices.map(i => {
      const position = geometry.x(i);
      const x = singleView ? `${position / W * 100}%` : position.toFixed(1);
      const anchor = i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle';
      const minor = singleView && i > 0 && i < points.length - 1 && i !== Math.floor((points.length - 1) / 2);
      return `<text x="${x}" y="${H+22}" text-anchor="${anchor}" class="qz-chartaxis${minor ? ' qz-home-date-minor' : ''}">${esc(points[i].date.slice(2).replace('-','/'))}</text>`;
    }).join('')
    : labelIndices.map(i => `<text x="${x(i).toFixed(1)}" y="${H+14}" text-anchor="${points.length===1?'middle':i===0?'start':i===points.length-1?'end':'middle'}" class="qz-chartaxis">${esc(dateLabel(points[i]))}</text>`).join('');
  const expenseLine = showExpense && !singleView ? `<path ${homeFlow?'data-home-expense ':''}d="${expensePath}" style="fill:none;stroke:var(--chart-2);stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>` : '';
  const incomeLine = !singleView ? `<path ${homeFlow?'data-home-income ':''}d="${pathOf('income')}" style="fill:none;stroke:var(--chart-1);stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>` : '';
  // 单序列视图输出：单线 + 单渐变面积 + 单 marker + 单 tooltip 字段 + 单 legend + 单轴。
  const singleMarkers = linear && points.length === 1 ? ['income', ...(showExpense?['expense']:[])].map((key,i) =>
    `<circle cx="${x(0)}" cy="${geometry[key+'Y'][0]}" r="${i?3:5}" fill="var(--chart-${i+1})"></circle>`).join('') : '';
  if (!homeFlow) return `<div class="qz-chart" style="min-height:${height+40}px"><svg class="qz-chartsvg" viewBox="0 0 ${W} ${H+18}" preserveAspectRatio="none" role="img" aria-label="${esc(ariaLabel || t('insights.trend.note', {n: points.length, unit: homeUnitText(unit)}))}"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><defs><linearGradient id="qz-in-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-1);stop-opacity:.24"></stop><stop offset="1" style="stop-color:var(--chart-1);stop-opacity:0"></stop></linearGradient></defs>${points.length>1?`<path d="${incomeAreaPath}" fill="url(#qz-in-area)"></path>`:''}${incomeLine}${expenseLine}${singleMarkers}${axis}${labels}</svg><div class="hz-legend" style="margin-top:8px"><span><i style="background:var(--chart-1)"></i>${t('home.flow.legend.in')}</span>${showExpense?`<span><i style="background:var(--chart-2)"></i>${t('home.flow.legend.out')}</span>`:''}</div></div>`;
  if (singleView) {
    const seriesLine = `<path ${homeFlow?`data-home-series `:''}d="${pathOf(seriesMeta.key)}" style="fill:none;stroke:${seriesMeta.color};stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>`;
    const seriesArea = `<path d="${seriesAreaPath}" fill="url(#${seriesMeta.gradient})"></path>`;
    const seriesDefs = `<defs><linearGradient id="${seriesMeta.gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${seriesMeta.color};stop-opacity:.24"></stop><stop offset="1" style="stop-color:${seriesMeta.color};stop-opacity:0"></stop></linearGradient></defs>`;
    const interaction = `<g data-home-selection hidden><line data-home-crosshair x1="0" x2="0" y1="0" y2="${H}" class="qz-home-crosshair" vector-effect="non-scaling-stroke"></line><circle data-home-series-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--${seriesMeta.marker}"></circle></g>`;
    const ariaIntro = {
      'money-in': t('home.flow.moneyin.aria'),
      'money-out': t('home.flow.moneyout.aria'),
      'balance': t('home.flow.balance.aria'),
    }[singleView];
    const noteText = t(singleView === 'balance' ? 'home.flow.balance.help' : 'home.flow.read.help');
    // Only the plot scales horizontally. Axis text uses the outer SVG's CSS pixel coordinates.
    return `<div class="qz-chart qz-home-flow" style="min-height:${height+58}px"><svg class="qz-chartsvg qz-home-flow-chart" role="slider" tabindex="0" aria-label="${esc(ariaIntro)}" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${points.length}" aria-describedby="homeFlowChartHelp">
      <svg width="100%" height="100%" viewBox="0 0 ${W} ${H+26}" preserveAspectRatio="none" overflow="visible" aria-hidden="true"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><path data-home-zero d="M0 ${geometry.zeroY.toFixed(1)}H${W}" class="qz-home-zero" vector-effect="non-scaling-stroke"></path>${seriesDefs}${seriesArea}${seriesLine}${points.length===1?`<circle data-home-series-point cx="0" cy="${geometry.seriesY[0].toFixed(1)}" r="4" fill="${seriesMeta.color}"></circle>`:''}${interaction}</svg>
      ${axis}${labels}
    </svg><div class="qz-home-tooltip" data-home-tooltip role="status" aria-live="polite" aria-atomic="true" aria-hidden="true" hidden><strong data-home-tooltip-date></strong><span data-home-tooltip-series></span></div><span class="hz-visually-hidden" data-home-readout role="status" aria-live="polite" aria-atomic="true"></span><p class="small hz-muted qz-home-chart-note" id="homeFlowChartHelp">${noteText}</p><div class="hz-legend qz-home-legend"><span><i style="background:${seriesMeta.color}"></i>${esc(seriesLabel)}</span></div></div>`;
  }
  const interaction = `<g data-home-selection hidden><line data-home-crosshair x1="0" x2="0" y1="0" y2="${H}" class="qz-home-crosshair" vector-effect="non-scaling-stroke"></line><circle data-home-income-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--income"></circle><circle data-home-expense-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--expense"></circle></g>`;
  return `<div class="qz-chart qz-home-flow" style="min-height:${height+58}px"><svg class="qz-chartsvg qz-home-flow-chart" viewBox="0 0 ${W} ${H+26}" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="${esc(t('home.flow.dual.aria'))}" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${points.length}" aria-describedby="homeFlowChartHelp"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><path data-home-zero d="M0 ${geometry.zeroY}H${W}" class="qz-home-zero" vector-effect="non-scaling-stroke"></path><defs><linearGradient id="qz-home-in-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-1);stop-opacity:.24"></stop><stop offset="1" style="stop-color:var(--chart-1);stop-opacity:0"></stop></linearGradient></defs><path d="${incomeAreaPath}" fill="url(#qz-home-in-area)"></path>${incomeLine}${expenseLine}${points.length===1?`<circle data-home-income-point cx="0" cy="${geometry.incomeY[0]}" r="4" fill="var(--chart-1)"></circle><circle data-home-expense-point cx="0" cy="${geometry.expenseY[0]}" r="4" fill="var(--chart-2)"></circle>`:''}${axis}${labels}${interaction}</svg><div class="qz-home-tooltip" data-home-tooltip role="status" aria-live="polite" aria-atomic="true" aria-hidden="true" hidden><strong data-home-tooltip-date></strong><span data-home-tooltip-income></span><span data-home-tooltip-expense></span></div><span class="hz-visually-hidden" data-home-readout role="status" aria-live="polite" aria-atomic="true"></span><p class="small hz-muted qz-home-chart-note" id="homeFlowChartHelp">Each series uses its own Y axis. Move over the chart, or Tab then use ←/→, for exact amounts.</p><div class="hz-legend qz-home-legend"><span><i style="background:var(--chart-1)"></i>${t('home.flow.legend.in')} (left)</span><span><i style="background:var(--chart-2)"></i>${t('home.flow.legend.out')} (right)</span></div></div>`;
}

// 每次 Home 重绘后在真实新 SVG 上绑定；无 SVG 查询能力的轻量冒烟 DOM 安全跳过。
// view：'' / 'both'（双轴，默认）或 'money-in'/'money-out'/'balance'（单序列）。
// 单序列节点（data-home-series-marker、data-home-tooltip-series）为可选：旧 mock/双轴 DOM 缺失时退回双轴绑定。
export function bindHomeFlowChart(host, points, currency, view = '') {
  const C = window.QingZhangCofferLocal;
  const svg = host?.querySelector?.('.qz-home-flow-chart');
  if (!svg || !points.length) return;
  const singleView = ['money-in', 'money-out', 'balance'].includes(view) ? view : '';
  const chartPoints = singleView === 'balance' ? C.homeBalanceSeries(points) : points;
  const tooltip = host.querySelector('[data-home-tooltip]');
  const readoutNode = host.querySelector('[data-home-readout]');
  const tooltipDate = host.querySelector('[data-home-tooltip-date]');
  const tooltipIncome = host.querySelector('[data-home-tooltip-income]'), tooltipExpense = host.querySelector('[data-home-tooltip-expense]');
  const tooltipSeries = host.querySelector('[data-home-tooltip-series]');
  const selection = svg.querySelector('[data-home-selection]');
  const incomeMarker = svg.querySelector('[data-home-income-marker]'), expenseMarker = svg.querySelector('[data-home-expense-marker]');
  const seriesMarker = svg.querySelector('[data-home-series-marker]');
  const crosshair = svg.querySelector('[data-home-crosshair]');
  if (!tooltip || !readoutNode || !tooltipDate || !selection || !crosshair) return;
  const seriesLabel = singleView ? t(HOME_VIEW_META[singleView].labelKey) : '';
  if (singleView) {
    if (!tooltipSeries || !seriesMarker) return;
    bindSeries();
    return;
  }
  if (!tooltipIncome || !tooltipExpense || !incomeMarker || !expenseMarker) return;
  function bindSeries() {
    const geometry = C.homeTrendGeometry(chartPoints, { independent:true, series:singleView });
    let index = chartPoints.length - 1;
    function select(next, pointer = null) {
      if (!Number.isInteger(next) || next < 0 || next >= chartPoints.length) return;
      const readout = C.homeTrendReadout(chartPoints[next], currency, singleView);
      if (!readout) { clear(); return; }
      index = next;
      const x = geometry.x(index).toFixed(1);
      seriesMarker.setAttribute('cx', x); seriesMarker.setAttribute('cy', geometry.seriesY[index].toFixed(1));
      crosshair.setAttribute('x1', x); crosshair.setAttribute('x2', x);
      // SVGElement 不像 HTMLElement 一样反射 hidden：必须用属性切换选点标记。
      selection.removeAttribute('hidden'); seriesMarker.removeAttribute('hidden'); crosshair.removeAttribute('hidden');
      svg.setAttribute('aria-valuenow', String(index + 1));
      svg.setAttribute('aria-valuetext', `${readout.date}, ${seriesLabel} ${readout.seriesValue}`);
      readoutNode.textContent = `${readout.date} · ${seriesLabel} ${readout.seriesValue}`;
      tooltipDate.textContent = readout.date;
      tooltipSeries.textContent = `${seriesLabel} ${readout.seriesValue}`;
      tooltipSeries.style.color = HOME_VIEW_META[singleView].color;
      tooltip.hidden = false; tooltip.setAttribute('aria-hidden', 'false');
      // 内容写入后再量测：否则量到的是空浮层，会把末尾金额裁出容器。
      const hostRect = host.getBoundingClientRect(), svgRect = svg.getBoundingClientRect(), tipRect = tooltip.getBoundingClientRect();
      const anchorX = pointer ? pointer.clientX - hostRect.left : svgRect.left - hostRect.left + geometry.x(index) / 600 * svgRect.width;
      const anchorY = pointer ? pointer.clientY - hostRect.top : svgRect.top - hostRect.top + geometry.seriesY[index] / 186 * svgRect.height;
      const position = C.homeTrendTooltipPosition(anchorX, hostRect.width, tipRect.width, hostRect.height, anchorY, tipRect.height);
      tooltip.style.left = `${position.left}px`; tooltip.style.top = `${position.top}px`;
    }
    function clear() {
      readoutNode.textContent = '';
      tooltip.hidden = true; tooltip.setAttribute('aria-hidden', 'true');
      tooltipDate.textContent = ''; tooltipSeries.textContent = '';
      selection.setAttribute('hidden', ''); seriesMarker.setAttribute('hidden', ''); crosshair.setAttribute('hidden', '');
    }
    const selectPointer = event => {
      const rect = svg.getBoundingClientRect();
      // 指针可能恰落在 SVG 右/下边界：仍属于最后一个时间桶，不能误当 pointerleave 清空。
      const withinX = event.clientX >= rect.left && event.clientX <= rect.left + rect.width;
      const withinY = event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
      if (!withinX || !withinY) { clear(); return; }
      const next = C.homeTrendBucketIndex(event.clientX, rect, chartPoints.length);
      if (next < 0) { clear(); return; }
      select(next, event);
    };
    svg.addEventListener('pointermove', selectPointer);
    svg.addEventListener('pointerdown', event => {
      selectPointer(event);
      if (event.pointerType === 'touch') { try { svg.setPointerCapture(event.pointerId); } catch { /* Capture is optional on older touch browsers. */ } }
    });
    svg.addEventListener('pointerleave', clear);
    svg.addEventListener('pointercancel', clear);
    svg.addEventListener('lostpointercapture', clear);
    svg.addEventListener('blur', clear);
    svg.addEventListener('focus', () => select(index));
    svg.addEventListener('keydown', event => {
      const next = C.homeTrendKeyIndex(event.key, index, chartPoints.length);
      if (next < 0) return;
      event.preventDefault(); select(next);
    });
    select(index);
    clear();
  }
  const geometry = C.homeTrendGeometry(points, { independent:true });
  let index = points.length - 1;
  function select(next, pointer = null) {
    if (!Number.isInteger(next) || next < 0 || next >= points.length) return;
    const readout = C.homeTrendReadout(points[next], currency);
    if (!readout) { clear(); return; }
    index = next;
    const x = geometry.x(index).toFixed(1);
    incomeMarker.setAttribute('cx', x); incomeMarker.setAttribute('cy', geometry.incomeY[index].toFixed(1));
    expenseMarker.setAttribute('cx', x); expenseMarker.setAttribute('cy', geometry.expenseY[index].toFixed(1));
    crosshair.setAttribute('x1', x); crosshair.setAttribute('x2', x);
    // SVGElement 不像 HTMLElement 一样反射 hidden：必须用属性切换选点标记。
    selection.removeAttribute('hidden'); incomeMarker.removeAttribute('hidden'); expenseMarker.removeAttribute('hidden'); crosshair.removeAttribute('hidden');
    svg.setAttribute('aria-valuenow', String(index + 1));
    svg.setAttribute('aria-valuetext', `${readout.date}, Money in ${readout.income}, Money out ${readout.expense}`);
    readoutNode.textContent = `${readout.date} · Money in ${readout.income} · Money out ${readout.expense}`;
    tooltipDate.textContent = readout.date;
    tooltipIncome.textContent = `Money in ${readout.income}`; tooltipIncome.style.color = 'var(--chart-1)';
    tooltipExpense.textContent = `Money out ${readout.expense}`;
    tooltip.hidden = false; tooltip.setAttribute('aria-hidden', 'false');
    // 内容写入后再量测：否则量到的是空浮层，会把末尾金额裁出容器。
    const hostRect = host.getBoundingClientRect(), svgRect = svg.getBoundingClientRect(), tipRect = tooltip.getBoundingClientRect();
    const anchorX = pointer ? pointer.clientX - hostRect.left : svgRect.left - hostRect.left + geometry.x(index) / 600 * svgRect.width;
    const anchorY = pointer ? pointer.clientY - hostRect.top : svgRect.top - hostRect.top + Math.min(geometry.incomeY[index], geometry.expenseY[index]) / 186 * svgRect.height;
    const position = C.homeTrendTooltipPosition(anchorX, hostRect.width, tipRect.width, hostRect.height, anchorY, tipRect.height);
    tooltip.style.left = `${position.left}px`; tooltip.style.top = `${position.top}px`;
  }
  function clear() {
    readoutNode.textContent = '';
    tooltip.hidden = true; tooltip.setAttribute('aria-hidden', 'true');
    tooltipDate.textContent = ''; tooltipIncome.textContent = ''; tooltipExpense.textContent = '';
    selection.setAttribute('hidden', ''); incomeMarker.setAttribute('hidden', ''); expenseMarker.setAttribute('hidden', ''); crosshair.setAttribute('hidden', '');
  }
  const selectPointer = event => {
    const rect = svg.getBoundingClientRect();
    // 指针可能恰落在 SVG 右/下边界：仍属于最后一个时间桶，不能误当 pointerleave 清空。
    const withinX = event.clientX >= rect.left && event.clientX <= rect.left + rect.width;
    const withinY = event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
    if (!withinX || !withinY) { clear(); return; }
    const next = C.homeTrendBucketIndex(event.clientX, rect, points.length);
    if (next < 0) { clear(); return; }
    select(next, event);
  };
  svg.addEventListener('pointermove', selectPointer);
  svg.addEventListener('pointerdown', event => {
    selectPointer(event);
    if (event.pointerType === 'touch') { try { svg.setPointerCapture(event.pointerId); } catch { /* Capture is optional on older touch browsers. */ } }
  });
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('pointercancel', clear);
  svg.addEventListener('lostpointercapture', clear);
  svg.addEventListener('blur', clear);
  svg.addEventListener('focus', () => select(index));
  svg.addEventListener('keydown', event => {
    const next = C.homeTrendKeyIndex(event.key, index, points.length);
    if (next < 0) return;
    event.preventDefault(); select(next);
  });
  select(index);
  clear();
}

// hz-kpi 单卡（hz-ui-app.js:631-633 逐字迁入；overview/insights 共用）。
export function renderKpi({ icon, label, value, valueCls = '', foot = '', footCls = '' }) {
  return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value${valueCls?' '+valueCls:''}">${value}</span>${foot?`<span class="hz-kpi__foot${footCls?' '+footCls:''}">${foot}</span>`:''}</div>`;
}

// hz-hbar 构成条（hz-ui-app.js:636-644 逐字迁入）。
export function renderHbars(groups, total, currency, { action = '' } = {}) {
  if (!groups.length) return `<div class="qz-empty">${t('chart.empty.range')}</div>`;
  const max = Math.max(...groups.map(g => g.amount), 1);
  return groups.map(g => {
    const width = Math.max(2, Math.min(100, g.amount/(total||1)*100));
    const pct = total ? (g.amount/total*100).toFixed(1) : '0.0';
    return `<div class="hz-hbar"><button class="hz-textbtn" type="button" style="justify-content:flex-start;font-weight:600" ${action?`${action}="${esc(g.name)}"`:''}>${esc(g.name)}</button><span class="figure" style="font-size:14px">${money(g.amount, currency)}<span class="small hz-muted"> · ${pct}%</span></span><div class="hz-hbar__track"><span style="width:${width}%;background:var(--chart-2)"></span></div></div>`;
  }).join('');
}

function money(n, c = 'CNY') { return host().QingZhangCofferLocal.money(n, c); }

// 分图系列元数据唯一映射（renderTrendSplitSvg 与 bindTrendSplitCharts 共用）：
// 既有系列色 chart-1/2/3；收入/支出用既有 i18n 键，余额随语言直出（不改字典）。
const TREND_SPLIT_SERIES = {
  income: { colorVar: 'chart-1', gradientId: 'qz-ins-in-area', label: () => t('home.flow.legend.in') },
  expense: { colorVar: 'chart-2', gradientId: 'qz-ins-out-area', label: () => t('home.flow.legend.out') },
  balance: { colorVar: 'chart-3', gradientId: 'qz-ins-balance-area', label: () => (T().lang() === 'en' ? 'Total balance' : '合计余额') },
};

// =========================================================
// insights 上下双图 hover/touch tooltip 交互（bindTrendSplitCharts）。
// 每次 renderInsightsBody 重绘后由页面在新 DOM 上重新绑定，返回 cleanup：
//  - 每容器一个委托监听（不逐点绑定）；数据直接用调用方传入的原始桶
//    （income/expense/from/to，与 data-points 同源对齐），不重复解析 JSON；
//    pointermove 复用 homeTrendBucketIndex 等距索引 O(1) 取最近实际桶
//    （含抽稀后未画圆点的日期），同桶命中跳过重写与量测。
//  - 鼠标：pointermove/pointerdown(mouse) 悬停选桶，pointerleave 收起。
//  - 触摸：仅 pointerup 且未发生明显位移（tap 判定）时选桶并保持；全程
//    passive、绝不 preventDefault，竖向滚动不被阻断（浏览器滚动会发
//    pointercancel，取消本次 tap）。另点同图更新、点另一图切换锚定
//    （全局至多一个可见 tooltip），document 捕获 pointerdown 点图外收起。
//  - 多序列联动（双图或三图）：选中任一图的桶时全部图 marker 同时定位同一 x
//    （各自系列的 value 与轴域算自己的 y；余额图用有符号域 [yMin,yMax]）；
//    唯一 tooltip 锚定触发源图，固定顺序显示收入、支出（含 balance 时再附
//    合计余额期末值）本地化带标签金额（原始桶 income/expense/balance + money）。
//    离开/点外/重绘时全部图 marker 与 tooltip 一起清除。
//  - tooltip 定稿接口：每图恰一个 div[data-trend-tooltip]，隐藏形态为
//    hidden 属性 + CSS display:none（不移除节点）；data-date=桶起始日、
//    data-series=income|expense|balance，周/月/年另带 data-from/data-to（桶真实
//    截断范围）；文本含完整日期与该桶精确金额（money 按币种小数位，
//    非 K/M 缩写）。定位标记 g[data-trend-marker]（竖线 + path 高亮点，
//    不用 circle，避免混入既有数据圆点计数）。
//  - 重绘/离页 cleanup 移除全部监听并隐藏 tooltip/标记；旧节点随容
//    器 innerHTML 重建销毁，不串图、不残留。
//  - 余额源账户明细（仅 data-series=balance 触发且调用方提供 accountBalances）：
//    三行汇总之后逐行列出所选桶末各参与账户名称+精确余额（money 同格式），
//    每行 span[data-trend-account-row][data-account-id]（名称/金额子 span 均
//    textContent 安全文本；行金额另带 data-balance=元原值便于断言）。数据用
//    options.accountBalances(index)（attachTrendBalances 稀疏索引读取，
//    pointermove 不重扫账本、不写账户×桶序列进 DOM）。此形态下同一
//    [data-trend-tooltip] 节点加 .qz-trend-split__tooltip--flow 移入共同容器
//    rootEl（.qz-trend-split）末尾普通文档流（不绝对定位遮挡绘图区）；面板在
//    root 内：图→标题/日期层/间隙→面板 hover 不断开（root pointerleave 离开
//    整个范围才收起）、点面板内不算图外（onDocDown 忽略）、touch 竖划滚动
//    不收起（passive、不 preventDefault）。收入/支出源、点外收起或换源时
//    移除该类并移回原容器，恢复原浮层形态。组织模式 accountBalances 缺席
//    → 恒无账户行。
// =========================================================
export function bindTrendSplitCharts(rootEl, buckets, { unit = 'day', currency = 'CNY', accountBalances = null } = {}) {
  const noop = () => {};
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return noop;
  const containers = [...rootEl.querySelectorAll('[data-testid="trend-income-chart"], [data-testid="trend-expense-chart"], [data-testid="trend-balance-chart"]')];
  const list = Array.isArray(buckets) ? buckets : [];
  if (!containers.length || !list.length) return noop;
  const C = host().QingZhangCofferLocal;
  const W = 600, H = 100; // 与 renderTrendSplitSvg 同一 viewBox 几何。
  const rangeUnit = ['week', 'month', 'year'].includes(unit);
  const xOf = i => list.length === 1 ? W / 2 : (i / (list.length - 1)) * W;
  // 绑定期一次解析：容器 data-points（date/value）缓存 + 桶 from/to 对齐
  // （同序等长才采用；缺失时回退 date 自身，绝不编造理论周期边界）。
  const states = containers.map(container => {
    const testid = container.getAttribute('data-testid') || '';
    const key = testid === 'trend-income-chart' ? 'income' : testid === 'trend-balance-chart' ? 'balance' : 'expense';
    // 轴域读取与渲染同一口径：双图 0 起、上界缺失才兜底 1（行为不变）；
    // 余额有符号轴 0 是合法上/下界（全负 max=0、全正 min=0），仅 NaN 兜底，
    // 绝不用 ||1 把合法 0 改掉，否则 marker 与曲线不重合。
    const attrNum = (name, fallback) => { const n = Number(container.getAttribute(name)); return Number.isFinite(n) ? n : fallback; };
    const yMax = key === 'balance' ? attrNum('data-y-max', 1) : (attrNum('data-y-max', 0) || 1);
    const yMin = key === 'balance' ? attrNum('data-y-min', 0) : 0;
    const svg = container.querySelector('.qz-trend-split__svg');
    const marker = container.querySelector('[data-trend-marker]');
    const markerLine = container.querySelector('[data-trend-marker-line]');
    const markerDot = container.querySelector('[data-trend-marker-dot]');
    const tip = document.createElement('div');
    tip.className = 'qz-trend-split__tooltip';
    tip.setAttribute('data-trend-tooltip', '');
    tip.setAttribute('role', 'status');
    tip.hidden = true;
    container.appendChild(tip);
    // 数据直接用调用方对齐好的原始桶（income/expense/balance/from/to），不重复解析 data-points。
    // 退化域防御（span≤0 只会来自被篡改的属性）：按全零 ±1 处理，避免除零 NaN。
    const safe = yMax > yMin;
    return { container, key, yMax: safe ? yMax : 1, yMin: safe ? yMin : -1, svg, marker, markerLine, markerDot, tip, selected: -1, cleanup: null };
  }).filter(s => s.svg && s.marker);
  if (!states.length) return noop;
  // 渲染了几张图就绑几张：余额行仅随实际渲染出的余额图出现（渲染层已保证
  // 所有桶 balance 为有限数值才会画第三图，这里不再另行判定数据）。
  const hasBalance = states.some(s => s.key === 'balance');
  // 系列标签/颜色共用 TREND_SPLIT_SERIES 唯一映射（与渲染同一来源）。
  const seriesColor = key => `var(--${TREND_SPLIT_SERIES[key].colorVar})`;
  // 各图独立 y：双图从 0 起；余额图有符号域 [yMin,yMax]（含 0 基线）。
  const yOf = (s, v) => H - ((v - s.yMin) / (s.yMax - s.yMin)) * (H - 6) - 3;
  let active = null; // 当前显示 tooltip 的图（全局至多一个可见）。
  // 文档流形态（仅余额源+账户明细）：同一 tip 节点挂到 .qz-trend-split 的
  // 共同容器（rootEl）末尾——面板在 root 内，图→标题/日期层/间隙→面板全程
  // 不触发 root pointerleave，长列表 hover/滚动不断开；恢复浮层时移回触发源
  // 容器。父级切换只在形态变化时发生（同桶命中已提前返回）。
  function setFlow(state, on) {
    state.tip.classList.toggle('qz-trend-split__tooltip--flow', on);
    const parent = on ? rootEl : state.container;
    if (state.tip.parentNode !== parent) parent.appendChild(state.tip);
    if (!on) { state.tip.style.left = ''; state.tip.style.top = ''; }
  }
  function hideTip(state) {
    state.tip.hidden = true;
    state.tip.removeAttribute('data-date');
    state.tip.removeAttribute('data-series');
    state.tip.removeAttribute('data-from');
    state.tip.removeAttribute('data-to');
    setFlow(state, false);
    if (active === state) active = null;
  }
  function hide(state) {
    hideTip(state);
    state.marker.setAttribute('hidden', '');
    state.selected = -1;
  }
  function hideAll() { for (const state of states) hide(state); }
  function select(state, index) {
    // 指针停留在同一选中桶且锚定未变：跳过重写与量测；跨图同桶仍换锚。
    if (state.selected === index && active === state) return;
    const bucket = list[index];
    if (!bucket) return;
    const x = xOf(index);
    // 多图联动：全部图 marker 共享同一 x，各自用本系列 value 与轴域算 y。
    for (const s of states) {
      const v = Number(bucket[s.key]) || 0;
      const sy = yOf(s, v);
      // SVGElement 不反射 hidden：标记用属性切换（与 bindHomeFlowChart 同法）。
      s.markerLine.setAttribute('x1', x.toFixed(1));
      s.markerLine.setAttribute('x2', x.toFixed(1));
      s.markerDot.setAttribute('transform', `translate(${x.toFixed(1)} ${sy.toFixed(1)})`);
      s.marker.removeAttribute('hidden');
      s.selected = index;
    }
    const date = String(bucket.from || bucket.date || '');
    const from = rangeUnit ? String(bucket.from || date) : '';
    const to = rangeUnit ? String(bucket.to || date) : '';
    const dateText = rangeUnit && from && to && from !== to ? `${from} — ${to}` : date;
    // 唯一 tooltip 锚定触发源图：固定顺序收入、支出（、合计余额），本地化标签+系列色。
    const row = key => `<span style="color:${seriesColor(key)}">${esc(TREND_SPLIT_SERIES[key].label())} ${esc(C.money(Number(bucket[key]) || 0, currency))}</span>`;
    state.tip.innerHTML = `<strong>${esc(dateText)}</strong>${row('income')}${row('expense')}${hasBalance ? row('balance') : ''}`;
    // 余额源账户明细：仅触发源为余额图且提供稀疏索引读取函数时追加；
    // 账户名/金额一律 textContent（不 innerHTML 插值），负/零余额照常列出。
    const accountRows = state.key === 'balance' && typeof accountBalances === 'function' ? (accountBalances(index) || []) : [];
    for (const account of accountRows) {
      const line = document.createElement('span');
      line.setAttribute('data-trend-account-row', '');
      line.setAttribute('data-account-id', String(account.id ?? ''));
      line.className = 'qz-trend-split__accountrow';
      const name = document.createElement('span');
      name.className = 'qz-trend-split__accountname';
      name.textContent = String(account.name ?? '');
      const amount = document.createElement('span');
      amount.className = 'qz-trend-split__accountbalance';
      amount.setAttribute('data-balance', String(Number(account.balance) || 0));
      amount.textContent = C.money(Number(account.balance) || 0, currency);
      line.append(name, amount);
      state.tip.appendChild(line);
    }
    setFlow(state, accountRows.length > 0);
    state.tip.setAttribute('data-date', date);
    state.tip.setAttribute('data-series', state.key);
    if (rangeUnit) { state.tip.setAttribute('data-from', from); state.tip.setAttribute('data-to', to); }
    state.tip.hidden = false;
    for (const s of states) if (s !== state) hideTip(s);
    active = state;
    // 文档流形态不绝对定位、不量测钳制（普通流随页面滚动，多账户可读完最后一行）。
    if (state.tip.classList.contains('qz-trend-split__tooltip--flow')) return;
    // 内容写入后再量测（空浮层量宽会把金额裁出容器）。锚点取触发图标记
    // 位置（本系列 y），左右贴边自动翻转、上下钳制在容器内 → 375px 不截断。
    const y = yOf(state, Number(bucket[state.key]) || 0);
    const hostRect = state.container.getBoundingClientRect();
    const svgRect = state.svg.getBoundingClientRect();
    const tipRect = state.tip.getBoundingClientRect();
    const anchorX = svgRect.left - hostRect.left + x / W * svgRect.width;
    const anchorY = svgRect.top - hostRect.top + y / H * svgRect.height;
    let left = anchorX + 12;
    if (left + tipRect.width > hostRect.width) left = anchorX - tipRect.width - 12;
    left = Math.max(0, Math.min(left, hostRect.width - tipRect.width));
    let top = anchorY - tipRect.height - 10;
    if (top < 0) top = anchorY + 12;
    top = Math.max(0, Math.min(top, Math.max(0, hostRect.height - tipRect.height)));
    state.tip.style.left = `${left}px`;
    state.tip.style.top = `${top}px`;
  }
  // 最近桶：复用既有 homeTrendBucketIndex（等距桶、单点恒 0）；y 越界视为图外。
  function bucketAt(state, clientX, clientY) {
    const rect = state.svg.getBoundingClientRect();
    if (!(rect.height > 0) || clientY < rect.top || clientY > rect.top + rect.height) return -1;
    return C.homeTrendBucketIndex(clientX, rect, list.length);
  }
  for (const state of states) {
    const flowActive = () => active === state && state.tip.classList.contains('qz-trend-split__tooltip--flow');
    const onMove = event => {
      if (event.pointerType === 'touch') return; // 触摸拖动不选桶（留给滚动）。
      const index = bucketAt(state, event.clientX, event.clientY);
      // 余额面板形态：离开绘图区到标题/日期层/间隙/面板不收起（root
      // pointerleave 统一负责离开整个范围）；其余形态保持原图外即收起。
      if (index < 0) { if (!flowActive()) hideAll(); return; }
      select(state, index);
    };
    const onDown = event => {
      if (event.pointerType === 'touch') {
        state.tapStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
        return;
      }
      onMove(event);
    };
    const onUp = event => {
      if (event.pointerType !== 'touch') return;
      const start = state.tapStart;
      state.tapStart = null;
      // tap 判定：同指按下起点位移 ≤10px（滚动/拖动会先触发 pointercancel）。
      if (!start || start.id !== event.pointerId) return;
      if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) return;
      const index = bucketAt(state, event.clientX, event.clientY);
      if (index >= 0) select(state, index);
    };
    // 图内离开：浮层形态即收起；余额面板形态交给共同容器 root pointerleave
    // （面板/标题/日期层/间隙都在 root 内，移入面板不断开；从收支图进入仍换锚）。
    const onLeave = event => { if (event.pointerType !== 'touch' && !flowActive()) hideAll(); };
    const onCancel = () => { state.tapStart = null; };
    state.svg.addEventListener('pointermove', onMove, { passive: true });
    state.svg.addEventListener('pointerdown', onDown, { passive: true });
    state.svg.addEventListener('pointerup', onUp, { passive: true });
    state.svg.addEventListener('pointerleave', onLeave, { passive: true });
    state.svg.addEventListener('pointercancel', onCancel, { passive: true });
    state.cleanup = () => {
      state.svg.removeEventListener('pointermove', onMove);
      state.svg.removeEventListener('pointerdown', onDown);
      state.svg.removeEventListener('pointerup', onUp);
      state.svg.removeEventListener('pointerleave', onLeave);
      state.svg.removeEventListener('pointercancel', onCancel);
      hide(state);
      state.tip.remove();
    };
  }
  // 离开整个三图+面板范围才收起（root pointerleave；面板在 root 内，
  // 图→标题/日期层/间隙→面板全程不触发）。touch 忽略：竖向滚动经
  // pointercancel/leave 不得清掉 tap 保持的面板。passive、不 preventDefault。
  const onRootLeave = event => { if (event.pointerType !== 'touch') hideAll(); };
  rootEl.addEventListener('pointerleave', onRootLeave, { passive: true });
  // 点图外收起（capture：先于页面 click 委托；passive 不阻断任何默认行为）。
  // 点面板内（active.tip.contains）不算图外：可移入/滚动/选读明细。
  const onDocDown = event => {
    if (!active) return;
    if (active.tip.contains(event.target)) return;
    if (states.some(s => s.container.contains(event.target))) return;
    hideAll();
  };
  document.addEventListener('pointerdown', onDocDown, { capture: true, passive: true });
  return () => {
    rootEl.removeEventListener('pointerleave', onRootLeave);
    document.removeEventListener('pointerdown', onDocDown, { capture: true });
    for (const state of states) state.cleanup?.();
    active = null;
  };
}

// =========================================================
// insights 主趋势「上下分图」：收入在上、支出在下，各自独立金额轴（从 0 起，
// 上界由本序列最大值整洁上浮），共用同一时间范围/粒度/x 刻度。所有桶都带
// 有限 balance 数值（截至 point.to 日终净余额，可负可零，周/月/年为期末值）
// 时在最下方追加第三张同宽「合计余额」图：独立有符号轴
// （trendSignedDomain，含 0 基线）；任一桶缺失/非有限即整体退回双图，
// 组织受限模式（无 balance 字段）保持双图 DOM 完全不变。平滑为
// Fritsch–Carlson 单调三次 Hermite → 每相邻两桶恰好一段三次 Bezier
// （切线换算控制点），万桶序列也只有 O(n) 段，不做密集采样折线：
// 曲线穿过原数据点、段内单调有界、平段水平、不制造新峰、不越出本段端点值。
// 刻度/日期为外部 HTML 层（固定 11px 字号，不随 SVG viewBox 缩放），
// 窄屏按可用宽度抽稀日期刻度；各图同一几何与同一刻度集合，日期水平对齐。
// 约定 DOM 接口（返修定稿，测试代理同步对齐）：
//  - 容器 data-testid="trend-income-chart" / "trend-expense-chart"（收入在前）
//    / "trend-balance-chart"（有 balance 时最后），
//    data-y-max = 该图金额轴数值上界，data-points = JSON 数组
//    [{"date":"YYYY-MM-DD","value":n},...]（逐点原始数据，唯一数据承载元素）；
//    余额图另带 data-y-min = 轴数值下界（≤0，双图无此属性）；
//  - 图名无障碍元素每图恰一个：.qz-trend-split__title（role="img" +
//    aria-label，含系列名与粒度且粒度只出现一次），容器内 SVG aria-hidden；
//  - 曲线 path[data-trend-line]：C 段数 = 桶数 − 1，端点通过原数据点；
//    余额图零基线 path[data-trend-zero]（仅跨零/零跨度时渲染）。
// =========================================================

// Fritsch–Carlson 端点导数（等距 h=1）：相邻段斜率异号或任一为 0 → 端点
// 导数 0（平段水平、不过冲）；同号取加权调和平均并限幅 3·min(|d0|,|d1|)。
function monotoneSlopes(ys) {
  const n = ys.length;
  if (n < 2) return new Array(n).fill(0);
  const delta = ys.slice(1).map((v, i) => v - ys[i]);
  const m = new Array(n).fill(0);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) { m[i] = 0; continue; }
    m[i] = 6 / (3 / delta[i - 1] + 3 / delta[i]);
    const limit = 3 * Math.min(Math.abs(delta[i - 1]), Math.abs(delta[i]));
    if (Math.abs(m[i]) > limit) m[i] = Math.sign(m[i]) * limit;
  }
  return m;
}

// 整洁轴上界：max 恰为 1–10 的整数倍 × 10^k 时保持原值（6000/40/0.01 等），
// 否则上浮到最近的 0.5 整数倍 × 10^k（30→30、45→50、0.013→0.015）；
// 全零/非正序列兜底 1。
export function trendAxisMax(max) {
  const value = Number(max);
  if (!Number.isFinite(value) || value <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value) + 1e-9));
  const units = value / pow;
  const bound = Math.ceil(units * 2 - 1e-9) / 2 * pow;
  return Number(bound.toPrecision(12));
}

// 有符号轴域（合计余额图）：返回 {min,max}，恒覆盖 [数据 min, 数据 max] 且含 0
// 基线参考（min ≤ 0 ≤ max）。正/负两侧各自用 trendAxisMax 整洁上浮；全正 →
// [0, max]、全负 → [min, 0]（0 是合法上界）、跨零两侧独立。lo/hi 已并入 0，
// lo===hi 仅全零（或空数据）成立：给对称默认域 ±1，曲线贴中线、零线居中；
// 非零常数序列走全正/全负分支（如 −25 → [−25, 0]），不做对称扩张。
// 刻度不取 0 档：固定上/中/下 [max,(max+min)/2,min] 三档（极端域如 [-1,10000]
// 下 0 与 -1 文本会重叠），真实零位由独立 [data-trend-zero] 零线呈现。
export function trendSignedDomain(values) {
  const nums = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite);
  const lo = Math.min(0, ...(nums.length ? nums : [0]));
  const hi = Math.max(0, ...(nums.length ? nums : [0]));
  if (lo === hi) return { min: -1, max: 1 };
  return { min: lo < 0 ? -trendAxisMax(-lo) : 0, max: hi > 0 ? trendAxisMax(hi) : 0 };
}

function renderTrendSplitSvg(points, { unit = 'month', currency = 'CNY', ariaLabel = '' } = {}) {
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return `<p class="small hz-muted">${esc(t('chart.empty.range'))}</p>`;
  const en = T().lang() === 'en';
  // 余额图触发条件：所有桶 balance 都为有限数值（Number.isFinite 不做隐式转换：
  // null/undefined/''/'12' 均不合格）。任一桶缺失即整体退回双图，绝不把缺失日
  // 编造成 0；组织受限模式无该字段 → 双图 DOM 完全不变。
  const hasBalance = list.every(p => Number.isFinite(p?.balance));
  const seriesName = key => TREND_SPLIT_SERIES[key].label();
  const unitText = ['day', 'week', 'month', 'year'].includes(unit) ? t('insights.unit.' + unit) : '';
  const dateOf = p => String(p?.from || p?.date || '');
  // 两图完全同几何（同一 W/H、同一绘图区与左右内边距、同一 x 映射与刻度集合），
  // 仅 y 轴按各自序列独立缩放。绘图区外留白由外部 HTML 刻度层承担，SVG 内
  // 只有曲线/网格/圆点 → viewBox 缩放不再影响任何文字字号。
  const W = 600, H = 100;
  const x = i => list.length === 1 ? W / 2 : (i / (list.length - 1)) * W;
  // 金额缩写：英文 K/M（6K、1.2M）；中文 ≥万 用 万，千级保持原值。
  // 有符号刻度按绝对值缩写、负号前置（−2.5万 / -2.5K），负值清晰可辨。
  const compact = v => {
    const trim = n => String(Number(n.toFixed(2)));
    const sign = v < 0 ? '-' : '';
    const a = Math.abs(v);
    if (en) {
      if (a >= 1e6) return sign + trim(a / 1e6) + 'M';
      if (a >= 1000) return sign + trim(a / 1000) + 'K';
    } else if (a >= 1e4) return sign + trim(a / 1e4) + '万';
    return trim(v);
  };
  // 日期短标签：日/周 M/D；月 YY/MM；年 YYYY。抽稀：首/中/尾三档，
  // 桶数 ≤6 时逐桶（375px 下 6×M/D 不重叠），更多桶只保留 3 个刻度。
  const shortDate = p => {
    const d = dateOf(p);
    if (unit === 'year') return d.slice(0, 4);
    if (unit === 'month') return d.slice(2, 7).replace('-', '/');
    return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  };
  const labelIndices = list.length === 1 ? [0]
    : list.length <= 6 ? list.map((_, i) => i)
    : [0, Math.floor((list.length - 1) / 2), list.length - 1];
  const dateRow = `<div class="qz-trend-split__dates" aria-hidden="true">${labelIndices.map(i =>
    `<span style="left:${(x(i) / W * 100).toFixed(2)}%;transform:translateX(${list.length === 1 ? '-50%' : i === 0 ? '0' : i === list.length - 1 ? '-100%' : '-50%'})">${esc(shortDate(list[i]))}</span>`).join('')}</div>`;
  const chart = key => {
    const { colorVar, gradientId } = TREND_SPLIT_SERIES[key];
    const values = list.map(p => Number(p[key]) || 0);
    // 余额图有符号域 [yMin,yMax]（含 0 基线）；双图仍从 0 起（yMin=0，行为不变）。
    const signed = key === 'balance';
    const domain = signed ? trendSignedDomain(values) : null;
    const yMax = signed ? domain.max : trendAxisMax(Math.max(0, ...values));
    const yMin = signed ? domain.min : 0;
    const span = yMax - yMin || 1; // 双图 yMax≥1、余额域恒 min<max：||1 仅防御性兜底。
    const y = v => H - ((v - yMin) / span) * (H - 6) - 3;
    const nodes = values.map((v, i) => ({ x: x(i), y: y(v) }));
    let linePath;
    if (list.length === 1) {
      // 单点：可见圆点承载数据；描边路径画一段贴点的水平短线（0 段 C）。
      linePath = `M${(nodes[0].x - 12).toFixed(1)},${nodes[0].y.toFixed(1)} L${(nodes[0].x + 12).toFixed(1)},${nodes[0].y.toFixed(1)}`;
    } else {
      // 每相邻两桶恰好一段 C：c1 = p0 + (dx/3, -m0·像素斜率/3)，
      // c2 = p1 − (dx/3, -m1·像素斜率/3)。控制点 y 落在两端点值之间，
      // 曲线单调有界、平段控制点共线保持水平、不产生新峰/负值。
      const m = monotoneSlopes(values);
      const commands = [`M${nodes[0].x.toFixed(1)},${nodes[0].y.toFixed(1)}`];
      for (let i = 0; i < nodes.length - 1; i++) {
        const dx = (nodes[i + 1].x - nodes[i].x) / 3;
        const dy1 = (m[i] / span) * (H - 6) / 3, dy2 = (m[i + 1] / span) * (H - 6) / 3;
        commands.push(`C${(nodes[i].x + dx).toFixed(1)},${(nodes[i].y - dy1).toFixed(1)} ${(nodes[i + 1].x - dx).toFixed(1)},${(nodes[i + 1].y + dy2).toFixed(1)} ${nodes[i + 1].x.toFixed(1)},${nodes[i + 1].y.toFixed(1)}`);
      }
      linePath = commands.join(' ');
    }
    // 面积基线：双图贴绘图区底（=0 线）；余额图贴自己的 0 基线（可在带中央）。
    const baseY = signed ? y(0) : H - 3;
    const areaPath = `${linePath} L${nodes[nodes.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L${nodes[0].x.toFixed(1)},${baseY.toFixed(1)} Z`;
    const grid = [0, .5, 1].map(f => `M0 ${(H - f * (H - 6) - 3).toFixed(1)} H${W}`).join(' ');
    // 金额刻度：外部 HTML 层，固定 11px。双图 top/mid/0（半档与相邻档四舍五入
    // 同文案时跳档，规则逐字保留）；余额轴固定上/中/下三档 [yMax,(yMax+yMin)/2,
    // yMin]，与三条网格线同一水平——极端域（如 [-1,10000]）下 0 与 -1 文本会
    // 重叠，故真实零位不占刻度档，由独立 [data-trend-zero] 零线元素呈现。
    const tickValues = signed ? [yMax, (yMax + yMin) / 2, yMin] : [yMax, yMax / 2, 0];
    const tickLabels = tickValues.map(compact);
    // 同文案跳档只保留顶/底两档（双图既有规则；余额中档为域中点，span>0 时
    // 中档文案不会与顶/底重复，极端域也不会出现 0/-1 同像素）。
    const shownTicks = tickLabels[1] === tickLabels[0] || tickLabels[1] === tickLabels[2]
      ? [[tickValues[0], tickLabels[0]], [tickValues[2], tickLabels[2]]]
      : tickValues.map((v, i) => [v, tickLabels[i]]);
    const yTicks = `<div class="qz-trend-split__yticks" aria-hidden="true">${shownTicks.map(([v, label]) =>
      `<span style="top:calc(${(y(v) / H).toFixed(4)} * var(--qz-trend-h, 110px))">${esc(label)}</span>`).join('')}</div>`;
    // 零基线参考：余额域两侧都有空间（跨零/零跨度）时画实线零线（显式 stroke，
    // 不占刻度档）；全正/全负的 0 与绘图区边缘网格重合，不再重复画。
    const zeroLine = signed && yMin < 0 && yMax > 0
      ? `<path data-trend-zero d="M0 ${y(0).toFixed(1)}H${W}" class="qz-trend-split__zero" style="stroke:var(--line-strong)" vector-effect="non-scaling-stroke"></path>`
      : '';
    // 可见圆点抽稀：桶多时只画 ≤12 个（含首尾与最大值点），避免遮挡；
    // 逐点原始数据统一由容器 data-points JSON 承载（唯一数据接口）。
    const maxIndex = values.indexOf(Math.max(...values));
    const visible = new Set(list.length <= 12 ? list.map((_, i) => i)
      : [...Array.from({ length: 10 }, (_, k) => Math.round(k * (list.length - 1) / 9)), maxIndex]);
    const dots = [...visible].sort((a, b) => a - b).map(i =>
      `<circle cx="${x(i).toFixed(1)}" cy="${y(values[i]).toFixed(1)}" r="${list.length === 1 ? 4 : 2.5}" fill="var(--${colorVar})"></circle>`).join('');
    const pointsJson = JSON.stringify(list.map((p, i) => ({ date: dateOf(p), value: values[i] })));
    // 图名：每图恰一个无障碍元素；粒度词只出现一次（ariaLabel 已含粒度时不再追加）。
    const chartTitle = unitText && ariaLabel.includes(unitText)
      ? `${seriesName(key)} · ${ariaLabel}`
      : [seriesName(key), ariaLabel, unitText].filter(Boolean).join(' · ');
    return `<div class="qz-chart qz-trend-split__chart" data-testid="trend-${key}-chart" data-y-max="${yMax}"${signed ? ` data-y-min="${yMin}"` : ''} data-points='${esc(pointsJson)}'>
      <div class="qz-trend-split__title" role="img" aria-label="${esc(chartTitle)}"><i style="background:var(--${colorVar})" aria-hidden="true"></i><span aria-hidden="true">${esc(seriesName(key))}</span></div>
      <div class="qz-trend-split__plot">
        ${yTicks}
        <div class="qz-trend-split__canvas">
          <svg class="qz-chartsvg qz-trend-split__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <path d="${grid}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path>
            ${zeroLine}
            <defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--${colorVar});stop-opacity:.24"></stop><stop offset="1" style="stop-color:var(--${colorVar});stop-opacity:0"></stop></linearGradient></defs>
            ${list.length > 1 ? `<path d="${areaPath}" fill="url(#${gradientId})"></path>` : ''}
            <path data-trend-line="${key}" d="${linePath}" style="fill:none;stroke:var(--${colorVar});stroke-width:2" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>
            ${dots}
            <g data-trend-marker hidden><line data-trend-marker-line x1="0" x2="0" y1="0" y2="${H}" class="qz-trend-split__crosshair" vector-effect="non-scaling-stroke"></line><path data-trend-marker-dot d="M0 -4.5 A4.5 4.5 0 1 1 0 4.5 A4.5 4.5 0 1 1 0 -4.5 Z" class="qz-trend-split__markerdot" style="stroke:var(--${colorVar})"></path></g>
          </svg>
          ${dateRow}
        </div>
      </div>
    </div>`;
  };
  return `<div class="qz-trend-split">${chart('income')}${chart('expense')}${hasBalance ? chart('balance') : ''}</div>`;
}
