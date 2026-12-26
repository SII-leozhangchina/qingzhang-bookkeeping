export function chartControls(english) {
  const label = (zh, en) => english ? en : zh;
  return `<section class="hz-card chart-window-panel" aria-labelledby="chartWindowTitle">
<div><h2 id="chartWindowTitle">${label('图表显示日期','Interactive chart dates')}</h2><p class="chart-footnote">${label('下方收支图和资产图使用独立日期。上方趋势图和汇总使用页面筛选日期。','These dates apply to the interactive cash flow and asset charts below. The trend and totals above use the page dates.')}</p></div>
<div class="chart-window-controls"><label>${label('收支图样式','Cash flow chart style')}<select class="hz-select" id="analysisChart"><option value="bar">${label('柱状图','Bars')}</option><option value="line">${label('折线图','Line')}</option></select></label><label>${label('显示范围','Date range')}<select class="hz-select" id="chartWindowPreset"><option value="15">${label('最近 15 天','Last 15 days')}</option><option value="7">${label('最近 7 天','Last 7 days')}</option><option value="30">${label('最近 30 天','Last 30 days')}</option><option value="90">${label('最近 90 天','Last 90 days')}</option><option value="days">${label('自定义天数','Number of days')}</option><option value="custom">${label('自选日期','Custom dates')}</option></select></label><label id="chartWindowDaysField" class="hidden">${label('显示多少天','Days to show')}<input class="hz-input" type="number" id="chartWindowDays" min="1" max="3660" step="1" value="15"></label><label>${label('开始日期','Start date')}<input class="hz-input" type="date" id="chartWindowFrom"></label><label>${label('结束日期','End date')}<input class="hz-input" type="date" id="chartWindowTo"></label><button type="button" class="text-link" id="chartWindowReset">${label('恢复为最近 15 天','Reset to last 15 days')}</button></div>
<p id="chartWindowSummary" class="chart-footnote" aria-live="polite"></p><p id="chartWindowError" class="form-error hidden" role="alert"></p>
</section>
<div class="interactive-charts">
<section class="hz-card interactive-card" id="flowChartCard">
<div class="panel-header"><div><h2 id="flowChartTitle">${label('支出统计图','Spending trend')}</h2></div><span id="flowAverage" class="muted"></span></div>
<div class="chart-readout"><button class="chart-selection" id="flowSelection" disabled></button><span class="muted" id="flowSelectionHint">${label('选择日期查看交易','Select a date to view transactions')}</span></div>
<div id="trendChart" class="interactive-chart"></div>
<div class="chart-tabs" role="group" aria-label="${label('收支图指标','Cash flow metric')}"><button type="button" data-flow-metric="expense" aria-pressed="true">${label('支出','Expenses')}</button><button type="button" data-flow-metric="income" aria-pressed="false">${label('资金流入','Money in')}</button><button type="button" data-flow-metric="net" aria-pressed="false">${label('净流量','Net flow')}</button></div>
<details class="trend-table"><summary>${label('查看趋势数据表','View cash flow data')}</summary><div id="flowDataTable" class="analysis-table-scroll"></div></details>
</section>
<section class="hz-card interactive-card" id="assetChartCard">
<div class="panel-header"><div><h2 id="assetChartTitle">${label('净资产趋势图','Net worth trend')}</h2></div><span class="asset-currency muted"></span></div>
<div class="chart-readout"><button class="chart-selection" id="assetSelection" disabled></button><span class="muted">${label('查看当日账户余额','View account balances for this date')}</span></div>
<div id="assetTrendChart" class="interactive-chart"></div>
<div class="chart-tabs" role="group" aria-label="${label('资产图指标','Asset metric')}"><button type="button" data-asset-metric="net" aria-pressed="true">${label('净资产','Net worth')}</button><button type="button" data-asset-metric="assets" aria-pressed="false">${label('总资产','Assets')}</button><button type="button" data-asset-metric="debt" aria-pressed="false">${label('总负债','Liabilities')}</button></div>
<div id="assetBalances" aria-live="polite"></div><p id="assetChartNote" class="chart-footnote"></p>
<details class="trend-table"><summary>${label('查看资产数据表','View asset data')}</summary><div id="assetDataTable" class="analysis-table-scroll"></div></details>
</section>
</div>`;
}
